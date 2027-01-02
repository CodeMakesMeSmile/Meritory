import { space, touchTarget } from "@meritory/design-tokens";
import {
  type MistakeRow,
  openLine,
  recallButton,
  recallsDue,
  type StepView,
} from "@meritory/recall-client";
import * as Linking from "expo-linking";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { DueTag } from "../components/due-tag";
import { Heading } from "../components/heading";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi } from "../lib/api";
import { keepCurrent, newestLoad, type Turn } from "../lib/keep-current";
import { CHECK_ON_WEB, phoneRows } from "../lib/mistakes";
import { withoutHeld } from "../lib/saved-mistakes";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { sendHeld, waitingReviews } from "../lib/waiting-files";

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; rows: MistakeRow[]; open: string; recalls: number };

function Step({ step }: { step: StepView }) {
  if (step.state === "due") return <DueTag />;
  return (
    <AppText
      variant="small"
      color={step.state === "dated" ? "textPrimary" : "textSecondary"}
      style={styles.stepText}
    >
      {step.text}
    </AppText>
  );
}

function Row({ row }: { row: MistakeRow }) {
  const router = useRouter();
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: theme.borderSubtle }]}>
      <View style={styles.tight}>
        <AppText variant="bodyStrong" accessibilityRole="header">
          {row.title}
        </AppText>
        <AppText variant="small" color="textAccent">
          {row.track}
        </AppText>
        <AppText variant="small" color="textSecondary">
          {row.missed}
        </AppText>
      </View>
      <View style={styles.steps}>
        {row.steps.map((step) => (
          <View
            key={step.name}
            style={styles.step}
            accessible
            accessibilityLabel={`${step.name}: ${step.spoken}`}
          >
            <AppText variant="small" color="textSecondary">
              {step.name}
            </AppText>
            <Step step={step} />
          </View>
        ))}
      </View>
      {row.steps.map(
        ({ name, link }) =>
          link && (
            <View key={name} style={styles.links}>
              <TextLink
                label={link.text}
                onPress={() => router.push("/recall")}
              />
            </View>
          ),
      )}
      {row.check && (
        <View style={styles.tight}>
          <View style={styles.links}>
            <TextLink
              label={`Start ${row.check.title} on the website`}
              role="link"
              accessibilityHint="Opens the exercise in your browser"
              onPress={() => {
                if (row.check) void Linking.openURL(row.check.href);
              }}
            />
          </View>
          <AppText variant="small" color="textSecondary">
            {CHECK_ON_WEB}
          </AppText>
        </View>
      )}
    </View>
  );
}

export default function Mistakes() {
  const router = useRouter();
  const { user, endSession } = useSession();
  const userId = user?.id ?? null;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [reload] = useState(newestLoad);

  const refresh = useCallback(
    async ({ quiet, latest }: Turn) => {
      if (userId === null) return;
      // Sent before the reads, so each step counts every answer that could be saved
      if ((await sendHeld(userId)).state === "signed_out") {
        endSession();
        return;
      }
      const [content, mistakes] = await Promise.all([
        fetchContent(),
        recallApi.loadMistakes(),
      ]);
      if (!latest()) return;
      if (!content.ok || !mistakes.ok) {
        const signedOut =
          (!content.ok && content.reason === "signed_out") ||
          (!mistakes.ok && mistakes.reason === "signed_out");
        if (signedOut) endSession();
        else if (!quiet) setLoad({ state: "failed" });
        return;
      }
      const list = mistakes.data.mistakes;
      const { recalls } = await waitingReviews.held(userId, true);
      if (!latest()) return;
      setLoad({
        state: "ready",
        rows: phoneRows(list, content.content),
        open: openLine(list),
        recalls: recallsDue(withoutHeld(list, recalls)).length,
      });
    },
    [userId, endSession],
  );

  // Runs again on the way back from a sitting, so the steps are current
  useFocusEffect(
    useCallback(
      () => keepCurrent(AppState, (returned) => void reload(refresh, returned)),
      [reload, refresh],
    ),
  );

  return (
    <Screen bare>
      <View style={styles.links}>
        <TextLink label="Back to Home" onPress={() => router.replace("/")} />
      </View>
      <Heading title="Mistakes">
        {load.state === "ready" && load.rows.length > 0 && (
          <AppText variant="small" color="textSecondary">
            {load.open}
          </AppText>
        )}
      </Heading>

      {load.state === "loading" && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          Loading your mistakes
        </AppText>
      )}

      {load.state === "failed" && (
        <View accessibilityRole="alert" style={styles.block}>
          <AppText variant="bodyStrong">Your mistakes didn't load</AppText>
          <AppText variant="small" color="textSecondary">
            Check your connection, then try again. Nothing you've done is lost.
          </AppText>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setLoad({ state: "loading" });
              void reload(refresh);
            }}
          />
        </View>
      )}

      {load.state === "ready" && load.rows.length === 0 && (
        <View style={styles.tight}>
          <AppText variant="bodyStrong">Nothing to fix right now</AppText>
          <AppText variant="small" color="textSecondary">
            An exercise you miss waits here for its first recall the next day. A
            card you miss on 3 different days comes here too.
          </AppText>
        </View>
      )}

      {load.state === "ready" && load.recalls > 0 && (
        <Button
          label={recallButton(load.recalls)}
          onPress={() => router.push("/mistake-recall")}
        />
      )}

      {load.state === "ready" && load.rows.length > 0 && (
        <View>
          {load.rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  tight: { gap: space[1] },
  row: { gap: space[3], paddingVertical: space[4], borderBottomWidth: 1 },
  steps: { gap: space[1] },
  step: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space[3],
  },
  stepText: { flexShrink: 1, textAlign: "right" },
  links: { minHeight: touchTarget, alignItems: "flex-start" },
});
