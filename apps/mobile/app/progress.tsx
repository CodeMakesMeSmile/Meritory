import type { ProgressResponse } from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  dueLine,
  evidenceLine,
  missedLine,
  PRACTICE_COLUMNS,
  type PracticeRow,
  practiceRows,
  recalledPercent,
} from "@meritory/recall-client";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { Heading } from "../components/heading";
import { Scale } from "../components/scale";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi } from "../lib/api";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | ({ state: "ready"; rows: PracticeRow[] } & Pick<
      ProgressResponse,
      "recall" | "gates"
    >);

function Recall({ recall }: { recall: ProgressResponse["recall"] }) {
  const percent = recalledPercent(recall);
  return (
    <View style={styles.section}>
      <AppText variant="heading3" accessibilityRole="header">
        Recall
      </AppText>
      {recall.answered === 0 ? (
        <AppText variant="small" color="textSecondary">
          No cards recalled in the last 30 days. Your results show here once you
          recall some.
        </AppText>
      ) : (
        <>
          <AppText variant="bodyStrong">
            {percent}% recalled. Your target is {recall.target}%.
          </AppText>
          <Scale percent={percent} />
          <AppText variant="small" color="textSecondary">
            {dueLine(recall)}. {missedLine(recall)}.
          </AppText>
          <AppText variant="small" color="textSecondary">
            {evidenceLine(recall)}
          </AppText>
        </>
      )}
    </View>
  );
}

function Practice({ rows }: { rows: PracticeRow[] }) {
  return (
    <View style={styles.section}>
      <AppText variant="heading3" accessibilityRole="header">
        Practice
      </AppText>
      {rows.length === 0 ? (
        <AppText variant="small" color="textSecondary">
          No exercises finished in the last 30 days.
        </AppText>
      ) : (
        <>
          {rows.map((row) => (
            <View key={row.id} style={styles.track}>
              <AppText
                variant="smallStrong"
                color="textAccent"
                accessibilityRole="header"
              >
                {row.name}
              </AppText>
              {row.values.map((value, index) => (
                <View
                  key={PRACTICE_COLUMNS[index]}
                  style={styles.pair}
                  accessible
                  accessibilityLabel={`${PRACTICE_COLUMNS[index]}: ${value}`}
                >
                  <AppText variant="small" color="textSecondary">
                    {PRACTICE_COLUMNS[index]}
                  </AppText>
                  <AppText variant="small" style={styles.value}>
                    {value}
                  </AppText>
                </View>
              ))}
            </View>
          ))}
          <AppText variant="small" color="textSecondary">
            A transfer check is a similar exercise 3 days later, to see if the
            skill carries over.
          </AppText>
        </>
      )}
    </View>
  );
}

function Gates({ gates }: { gates: ProgressResponse["gates"] }) {
  const theme = useTheme();
  const goals = [
    {
      label: "Medium coding exercises passed on the first try",
      ...gates.firstTries,
    },
    { label: "Design rehearsals passed", ...gates.rehearsals },
  ];
  return (
    <View
      style={[
        styles.gates,
        { backgroundColor: theme.bgCard, borderColor: theme.borderDefault },
      ]}
    >
      <AppText variant="heading3" accessibilityRole="header">
        Readiness gates
      </AppText>
      {goals.map(({ label, passed, goal }) => (
        <View
          key={label}
          style={styles.goal}
          accessible
          accessibilityLabel={`${label}: ${passed} of ${goal}`}
        >
          <AppText variant="smallStrong">{label}</AppText>
          <View style={styles.count}>
            <CountSquares filled={passed} total={goal} />
            <AppText variant="numeric" color="textSecondary">
              {passed} of {goal}
            </AppText>
          </View>
        </View>
      ))}
      <AppText variant="small" color="textSecondary">
        These are goals to aim for. They can't tell you how an interview will
        go.
      </AppText>
    </View>
  );
}

export default function Progress() {
  const router = useRouter();
  const { signOut } = useSession();
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const refresh = useCallback(async () => {
    const [content, progress] = await Promise.all([
      fetchContent(),
      recallApi.loadProgress(),
    ]);
    if (!content.ok || !progress.ok) {
      const signedOut =
        (!content.ok && content.reason === "signed_out") ||
        (!progress.ok && progress.reason === "signed_out");
      if (signedOut) signOut();
      else setLoad({ state: "failed" });
      return;
    }
    const { recall, tracks, gates } = progress.data;
    setLoad({
      state: "ready",
      recall,
      gates,
      rows: practiceRows(content.content.tracks, tracks),
    });
  }, [signOut]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  return (
    <Screen bare>
      <View style={styles.links}>
        <TextLink label="Back to Home" onPress={() => router.replace("/")} />
      </View>
      <Heading title="Progress">
        <AppText variant="small" color="textSecondary">
          Recall and practice from the last 30 days
        </AppText>
      </Heading>

      {load.state === "loading" && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          Loading your progress
        </AppText>
      )}

      {load.state === "failed" && (
        <View accessibilityRole="alert" style={styles.section}>
          <AppText variant="bodyStrong">Your progress didn't load</AppText>
          <AppText variant="small" color="textSecondary">
            Check your connection, then try again. Nothing you've done is lost.
          </AppText>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setLoad({ state: "loading" });
              void refresh();
            }}
          />
        </View>
      )}

      {load.state === "ready" && (
        <>
          <Recall recall={load.recall} />
          <Practice rows={load.rows} />
          <Gates gates={load.gates} />
        </>
      )}

      <View style={styles.links}>
        <TextLink label="Skill map" onPress={() => router.push("/skill-map")} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[3] },
  track: { gap: space[1] },
  pair: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: space[3],
  },
  value: { flexShrink: 1, textAlign: "right" },
  gates: { gap: space[4], borderWidth: 1, padding: space[5] },
  goal: { gap: space[2] },
  count: { flexDirection: "row", alignItems: "center", gap: space[3] },
  links: { minHeight: touchTarget, alignItems: "flex-start" },
});
