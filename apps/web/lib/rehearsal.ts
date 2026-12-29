import { readStored, writeDraftFor } from "./device-storage";
import { cleanScores, MAX_ANSWER, type Scores } from "./practice";

export interface RehearsalMinutes {
  designReview: number;
  classDesign: number;
  storyAnswer: number;
}

/** The suggested clocks, used until Settings loads */
export const SUGGESTED_MINUTES: RehearsalMinutes = {
  designReview: 45,
  classDesign: 45,
  storyAnswer: 5,
};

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

/** Minutes on the clock, from the learner's settings for the rubric an exercise is scored with */
export function rehearsalMinutes(
  rubricId: string,
  minutes: RehearsalMinutes = SUGGESTED_MINUTES,
): number | null {
  const setting = SETTING_BY_RUBRIC.get(rubricId);
  return setting ? minutes[setting] : null;
}

export interface Run {
  /** The server's session, which keeps the answer and result */
  sessionId: string;
  /** Milliseconds since the epoch, like Date.now() */
  startedAt: number;
  endsAt: number;
  answer: string;
  /** When the answer locked, at the deadline or when finished early */
  lockedAt: number | null;
  scores: Scores;
  /** Set once the learner asked for the result */
  scored: boolean;
}

export interface PastRun {
  startedAt: number;
  total: number;
  max: number;
  /** Empty when the rubric changed during the rehearsal */
  passed: boolean | null;
}

export interface Rehearsals {
  current: Run | null;
  /** Newest first, from the server */
  past: PastRun[];
}

export const NO_REHEARSALS: Rehearsals = { current: null, past: [] };

/** A run on the server's clock, as the session it started gives it */
export function startRun(session: {
  id: string;
  startedAt: number;
  endsAt: number;
}): Run {
  return {
    sessionId: session.id,
    startedAt: session.startedAt,
    endsAt: session.endsAt,
    answer: "",
    lockedAt: null,
    scores: {},
    scored: false,
  };
}

export function isLocked(run: Run, now: number) {
  return run.lockedAt !== null || now >= run.endsAt;
}

/** The parts of a run its clock reads */
type Clocked = Pick<Run, "startedAt" | "endsAt" | "lockedAt">;

/** Whole seconds left, rounded up so the clock shows 0:00 only at the end */
export function secondsLeft(run: Clocked, now: number) {
  const at = run.lockedAt ?? now;
  return Math.max(0, Math.ceil((run.endsAt - at) / 1000));
}

/** Seconds from the start to the lock, or to now while it runs */
export function secondsUsed(run: Clocked, now: number) {
  const at = Math.min(run.lockedAt ?? now, run.endsAt);
  return Math.max(0, Math.round((at - run.startedAt) / 1000));
}

export function timedOut(run: Clocked) {
  return run.lockedAt !== null && run.lockedAt >= run.endsAt;
}

/** Locks the answer now, or at the deadline if that has passed */
export function lockRun(run: Run, now: number): Run {
  if (run.lockedAt !== null) return run;
  return { ...run, lockedAt: Math.min(now, run.endsAt) };
}

/** A locked answer stays as it was */
export function editAnswer(run: Run, answer: string, now: number): Run {
  if (isLocked(run, now)) return run;
  return { ...run, answer: answer.slice(0, MAX_ANSWER) };
}

/** Shows the result once the answer has locked, which the Debrief then saves */
export function markScored(state: Rehearsals): Rehearsals {
  const run = state.current;
  if (!run || run.scored || run.lockedAt === null) return state;
  return { ...state, current: { ...run, scored: true } };
}

export type Stage = "start" | "running" | "locked" | "done";

export function stageOf(state: Rehearsals, now: number): Stage {
  const run = state.current;
  if (!run) return "start";
  if (!isLocked(run, now)) return "running";
  return run.scored ? "done" : "locked";
}

const MARKS = [30, 15, 10, 5, 1];

/**
 * The minute mark the clock just passed, so it's announced a few times
 * instead of every second. Marks at or over the full length are skipped.
 */
export function timeMark(before: number, after: number, total: number) {
  const passed = MARKS.filter((m) => m * 60 < total)
    .filter((m) => after <= m * 60 && m * 60 < before)
    .sort((a, b) => a - b);
  return passed[0] ?? null;
}

export function minutesText(minutes: number) {
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function rehearsalKey(trackId: string, exerciseId: string, version: number) {
  return `meritory.rehearsal.${trackId}.${exerciseId}.v${version}`;
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

const LONGEST = 3 * 60 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A run from before rehearsals were saved on the server has no session, so it's dropped
function cleanRun(value: unknown): Run | null {
  if (typeof value !== "object" || value === null) return null;
  const run = value as Partial<Record<keyof Run, unknown>>;
  const { sessionId, startedAt, endsAt, lockedAt } = run;
  if (typeof sessionId !== "string" || !UUID.test(sessionId)) return null;
  if (!isTime(startedAt) || !isTime(endsAt)) return null;
  if (endsAt <= startedAt || endsAt - startedAt > LONGEST) return null;
  const locked =
    isTime(lockedAt) && lockedAt >= startedAt && lockedAt <= endsAt
      ? lockedAt
      : null;
  return {
    sessionId,
    startedAt,
    endsAt,
    answer:
      typeof run.answer === "string" ? run.answer.slice(0, MAX_ANSWER) : "",
    lockedAt: locked,
    scores: cleanScores(run.scores),
    scored: run.scored === true && locked !== null,
  };
}

/** Reads the rehearsal in progress, dropping anything that doesn't fit */
export function readRehearsals(
  trackId: string,
  exerciseId: string,
  version: number,
): Rehearsals {
  const raw = readStored(rehearsalKey(trackId, exerciseId, version));
  if (!raw) return NO_REHEARSALS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return NO_REHEARSALS;
    const value = parsed as { current?: unknown };
    return { current: cleanRun(value.current), past: [] };
  } catch {
    return NO_REHEARSALS;
  }
}

export function writeRehearsals(
  trackId: string,
  exerciseId: string,
  version: number,
  rehearsals: Rehearsals,
) {
  const { current } = rehearsals;
  writeDraftFor(
    trackId,
    rehearsalKey(trackId, exerciseId, version),
    current ? JSON.stringify({ current }) : null,
  );
}
