import type { MarksResponse, RecordResponse, Stamp } from "@meritory/contracts";
import { space } from "@meritory/design-tokens";
import {
  marksNote,
  marksPercent,
  type NamedTrack,
  RANK_NAMES,
  type RankRow,
  rankSteps,
  ranksNote,
  stampDate,
  stampKey,
  stampName,
  stampRings,
  thisWeekText,
} from "@meritory/recall-client";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  bestRunText,
  rankSpoken,
  recordNote,
  weekWithPending,
} from "../../lib/record";
import { useTheme } from "../../lib/theme";
import { waitingLine } from "../../lib/waiting-reviews";
import { AppText } from "../app-text";
import { CountSquares } from "../count-squares";
import { DueTag } from "../due-tag";
import { Scale } from "../scale";
import { StampSeal } from "../stamp-seal";

/** The newest seals pressed on the page, with every stamp listed below them */
export const SEALS_SHOWN = 4;

const RANK_STEPS = 4;
const SEAL_SIZE = 120;

/** A flat section under a hairline, like the phone frames */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.section, { borderTopColor: theme.borderSubtle }]}>
      <AppText variant="heading3" accessibilityRole="header">
        {title}
      </AppText>
      {children}
    </View>
  );
}

function Pair({ label, value }: { label: string; value: string | number }) {
  return (
    <View
      style={styles.pair}
      accessible
      accessibilityLabel={`${label}: ${value}`}
    >
      <AppText variant="small">{label}</AppText>
      <AppText variant="numeric" color="textSecondary">
        {value}
      </AppText>
    </View>
  );
}

function Missing({ text }: { text: string }) {
  return (
    <AppText variant="small" color="textSecondary">
      {text}
    </AppText>
  );
}

const AGAIN = "Check your connection, then open Progress again.";

/** Days on record, this week's squares, and marks against the person's own average */
export function RecordSection({
  record,
  marks,
  pending,
  waiting,
}: {
  record: RecordResponse | null;
  marks: MarksResponse | null;
  /** Today's square waits on a review this phone still holds */
  pending: boolean;
  /** Reviews this phone still holds, from any day */
  waiting: number;
}) {
  if (!record) {
    return (
      <Section title="Record">
        <Missing text={`Your record didn't load. ${AGAIN}`} />
      </Section>
    );
  }
  const squares = weekWithPending(record.thisWeek, pending);
  return (
    <Section title="Record">
      <Pair label="Days on record" value={record.daysOnRecord} />
      <Pair label="Best run" value={bestRunText(record.bestRun)} />
      <Pair label="This week" value={thisWeekText(record.thisWeek)} />
      {squares && (
        <CountSquares
          filled={squares.filled}
          pending={squares.pending}
          total={squares.total}
        />
      )}
      {marks ? (
        <>
          <Pair label="Marks this week" value={marks.thisWeek} />
          <Scale percent={marksPercent(marks)} />
          {marks.average > 0 && <Missing text={marksNote(marks)} />}
        </>
      ) : (
        <Missing text={`Your marks didn't load. ${AGAIN}`} />
      )}
      <Missing text={recordNote(record)} />
      {waiting > 0 && <Missing text={waitingLine(waiting)} />}
    </Section>
  );
}

/** Each track's rank as four steps, with the due tag when skills fell below it */
export function RanksSection({ rows }: { rows: RankRow[] }) {
  return (
    <Section title="Ranks">
      {rows.map((row) => (
        <View
          key={row.trackId}
          style={styles.rank}
          accessible
          accessibilityLabel={rankSpoken(row)}
        >
          <View style={styles.pair}>
            <AppText variant="small" color="textAccent">
              {row.name}
            </AppText>
            <AppText variant="numeric" color="textSecondary">
              {RANK_NAMES[row.rank]}
            </AppText>
          </View>
          <View style={styles.steps}>
            <CountSquares filled={rankSteps(row.rank)} total={RANK_STEPS} />
            {row.recheckDue && (
              <DueTag label="Recheck due" spoken="Recheck due" />
            )}
          </View>
        </View>
      ))}
      <Missing text={ranksNote(rows)} />
    </Section>
  );
}

/** Earned stamps pressed onto the page, and each one's name and date as text */
export function StampsSection({
  stamps,
  tracks,
  timeZone,
}: {
  stamps: Stamp[] | null;
  tracks: NamedTrack[];
  timeZone: string;
}) {
  const theme = useTheme();
  if (!stamps) {
    return (
      <Section title="Stamps">
        <Missing text={`Your stamps didn't load. ${AGAIN}`} />
      </Section>
    );
  }
  if (stamps.length === 0) {
    return (
      <Section title="Stamps">
        <Missing text="Stamps appear here with their date when you reach a milestone." />
      </Section>
    );
  }
  const dated = stamps.map((stamp) => ({
    stamp,
    key: stampKey(stamp),
    name: stampName(stamp, tracks),
    date: stampDate(stamp.earnedAt, timeZone),
  }));
  return (
    <Section title="Stamps">
      <View style={styles.field}>
        {dated.slice(0, SEALS_SHOWN).map(({ stamp, key, date }, index) => (
          // Every other seal sits a little lower, so the field reads as pressed by hand
          <View
            key={key}
            style={[styles.seal, index % 2 === 1 && styles.lower]}
          >
            <StampSeal
              stamp={stamp}
              rings={stampRings(stamp, tracks)}
              date={date}
              size={SEAL_SIZE}
              pressed
            />
          </View>
        ))}
      </View>
      <View style={[styles.list, { borderTopColor: theme.borderSubtle }]}>
        {dated.map(({ key, name, date }) => (
          <View
            key={key}
            style={styles.pair}
            accessible
            accessibilityLabel={`${name}, ${date}`}
          >
            <AppText variant="small" style={styles.name}>
              {name}
            </AppText>
            <AppText variant="numeric" color="textSecondary">
              {date}
            </AppText>
          </View>
        ))}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[2], borderTopWidth: 1, paddingTop: space[5] },
  pair: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: space[2],
  },
  rank: { gap: space[2], paddingTop: space[1] },
  steps: { flexDirection: "row", alignItems: "center", gap: space[3] },
  field: { flexDirection: "row", flexWrap: "wrap" },
  seal: { width: "50%", alignItems: "center", paddingVertical: space[1] },
  lower: { paddingTop: space[5] },
  list: { gap: space[2], borderTopWidth: 1, paddingTop: space[4] },
  name: { flexShrink: 1 },
});
