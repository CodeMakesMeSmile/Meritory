import { interviewStatus, isCalendarDate } from "./interview.ts";
import { type RehearsalMinutes, SUGGESTED_SETTINGS } from "./settings.ts";

const DAY = 24 * 60 * 60 * 1000;

/**
 * The setting that times each rubric. A design review or a class design is a
 * full interview round, and a story is one answer in a behavioral round. Other
 * rubrics have no rehearsal until they get a length.
 */
const SETTING_BY_RUBRIC: ReadonlyMap<string, keyof RehearsalMinutes> = new Map([
  ["design-review", "designReview"],
  ["class-design", "classDesign"],
  ["story-review", "storyAnswer"],
]);

/** Minutes on the rehearsal clock for the rubric an exercise is scored with, or null when it has none */
export function rehearsalLength(
  rubricId: string,
  minutes: RehearsalMinutes = SUGGESTED_SETTINGS.rehearsalMinutes,
): number | null {
  const setting = SETTING_BY_RUBRIC.get(rubricId);
  return setting ? minutes[setting] : null;
}

/** Whole days from today to a date, both as YYYY-MM-DD, so 0 on the day */
export function daysUntil(date: string, today: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY,
  );
}

/**
 * Whether Today suggests a timed rehearsal: from the first day of the
 * interview weeks through the interview day, until one is finished that week
 */
export function rehearsalDue({
  interviewDate,
  interviewWeeks,
  today,
  finishedThisWeek,
}: {
  interviewDate: string | null;
  interviewWeeks: number;
  /** The learner's own calendar day */
  today: string;
  /** Whether a rehearsal finished since the learner's Monday */
  finishedThisWeek: boolean;
}): boolean {
  return (
    !finishedThisWeek &&
    // A date that isn't one suggests nothing, so Today still loads
    (interviewDate === null || isCalendarDate(interviewDate)) &&
    interviewStatus(interviewDate, today, interviewWeeks) === "on"
  );
}

export interface RehearsalExercise {
  trackId: string;
  chapterId: string;
  exerciseId: string;
}

export interface FinishedSession extends RehearsalExercise {
  mode: "practice" | "rehearsal";
  finishedAt: Date;
  /** Null when the rubric changed during the session */
  passed: boolean | null;
}

const chapterKey = (at: RehearsalExercise) => `${at.trackId}/${at.chapterId}`;
const exerciseKey = (at: RehearsalExercise) => `${at.trackId}/${at.exerciseId}`;

/**
 * The exercise to rehearse, out of the ones in chapters with a finished
 * practice session: one never rehearsed, then the one rehearsed longest ago.
 * Between two of those, one not passed yet comes first, since it's still new.
 */
export function pickRehearsal<T extends RehearsalExercise>(
  /** Exercises that have a rehearsal, in content order */
  exercises: readonly T[],
  finished: readonly FinishedSession[],
): T | null {
  const practised = new Set<string>();
  const solved = new Set<string>();
  const rehearsedAt = new Map<string, number>();
  for (const session of finished) {
    if (session.passed) solved.add(exerciseKey(session));
    if (session.mode !== "rehearsal") {
      // A rehearsal alone doesn't make its chapter practised
      practised.add(chapterKey(session));
      continue;
    }
    const key = exerciseKey(session);
    const at = session.finishedAt.getTime();
    rehearsedAt.set(key, Math.max(at, rehearsedAt.get(key) ?? at));
  }
  // Never rehearsed first, and content order breaks the last tie, since the sort is stable
  const [pick] = exercises
    .filter((exercise) => practised.has(chapterKey(exercise)))
    .sort(
      (a, b) =>
        (rehearsedAt.get(exerciseKey(a)) ?? -1) -
          (rehearsedAt.get(exerciseKey(b)) ?? -1) ||
        Number(solved.has(exerciseKey(a))) - Number(solved.has(exerciseKey(b))),
    );
  return pick ?? null;
}
