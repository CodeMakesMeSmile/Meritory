"use client";

import type { ResetCountsResponse } from "@meritory/contracts";
import type { PasswordlessWay } from "@meritory/contracts/sign-in-messages";
import {
  RESET_CAP_HINT,
  RESET_EMPTY,
  RESET_EMPTY_INTRO,
  RESET_FINAL,
  RESET_KEEP,
  RESET_NOT_PICKED,
  RESET_OFFLINE,
  RESET_PROGRESS,
  RESET_PROGRESS_FIELD,
  RESET_PROGRESS_INTRO,
  RESET_PROGRESS_PICK,
  resetDialog,
  resetDone,
  resetRows,
  resetTypeLabel,
} from "@meritory/recall-client";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { TextField } from "@/components/text-field";
import { listSessions } from "@/lib/account-api";
import { createAsks } from "@/lib/asks";
import { savePendingReset, takePendingReset } from "@/lib/pending-action";
import { loadResetCounts } from "@/lib/recall-api";
import {
  countsAfter,
  type ResetOption,
  resetOptions,
  resumedReset,
  runReset,
  typedProblem,
} from "@/lib/reset-progress";
import { Card, Row } from "../account/card";
import { AccountId, ConfirmItsYou } from "../account/confirm-its-you";
import type { TrackName } from "./daily-card";
import { DownloadData } from "./data-card";
import { NoticeLine, OfflineAlert } from "./parts";
import { type Notice, useOnline } from "./use-save";

export const COUNTS_FAILED =
  "Your progress didn't load, so nothing can be reset right now. Reload to try again.";

const SIGN_IN = "/sign-in?next=/settings";

/** Whose progress it is, and how they confirm it's them */
export interface ResetAccount {
  id: string;
  /** Confirms without typing */
  owner: boolean;
  signInWith: PasswordlessWay | null;
}

/** Clears one track's progress, or all of it, after asking */
export function ResetProgressCard({
  account,
  tracks,
  initial,
  confirmed,
}: {
  account: ResetAccount;
  tracks: TrackName[];
  /** Null when the counts didn't load */
  initial: ResetCountsResponse | null;
  /** Back from signing in again as this same account */
  confirmed: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [counts, setCounts] = useState(initial);
  const [pick, setPick] = useState("");
  const [notPicked, setNotPicked] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [asking, setAsking] = useState<ResetOption | null>(null);
  // The reset waiting on "Confirm it's you"
  const [waiting, setWaiting] = useState<ResetOption | null>(null);
  const [signedInAt, setSignedInAt] = useState<Date | null>(null);
  const [pending, setPending] = useState(false);
  // Set before the first await, so a second press in the same frame does nothing
  const inFlight = useRef(false);
  const [countAsks] = useState(createAsks);
  const card = useRef<HTMLElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const textId = useId();

  const options = counts ? resetOptions(counts, tracks) : [];
  const shown = asking
    ? (options.find(({ value }) => value === asking.value) ?? asking)
    : null;

  async function refreshCounts() {
    countAsks.cancel();
    const wanted = countAsks.ask();
    const result = await loadResetCounts();
    if (!wanted()) return;
    if (result.ok) setCounts(result.data);
    else if (result.reason === "signed_out") router.replace(SIGN_IN);
  }

  /** A question asked as the page loads has no earlier focus for the browser to give back */
  function focusIfLost() {
    if (document.activeElement === document.body) button.current?.focus();
  }

  function ask(option: ResetOption) {
    setAsking(option);
    // Another tab may have studied since this page loaded
    void refreshCounts();
    void listSessions().then((list) => {
      if (!list.ok) return;
      const current = list.data.sessions.find((session) => session.current);
      setSignedInAt(current ? new Date(current.signedInAt) : null);
    });
  }

  // Taken once as the page loads, and asked again rather than run, since it can't be undone
  useEffect(() => {
    const saved = takePendingReset();
    if (!confirmed) return;
    // Through the router, or a later refresh would bring the old address back
    router.replace("/settings", { scroll: false });
    const option = resumedReset(saved, confirmed, options);
    if (!option) return;
    setPick(option.value);
    ask(option);
  }, []);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !online) return;
    const option = options.find(({ value }) => value === pick);
    if (!option) {
      setNotPicked(true);
      select.current?.focus();
      return;
    }
    ask(option);
  }

  async function run(option: ResetOption, typed: string | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    // Counts from before the reset must not replace the ones after it
    countAsks.cancel();
    setAsking(null);
    setNotice(null);
    setPending(true);
    const outcome = await runReset(option.target, typed);
    inFlight.current = false;
    setPending(false);
    if (outcome.kind === "done") {
      setPick("");
      setNotice({ tone: "success", text: resetDone(option.target) });
      setCounts((now) => now && countsAfter(now, option.target));
      // The field and its button may be gone, so the card itself takes focus
      card.current?.focus();
      void refreshCounts();
      // Days on record in the rail, and pages kept from before
      router.refresh();
    } else if (outcome.kind === "confirm") {
      setWaiting(option);
    } else if (outcome.kind === "signed_out") {
      router.replace(SIGN_IN);
    } else {
      setNotice({ tone: "danger", text: outcome.text });
      button.current?.focus();
    }
  }

  return (
    <AccountId value={account.id}>
      <Card
        ref={card}
        title={RESET_PROGRESS}
        description={
          options.length > 0 ? RESET_PROGRESS_INTRO : RESET_EMPTY_INTRO
        }
      >
        <ResetForm
          failed={counts === null}
          options={options}
          pick={pick}
          notPicked={notPicked}
          notice={notice}
          pending={pending}
          online={online}
          selectRef={select}
          buttonRef={button}
          onPick={(value) => {
            setPick(value);
            if (!value) return;
            setNotPicked(false);
            setNotice(null);
          }}
          onSubmit={onSubmit}
        />

        {/* First, so it hands focus back before the question opens again and takes it */}
        <ConfirmItsYou
          open={waiting !== null}
          page="/settings"
          signInWith={account.signInWith}
          signedInAt={signedInAt}
          onLeave={() => {
            if (!waiting) return;
            const { target } = waiting;
            savePendingReset(target.scope === "track" ? target.trackId : null);
          }}
          onCancel={() => {
            setWaiting(null);
            focusIfLost();
          }}
          onConfirmed={() => {
            setWaiting(null);
            if (waiting) ask(waiting);
          }}
        />

        <Dialog
          open={shown !== null}
          title={shown ? resetDialog(shown.target).title : ""}
          describedBy={textId}
          onClose={() => {
            setAsking(null);
            focusIfLost();
          }}
        >
          {shown && (
            <ResetQuestion
              textId={textId}
              option={shown}
              owner={account.owner}
              online={online}
              onKeep={() => setAsking(null)}
              onReset={(typed) => void run(shown, typed)}
            />
          )}
        </Dialog>
      </Card>
    </AccountId>
  );
}

/** The field and its button, or why there's nothing to pick */
export function ResetForm({
  failed,
  options,
  pick,
  notPicked,
  notice,
  pending,
  online,
  selectRef,
  buttonRef,
  onPick,
  onSubmit,
}: {
  /** The counts didn't load */
  failed: boolean;
  options: ResetOption[];
  pick: string;
  notPicked: boolean;
  notice: Notice;
  pending: boolean;
  online: boolean;
  selectRef?: Ref<HTMLSelectElement>;
  buttonRef?: Ref<HTMLButtonElement>;
  onPick: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const id = useId();
  if (options.length === 0) {
    // After the last reset, what was done says more than "you haven't started"
    if (notice) return <NoticeLine notice={notice} />;
    return (
      <p className="text-small text-secondary">
        {failed ? COUNTS_FAILED : RESET_EMPTY}
      </p>
    );
  }
  return (
    <>
      <OfflineAlert online={online} text={RESET_OFFLINE} />
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor={id} className="text-small font-semibold">
            {RESET_PROGRESS_FIELD}
          </label>
          <div
            className="field-box sm:max-w-80"
            data-invalid={notPicked ? "" : undefined}
          >
            <select
              id={id}
              ref={selectRef}
              value={pick}
              disabled={pending}
              onChange={(event) => onPick(event.target.value)}
              aria-invalid={notPicked ? true : undefined}
              aria-describedby={
                notPicked ? `${id}-error ${id}-hint` : `${id}-hint`
              }
              className="text-body text-primary"
            >
              <option value="">{RESET_PROGRESS_PICK}</option>
              {options.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {notPicked && (
            <p
              id={`${id}-error`}
              role="alert"
              className="text-small text-danger"
            >
              {RESET_NOT_PICKED}
            </p>
          )}
          <p id={`${id}-hint`} className="text-small text-secondary">
            {RESET_CAP_HINT}
          </p>
        </div>
        <NoticeLine notice={notice} />
        <Row className="flex justify-end">
          {/* Not disabled while it runs, so focus stays here */}
          <Button
            ref={buttonRef}
            type="submit"
            variant="danger"
            className="w-full sm:w-50"
            disabled={!online}
            waiting={!online}
            aria-busy={pending}
          >
            {pending ? "Resetting" : RESET_PROGRESS}
          </Button>
        </Row>
      </form>
    </>
  );
}

/** What goes, what stays, and the words to type, which the owner doesn't need */
export function ResetQuestion({
  textId,
  option,
  owner,
  online,
  onKeep,
  onReset,
}: {
  textId: string;
  option: ResetOption;
  owner: boolean;
  online: boolean;
  onKeep: () => void;
  onReset: (typed: string | null) => void;
}) {
  const { target, counts } = option;
  const words = resetDialog(target);
  const rows = resetRows(counts);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online) return;
    const problem = typedProblem(typed, target, owner);
    if (problem) {
      setError(problem);
      input.current?.focus();
      return;
    }
    onReset(owner ? null : typed);
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <div id={textId} className="flex flex-col gap-4 text-small">
        {rows.length > 0 && (
          <>
            <p className="text-secondary">{words.clears}</p>
            <dl className="flex flex-col gap-1">
              {rows.map(({ label, count }) => (
                <CountRow key={label} label={label}>
                  {count}
                </CountRow>
              ))}
            </dl>
          </>
        )}
        <p className="text-secondary">{words.stays}</p>
        <p className="font-semibold">{RESET_FINAL}</p>
      </div>
      {/* The button is taller than its text, so this keeps the lines evenly apart */}
      <div className="-my-2 flex flex-col">
        <DownloadData label="Download your data first" />
      </div>
      <OfflineAlert online={online} text={RESET_OFFLINE} />
      {!owner && (
        // Focus may already be in the field, so the error is said as it appears
        <div aria-live="polite">
          <TextField
            ref={input}
            id="reset-word"
            label={resetTypeLabel(target.scope)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            error={error}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setError(undefined);
            }}
          />
        </div>
      )}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:gap-2">
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          onClick={onKeep}
        >
          {RESET_KEEP}
        </Button>
        <Button
          type="submit"
          variant="danger"
          className="w-full"
          waiting={!online}
        >
          {words.button}
        </Button>
      </div>
    </form>
  );
}

function CountRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt>{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}
