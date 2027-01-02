import type {
  MarksResponse,
  ProgressResponse,
  RecordResponse,
  Stamp,
} from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  dueLine,
  evidenceLine,
  missedLine,
  type NamedTrack,
  namedTracks,
  noReviewsLine,
  PRACTICE_COLUMNS,
  type PracticeRow,
  practiceRows,
  type RankRow,
  rankRows,
  recalledPercent,
} from "@meritory/recall-client";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { DroppedNotice, useDropped } from "../components/dropped-notice";
import { Heading } from "../components/heading";
import {
  RanksSection,
  RecordSection,
  StampsSection,
} from "../components/progress/record-sections";
import { Scale } from "../components/scale";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi, recordApi } from "../lib/api";
import { keepCurrent, newestLoad, type Turn } from "../lib/keep-current";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { deviceTimeZone, shownTimeZone } from "../lib/time-zone";
import { heldReviews, sendHeld, waitingReviews } from "../lib/waiting-files";
import { waitingLine } from "../lib/waiting-reviews";

type Load =
  | { state: "loading" }
  | { state: "failed"; waiting: number }
  | ({
      state: "ready";
      rows: PracticeRow[];
      ranks: RankRow[];
      tracks: NamedTrack[];
      /** Each of these says in its own section when it didn't load */
      record: RecordResponse | null;
      marks: MarksResponse | null;
      stamps: Stamp[] | null;
      /** The account's zone, or null when it didn't load */
      timeZone: string | null;
      pending: boolean;
      waiting: number;
    } & Pick<ProgressResponse, "recall" | "gates">);

function Recall({ recall }: { recall: ProgressResponse["recall"] }) {
  const percent = recalledPercent(recall);
  return (
    <View style={styles.section}>
      <AppText variant="heading3" accessibilityRole="header">
        Recall
      </AppText>
      {recall.answered === 0 ? (
        <AppText variant="small" color="textSecondary">
          {noReviewsLine(recall)}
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
  const { user, endSession } = useSession();
  const userId = user?.id ?? null;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [reload] = useState(newestLoad);
  const dropped = useDropped();
  const checkDropped = dropped.check;

  const refresh = useCallback(
    async ({ quiet, latest }: Turn) => {
      if (userId === null) return;
      // Sent before the reads, so the record has every review that could be saved
      if ((await sendHeld(userId)).state === "signed_out") {
        endSession();
        return;
      }
      const [content, progress, record, marks, stamps, me, held] =
        await Promise.all([
          fetchContent(),
          recallApi.loadProgress(),
          recordApi.readRecord(),
          recordApi.readMarks(),
          recordApi.readStamps(),
          recallApi.loadMe(),
          waitingReviews.count(userId),
        ]);
      if (!latest()) return;
      if (!content.ok || !progress.ok) {
        const signedOut =
          (!content.ok && content.reason === "signed_out") ||
          (!progress.ok && progress.reason === "signed_out");
        if (signedOut) endSession();
        else {
          checkDropped();
          if (!quiet) setLoad({ state: "failed", waiting: held });
        }
        return;
      }
      // Only a held answer needs to know where today ends
      const due = held > 0 ? await recallApi.loadDue() : null;
      const { waiting, pending } = await heldReviews(
        userId,
        due?.ok ? due.data : null,
      );
      if (!latest()) return;
      const { recall, tracks, gates, ranks } = progress.data;
      checkDropped();
      setLoad((now) => {
        // A section that didn't load again keeps what it had
        const shown = quiet && now.state === "ready" ? now : null;
        return {
          state: "ready",
          recall,
          gates,
          rows: practiceRows(content.content.tracks, tracks),
          ranks: rankRows(content.content.tracks, ranks),
          tracks: namedTracks(content.content.tracks),
          record: record.ok ? record.data : (shown?.record ?? null),
          marks: marks.ok ? marks.data : (shown?.marks ?? null),
          stamps: stamps.ok ? stamps.data.stamps : (shown?.stamps ?? null),
          timeZone: me.ok ? me.data.timeZone : (shown?.timeZone ?? null),
          pending,
          waiting,
        };
      });
    },
    [userId, endSession, checkDropped],
  );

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
      <Heading title="Progress">
        <AppText variant="small" color="textSecondary">
          Recall and practice from the last 30 days
        </AppText>
      </Heading>
      <DroppedNotice
        dropped={dropped}
        waiting={load.state === "loading" ? 0 : load.waiting}
      />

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
          {load.waiting > 0 && (
            <AppText variant="small" color="textSecondary">
              {waitingLine(load.waiting)}
            </AppText>
          )}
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

      {load.state === "ready" && (
        <>
          <RecordSection
            record={load.record}
            marks={load.marks}
            pending={load.pending}
            waiting={load.waiting}
          />
          <Recall recall={load.recall} />
          <Practice rows={load.rows} />
          <Gates gates={load.gates} />
          <RanksSection rows={load.ranks} />
          <StampsSection
            stamps={load.stamps}
            tracks={load.tracks}
            timeZone={shownTimeZone(load.timeZone, deviceTimeZone())}
          />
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
