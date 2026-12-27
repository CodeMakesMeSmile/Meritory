import {
  DAY_STARTS_AT_HOUR,
  dayReader,
  earlierDayStart,
  recallDayStart,
} from "./day.ts";

/** Recall days the Progress page looks back over, today included */
export const PROGRESS_DAYS = 30;

/** The most rehearsal results Progress lists, newest first */
export const MAX_REHEARSAL_RESULTS = 50;

/** Goals to aim for, which can't say how an interview will go */
export const READINESS_GOALS = { firstTries: 8, rehearsals: 3 } as const;

/** Rubrics timed as a full interview round, which leaves out a single story */
const DESIGN_ROUNDS: ReadonlySet<string> = new Set([
  "design-review",
  "class-design",
]);

/** When the first of the recall days the Progress page covers began */
export function progressStart(
  now: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  return earlierDayStart(
    recallDayStart(now, timeZone, startHour),
    PROGRESS_DAYS - 1,
    timeZone,
    startHour,
  );
}

export interface ProgressAnswer {
  /** Any id that's unique among the answers */
  card: string;
  at: Date;
  recalled: boolean;
  /** The card had come due for review, so it wasn't new or in its learning steps */
  review: boolean;
}

export interface RecallResults {
  answered: number;
  recalled: number;
  missedThisWeek: number;
}

/**
 * Counts the first answer to each card on each recall day, when the card was
 * due for review. Answers must be oldest first.
 */
export function recallResults(
  answers: readonly ProgressAnswer[],
  week: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): RecallResults {
  const dayOf = dayReader(timeZone, startHour);
  const lastDay = new Map<string, string>();
  const results = { answered: 0, recalled: 0, missedThisWeek: 0 };
  for (const { card, at, recalled, review } of answers) {
    const day = dayOf(at);
    const first = lastDay.get(card) !== day;
    lastDay.set(card, day);
    if (!first || !review) continue;
    results.answered += 1;
    if (recalled) results.recalled += 1;
    else if (at >= week) results.missedThisWeek += 1;
  }
  return results;
}

export interface PracticeResult {
  trackId: string;
  exerciseId: string;
  kind: "coding" | "design";
  mode: "practice" | "rehearsal";
  rubricId: string;
  finishedAt: Date;
  /** Null when the rubric changed during the session */
  passed: boolean | null;
  lookedUp: boolean | null;
  testsPassed: boolean;
  transferCheck: boolean;
}

export interface TrackResults {
  exercises: { finished: number; passed: number };
  transferChecks: { finished: number; passed: number };
  scoredBy: "tests" | "self" | "both";
}

/** What was finished in each track since then, leaving out rehearsals */
export function practiceResults(
  sessions: readonly PracticeResult[],
  since: Date,
): Map<string, TrackResults> {
  const byTrack = new Map<string, PracticeResult[]>();
  for (const session of sessions) {
    if (session.mode === "rehearsal" || session.finishedAt < since) continue;
    const others = byTrack.get(session.trackId);
    if (others) others.push(session);
    else byTrack.set(session.trackId, [session]);
  }
  const exercises = (of: PracticeResult[]) =>
    new Set(of.map((session) => session.exerciseId)).size;
  return new Map(
    [...byTrack].map(([trackId, finished]) => {
      const passed = finished.filter((session) => session.passed);
      const check = (session: PracticeResult) => session.transferCheck;
      const kinds = new Set(finished.map((session) => session.kind));
      const only = kinds.has("coding") ? "tests" : "self";
      return [
        trackId,
        {
          exercises: {
            finished: exercises(finished),
            passed: exercises(passed),
          },
          transferChecks: {
            finished: finished.filter(check).length,
            passed: passed.filter(check).length,
          },
          scoredBy: kinds.size > 1 ? "both" : only,
        },
      ];
    }),
  );
}

const exerciseKey = (session: PracticeResult) =>
  `${session.trackId}/${session.exerciseId}`;

/** Exercises that count and passed in their very first session, with nothing looked up */
export function firstTryPasses(
  sessions: readonly PracticeResult[],
  counts: (trackId: string, exerciseId: string) => boolean,
): number {
  const first = new Map<string, PracticeResult>();
  for (const session of sessions) {
    if (session.kind !== "coding") continue;
    const key = exerciseKey(session);
    const earlier = first.get(key);
    // A rehearsal shows which hidden cases failed, so the first to finish in any mode is the first tried
    if (!earlier || session.finishedAt < earlier.finishedAt) {
      first.set(key, session);
    }
  }
  return [...first.values()].filter(
    (session) =>
      session.mode === "practice" &&
      session.testsPassed &&
      session.passed === true &&
      session.lookedUp === false &&
      counts(session.trackId, session.exerciseId),
  ).length;
}

/** Different exercises passed as a timed design review or class design */
export function rehearsalPasses(sessions: readonly PracticeResult[]): number {
  return new Set(
    sessions
      .filter(
        (session) =>
          session.mode === "rehearsal" &&
          session.passed === true &&
          DESIGN_ROUNDS.has(session.rubricId),
      )
      .map(exerciseKey),
  ).size;
}

export interface RehearsalSession {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  kind: "coding" | "design";
  mode: "practice" | "rehearsal";
  /** Whether the last run passed every test, always false for design */
  testsPassed: boolean;
  finishedAt: Date;
  /** Null when the rubric changed during the session */
  passed: boolean | null;
  total: number | null;
  max: number | null;
  /** The deadline, null for untimed practice */
  endsAt: Date | null;
  /** When the answer locked, at the deadline or when finished early */
  lockedAt: Date | null;
}

export interface RehearsalResult {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  finishedAt: Date;
  passed: boolean | null;
  total: number;
  max: number;
  /** The answer locked at the deadline, not before it */
  ranOut: boolean;
  /** Whole seconds on the clock at the lock, rounded up so 0 means it ran out */
  secondsLeft: number;
}

/**
 * Rehearsals finished since then, newest first. A lock at or after the
 * deadline ran out of time, which is the rule the rehearsal page's own clock
 * follows.
 */
export function rehearsalResults(
  sessions: readonly RehearsalSession[],
  since: Date,
): RehearsalResult[] {
  return sessions
    .flatMap((session) => {
      const { mode, finishedAt, total, max, endsAt, lockedAt } = session;
      if (mode !== "rehearsal" || finishedAt < since) return [];
      // A rehearsal only finishes once it has locked and been scored
      if (!endsAt || !lockedAt || total === null || max === null) return [];
      const left = endsAt.getTime() - lockedAt.getTime();
      return [
        {
          trackId: session.trackId,
          chapterId: session.chapterId,
          exerciseId: session.exerciseId,
          finishedAt,
          // A coding rehearsal passes only with its tests, whatever its Debrief scored
          passed:
            session.kind === "coding" && session.passed && !session.testsPassed
              ? false
              : session.passed,
          total,
          max,
          ranOut: left <= 0,
          secondsLeft: Math.max(0, Math.ceil(left / 1000)),
        },
      ];
    })
    .sort((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime())
    .slice(0, MAX_REHEARSAL_RESULTS);
}
