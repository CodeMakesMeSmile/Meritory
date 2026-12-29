import { space } from "@meritory/design-tokens";
import {
  RESET_CAP_HINT,
  RESET_EMPTY,
  RESET_EMPTY_INTRO,
  RESET_FINAL,
  RESET_KEEP,
  RESET_OFFLINE,
  RESET_PROGRESS,
  RESET_PROGRESS_FIELD,
  RESET_PROGRESS_INTRO,
  RESET_PROGRESS_PICK,
  resetDialog,
  resetRows,
  resetTypeLabel,
} from "@meritory/recall-client";
import * as Linking from "expo-linking";
import {
  type ComponentRef,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { authClient, webOrigin } from "../../lib/auth-client";
import { resetParts } from "../../lib/reset-parts";
import {
  confirmText,
  createResetFlow,
  noPasswordText,
  nothingToReset,
  PROGRESS_FAILED,
  PROGRESS_LOADING,
  RESET_START,
  type ResetFlow,
  type ResetState,
  resetOptions,
  signedInWhen,
} from "../../lib/reset-progress";
import { Alert } from "../alert";
import { AppText } from "../app-text";
import { Button } from "../button";
import { OptionSheet } from "../option-sheet";
import { type FieldRef, TextField } from "../text-field";
import { PasswordToggle, TextLink } from "../text-link";
import { Confirm, NoticeLine, PickField, Section } from "./parts";

/** Takes a screen reader to the title, since one dialog can turn into the other */
function DialogTitle({ children }: { children: ReactNode }) {
  const title = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (title.current) {
      AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
    }
  }, []);
  return (
    <View ref={title} accessible accessibilityRole="header">
      <AppText variant="heading3">{children}</AppText>
    </View>
  );
}

/** What goes, what stays, and the words to type before anything is cleared */
function AskReset({
  asked: { target, counts },
  owner,
  sending,
  error,
  onEdit,
  onConfirm,
  onClose,
}: {
  asked: NonNullable<ResetState["asked"]>;
  owner: boolean;
  sending: boolean;
  error: string | null;
  onEdit: () => void;
  onConfirm: (typed: string) => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const input = useRef<FieldRef>(null);
  const words = resetDialog(target);

  useEffect(() => {
    if (error) input.current?.focus();
  }, [error]);

  return (
    <>
      <DialogTitle>{words.title}</DialogTitle>
      <AppText variant="small" color="textSecondary">
        {words.clears}
      </AppText>
      <View style={styles.rows}>
        {resetRows(counts).map(({ label, count }) => (
          <View key={label} accessible style={styles.row}>
            <AppText variant="small" style={styles.fill}>
              {label}
            </AppText>
            <AppText variant="numeric">{count}</AppText>
          </View>
        ))}
      </View>
      <AppText variant="small" color="textSecondary">
        {words.stays}
      </AppText>
      <AppText variant="smallStrong">{RESET_FINAL}</AppText>
      {!owner && (
        <TextField
          ref={input}
          label={resetTypeLabel(target.scope)}
          value={typed}
          onChangeText={(value) => {
            setTyped(value);
            onEdit();
          }}
          error={error ?? undefined}
          editable={!sending}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
        />
      )}
      <View style={styles.actions}>
        <Button
          label={sending ? "Resetting" : words.button}
          variant="danger"
          busy={sending}
          onPress={() => {
            onConfirm(typed);
            // The same mistake again changes nothing on the screen
            if (error) input.current?.focus();
          }}
        />
        <Button
          label={RESET_KEEP}
          variant="secondary"
          busy={sending}
          onPress={onClose}
        />
      </View>
    </>
  );
}

/** Asks for the password when the sign-in is over a day old */
function ConfirmItsYou({
  hasPassword,
  checking,
  passwordError,
  formError,
  onEdit,
  onCheck,
  onClose,
}: {
  hasPassword: boolean;
  checking: boolean;
  passwordError: string | null;
  formError: string | null;
  onEdit: () => void;
  onCheck: (password: string) => void;
  onClose: () => void;
}) {
  const { data } = authClient.useSession();
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const input = useRef<FieldRef>(null);
  const when = signedInWhen(data?.session.createdAt, new Date());

  useEffect(() => {
    if (passwordError) input.current?.focus();
  }, [passwordError]);

  if (!hasPassword) {
    return (
      <>
        <DialogTitle>Confirm it's you</DialogTitle>
        <AppText variant="small" color="textSecondary">
          {noPasswordText(when)}
        </AppText>
        <Button label="Close" variant="secondary" onPress={onClose} />
      </>
    );
  }
  return (
    <>
      <DialogTitle>Confirm it's you</DialogTitle>
      <AppText variant="small" color="textSecondary">
        {confirmText(when)}
      </AppText>
      {formError && <Alert tone="danger" text={formError} />}
      <TextField
        ref={input}
        label="Password"
        value={password}
        onChangeText={(value) => {
          setPassword(value);
          onEdit();
        }}
        error={passwordError ?? undefined}
        autoComplete="current-password"
        textContentType="password"
        secureTextEntry={!shown}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={() => onCheck(password)}
        aside={
          <TextLink
            label="Forgot password?"
            role="link"
            accessibilityHint="Opens the website in your browser"
            onPress={() =>
              void Linking.openURL(`${webOrigin()}/forgot-password`)
            }
          />
        }
        trailing={
          <PasswordToggle
            shown={shown}
            onToggle={() => setShown((now) => !now)}
          />
        }
      />
      <View style={styles.actions}>
        <Button
          label={checking ? "Checking" : "Continue"}
          busy={checking}
          onPress={() => onCheck(password)}
        />
        <Button label="Cancel" variant="secondary" onPress={onClose} />
      </View>
    </>
  );
}

/** The question over the screen, and the password step it can turn into */
function Dialogs({
  state,
  flow,
  online,
}: {
  state: ResetState;
  flow: ResetFlow;
  online: boolean;
}) {
  const { step, asked, account } = state;
  if (step === "closed" || !asked) return null;
  return (
    <Confirm onClose={flow.close}>
      {step === "confirming" || step === "checking" ? (
        <ConfirmItsYou
          hasPassword={account?.hasPassword ?? true}
          checking={step === "checking"}
          passwordError={state.passwordError}
          formError={state.formError}
          onEdit={flow.edit}
          onCheck={(password) => void flow.checkPassword(password)}
          onClose={flow.close}
        />
      ) : (
        <AskReset
          asked={asked}
          owner={account?.owner ?? false}
          sending={step === "sending"}
          error={state.wordError}
          onEdit={flow.edit}
          onConfirm={(typed) => void flow.confirm(typed, online)}
          onClose={flow.close}
        />
      )}
    </Confirm>
  );
}

/** Starts one track again, or all of them, for good */
export function ResetProgress({
  userId,
  online,
  onSignedOut,
}: {
  userId: string;
  online: boolean;
  onSignedOut: () => void;
}) {
  const [state, setState] = useState(RESET_START);
  const [flow] = useState(() =>
    createResetFlow(resetParts(userId, onSignedOut), setState),
  );
  const [picking, setPicking] = useState(false);
  const { load, counts, picked, notice, unsure } = state;

  // Loads again when the connection comes back
  useEffect(() => {
    if (online) void flow.load();
  }, [flow, online]);

  const empty = counts !== null && nothingToReset(counts);
  const options = resetOptions(state);
  const name = options.find(({ value }) => value === picked)?.label;

  return (
    <Section
      title={RESET_PROGRESS}
      description={empty ? RESET_EMPTY_INTRO : RESET_PROGRESS_INTRO}
    >
      {!online && <Alert tone="info" text={RESET_OFFLINE} />}
      {load === "loading" && online && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          {PROGRESS_LOADING}
        </AppText>
      )}
      {load === "failed" && online && (
        <>
          <NoticeLine notice={{ tone: "danger", text: PROGRESS_FAILED }} />
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => void flow.load()}
          />
        </>
      )}
      {load === "ready" && !empty && (
        <PickField
          id="reset-progress"
          label={RESET_PROGRESS_FIELD}
          value={name ?? RESET_PROGRESS_PICK}
          hint="Opens a list of tracks"
          helper={RESET_CAP_HINT}
          error={state.pickError ?? undefined}
          onPress={() => setPicking(true)}
        />
      )}
      <NoticeLine notice={notice} />
      {/* Right after a reset of everything, the notice already says it */}
      {empty && !notice && (
        <AppText variant="small" color="textSecondary">
          {RESET_EMPTY}
        </AppText>
      )}
      {load === "ready" && unsure !== "no" && (
        <Button
          label={unsure === "checking" ? "Checking" : "Check again"}
          variant="secondary"
          busy={unsure === "checking"}
          onPress={() => void flow.checkAgain()}
        />
      )}
      {load === "ready" && !empty && unsure === "no" && (
        <Button
          label={RESET_PROGRESS}
          variant="danger"
          onPress={() => {
            flow.ask(online);
            // Already on the screen, but it may be out of a screen reader's reach
            if (!online && picked !== null) {
              AccessibilityInfo.announceForAccessibility(RESET_OFFLINE);
            }
          }}
        />
      )}
      {picking && (
        <OptionSheet
          title={RESET_PROGRESS_FIELD}
          options={options}
          value={picked ?? ""}
          onClose={() => setPicking(false)}
          onChoose={(value) => {
            flow.pick(value);
            setPicking(false);
          }}
        />
      )}
      <Dialogs state={state} flow={flow} online={online} />
    </Section>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  rows: { gap: space[1] },
  row: { flexDirection: "row", gap: space[3] },
  actions: { gap: space[3] },
});
