import {
  type DecisionRecord,
  emptyRecord,
  parseRecord,
  type RecordGap,
  recordGaps,
  recordText,
} from "@meritory/contracts";
import {
  MAX_ANSWER,
  REQUIRED_LEVEL,
  type Rubric,
  type Scores,
} from "./practice";

type Criterion = Rubric["criteria"][number];

/** The record in a draft's answer, or an empty one when it holds none yet */
export function readRecord(answer: string): DecisionRecord {
  return parseRecord(answer) ?? emptyRecord();
}

/** What stops a record from being scored, as the gaps the learner can fix */
export function scoringGaps(
  record: DecisionRecord,
  patterns: readonly { id: string }[],
): (RecordGap | { kind: "long" })[] {
  const gaps: (RecordGap | { kind: "long" })[] = recordGaps(record, patterns);
  // Quotes and line breaks take more room once saved
  if (recordText(record).length > MAX_ANSWER) gaps.push({ kind: "long" });
  return gaps;
}

/** One of the review's checks, as the learner scored it */
export interface ReviewCheck {
  id: string;
  name: string;
  /** Level 3 or 4 */
  met: boolean;
  level: number;
  /** The rubric's own sentence for the level picked */
  reason: string;
}

/** Each scored criterion as Met or Fix, in the rubric's order */
export function reviewChecks(
  criteria: readonly Criterion[],
  scores: Scores,
): ReviewCheck[] {
  return criteria.flatMap((criterion) => {
    const level = scores[criterion.id];
    const reason =
      level === undefined ? undefined : criterion.levels[level - 1];
    if (level === undefined || reason === undefined) return [];
    return [
      {
        id: criterion.id,
        name: criterion.name,
        met: level >= REQUIRED_LEVEL,
        level,
        reason,
      },
    ];
  });
}

/** "4 of 6 met" */
export function metLine(checks: readonly ReviewCheck[]): string {
  const met = checks.filter((check) => check.met).length;
  return `${met} of ${checks.length} met`;
}

const DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** A fact's YYYY-MM-DD day as "Nov 2, 2026", the same in every time zone */
export function factDay(date: string): string {
  return DAY.format(new Date(`${date}T00:00:00Z`));
}
