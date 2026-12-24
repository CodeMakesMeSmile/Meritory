import { RANKS, type Rank } from "./ranks.ts";
import { type DatedWeek, type JudgedWeek, runStart } from "./record.ts";

/** Each kind of stamp, which marks a milestone once it's reached */
export const STAMP_KINDS = [
  "first-entry",
  "first-mock-loop",
  "retained",
  "rank",
  "on-record",
  "back-on-record",
] as const;

export type StampKind = (typeof STAMP_KINDS)[number];

/** Run lengths in weeks that earn an On record stamp */
export const ON_RECORD_WEEKS = [12, 52] as const;

/** Weeks without a kept week before a kept one counts as Back on record */
export const BACK_ON_RECORD_GAP = 4;

/** A stamp to store, where the key tells one event of its kind from another */
export interface EarnedStamp {
  kind: StampKind;
  key: string;
  trackId?: string;
  skillId?: string;
  rank?: Rank;
  weeks?: number;
  earnedAt: Date;
}

/** Weeks from the current run's first week through this one, both counted, or 0 with no run */
export function runWeeks(weeks: readonly JudgedWeek[]): number {
  const start = runStart(weeks);
  return start === null ? 0 : weeks.length - start;
}

/**
 * Finished weeks that met their goal after at least the gap of finished weeks
 * that didn't. Away weeks count neither way, and the current week waits until
 * it's finished.
 */
export function backOnRecordWeeks<T extends JudgedWeek>(
  weeks: readonly T[],
  gap = BACK_ON_RECORD_GAP,
): T[] {
  const back: T[] = [];
  let missed = 0;
  for (const week of weeks) {
    if (week.away) continue;
    if (!week.finished) break;
    if (week.practiceDays < week.goal) {
      missed++;
      continue;
    }
    if (missed >= gap) back.push(week);
    missed = 0;
  }
  return back;
}

/**
 * The record stamps these weeks have earned. On record is once for each
 * length, dated the start of the week the run reached it. Back on record is
 * once for each return, keyed and dated by its week.
 */
export function recordStamps(weeks: readonly DatedWeek[]): EarnedStamp[] {
  const stamps: EarnedStamp[] = [];
  const start = runStart(weeks);
  if (start !== null) {
    for (const length of ON_RECORD_WEEKS) {
      const reached = weeks[start + length - 1];
      if (reached) {
        stamps.push({
          kind: "on-record",
          key: String(length),
          weeks: length,
          earnedAt: reached.start,
        });
      }
    }
  }
  for (const week of backOnRecordWeeks(weeks)) {
    stamps.push({ kind: "back-on-record", key: week.date, earnedAt: week.end });
  }
  return stamps;
}

/** One Rank reached stamp for each rank from Checked up to this one */
export function rankStamps(
  trackId: string,
  rank: Rank,
  earnedAt: Date,
): EarnedStamp[] {
  return RANKS.slice(1, RANKS.indexOf(rank) + 1).map((step) => ({
    kind: "rank",
    key: `${trackId}/${step}`,
    trackId,
    rank: step,
    earnedAt,
  }));
}

/** The Retained stamp for a skill, once ever */
export function retainedStamp(
  trackId: string,
  skillId: string,
  earnedAt: Date,
): EarnedStamp {
  return {
    kind: "retained",
    key: `${trackId}/${skillId}`,
    trackId,
    skillId,
    earnedAt,
  };
}

/** The First entry stamp, dated by the first mark */
export function firstEntryStamp(firstMarkAt: Date): EarnedStamp {
  return { kind: "first-entry", key: "first", earnedAt: firstMarkAt };
}
