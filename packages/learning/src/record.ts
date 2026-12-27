import { dayReader } from "./day.ts";
import { addDays, isCalendarDate } from "./interview.ts";
import { type ClockWeek, clockWeeks, weekPracticeDays } from "./week.ts";

/** Practice days a week, from Settings */
export const PRACTICE_GOAL = { min: 1, max: 7, suggested: 3 } as const;

/** Away weeks a learner may take in each calendar quarter */
export const AWAY_WEEKS_PER_QUARTER = 2;

/** How far ahead an Away week may be taken */
export const AWAY_WEEKS_AHEAD = 52;

/** The settings a week is judged by, as they stood when it began */
export interface RecordSettings {
  timeZone: string;
  startHour: number;
  goal: number;
}

/** Settings that were in effect until a moment, when they changed */
export interface PastRecordSettings extends RecordSettings {
  until: Date;
}

export interface JudgedWeek {
  practiceDays: number;
  goal: number;
  away: boolean;
  /** False only for the current week */
  finished: boolean;
}

export interface RunTotals {
  /** Practice days in the current run */
  daysOnRecord: number;
  /** The longest run so far, the current one included */
  bestRun: number;
}

/** Where the current run began, as an index into the weeks, with the totals */
function walkRuns(weeks: readonly JudgedWeek[]): RunTotals & {
  start: number | null;
} {
  let run: number | null = null;
  let start: number | null = null;
  let best = 0;
  for (const [i, week] of weeks.entries()) {
    if (week.away) continue;
    if (run === null) {
      if (week.practiceDays > 0) {
        run = week.practiceDays;
        start = i;
      }
    } else if (week.finished && week.practiceDays < week.goal) {
      run = null;
      start = null;
    } else {
      run += week.practiceDays;
    }
    best = Math.max(best, run ?? 0);
  }
  return { daysOnRecord: run ?? 0, bestRun: best, start };
}

/**
 * Walks the weeks oldest first. A run starts in a week with practice, which is
 * never judged. After that, a finished week that misses its goal ends the run
 * and its own days are dropped. Away weeks count neither way.
 */
export function judgeRuns(weeks: readonly JudgedWeek[]): RunTotals {
  const { daysOnRecord, bestRun } = walkRuns(weeks);
  return { daysOnRecord, bestRun };
}

/** The index of the week the current run began in, or null with no run */
export function runStart(weeks: readonly JudgedWeek[]): number | null {
  return walkRuns(weeks).start;
}

/**
 * The settings in effect at any moment. Past settings must be sorted by
 * `until`, and the current ones apply after the last of them.
 */
export function settingsReader(
  past: readonly PastRecordSettings[],
  current: RecordSettings,
): (time: Date) => RecordSettings {
  return (time) =>
    past.find((settings) => settings.until.getTime() > time.getTime()) ??
    current;
}

/** The calendar quarter of a YYYY-MM-DD date, as its first and the next quarter's first day */
export function quarterOf(date: string): { from: string; to: string } {
  const year = Number(date.slice(0, 4));
  const first = Math.floor((Number(date.slice(5, 7)) - 1) / 3) * 3;
  const day = (y: number, month: number) =>
    new Date(Date.UTC(y, month, 1)).toISOString().slice(0, 10);
  return { from: day(year, first), to: day(year, first + 3) };
}

export type AwayWeekProblem = "not_monday" | "passed" | "too_far";

/** Why a week can't be taken as an Away week, or null when it can */
export function awayWeekProblem(
  week: string,
  thisWeek: string,
): AwayWeekProblem | null {
  if (!isCalendarDate(week) || new Date(`${week}T00:00:00Z`).getUTCDay() !== 1)
    return "not_monday";
  if (week < thisWeek) return "passed";
  if (week > addDays(thisWeek, 7 * AWAY_WEEKS_AHEAD)) return "too_far";
  return null;
}

export interface RecordInput {
  /** Recall day times with a mark, oldest first */
  practiceTimes: readonly Date[];
  past: readonly PastRecordSettings[];
  current: RecordSettings;
  /** Mondays the learner took as Away weeks */
  awayWeeks: readonly string[];
  now: Date;
}

export interface LearnerRecord extends RunTotals {
  thisWeek: {
    date: string;
    practiceDays: number;
    goal: number;
    away: boolean;
    /** Whether a mark already falls on the learner's today */
    todayCounts: boolean;
  };
  /** The goal from next week on, when it differs from this week's */
  nextGoal: number | null;
  awayWeeksLeft: number;
  /** This week and later ones taken as Away weeks, soonest first */
  upcomingAway: string[];
}

/** A judged week with the Monday it's named for and when it starts and ends */
export interface DatedWeek extends JudgedWeek {
  date: string;
  start: Date;
  end: Date;
}

/** Every week from the one holding the first mark through this one, oldest first */
export function judgedWeeks(input: RecordInput): DatedWeek[] {
  const { practiceTimes, current, now } = input;
  const settingsAt = settingsReader(input.past, current);
  const weeks: ClockWeek[] = clockWeeks(
    practiceTimes[0] ?? now,
    now,
    settingsAt,
  );
  const practiceDays = weekPracticeDays(weeks, practiceTimes);
  const away = new Set(input.awayWeeks);
  return weeks.map((week, i) => ({
    date: week.date,
    start: week.start,
    end: week.end,
    practiceDays: practiceDays[i] ?? 0,
    goal: settingsAt(week.start).goal,
    away: away.has(week.date),
    finished: i < weeks.length - 1,
  }));
}

/** The learner's days on record, judged from their marks and settings history */
export function learnerRecord(input: RecordInput): LearnerRecord {
  const judged = judgedWeeks(input);
  const thisWeek = judged.at(-1) as DatedWeek;
  const { from, to } = quarterOf(thisWeek.date);
  const takenThisQuarter = input.awayWeeks.filter(
    (week) => week >= from && week < to,
  ).length;
  // Times come oldest first, so only the last can be from today
  const dayOf = dayReader(input.current.timeZone, input.current.startHour);
  const last = input.practiceTimes.at(-1);
  return {
    ...judgeRuns(judged),
    thisWeek: {
      date: thisWeek.date,
      practiceDays: thisWeek.practiceDays,
      goal: thisWeek.goal,
      away: thisWeek.away,
      todayCounts: last !== undefined && dayOf(last) === dayOf(input.now),
    },
    nextGoal: input.current.goal === thisWeek.goal ? null : input.current.goal,
    awayWeeksLeft: Math.max(0, AWAY_WEEKS_PER_QUARTER - takenThisQuarter),
    upcomingAway: input.awayWeeks
      .filter((week) => week >= thisWeek.date)
      .toSorted(),
  };
}
