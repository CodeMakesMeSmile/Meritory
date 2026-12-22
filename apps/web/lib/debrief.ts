import type {
  FinishPracticeBody,
  PracticeCause,
  PracticeSession,
} from "@meritory/contracts";
import { readStored, writeStored } from "./device-storage";
import { cleanScores } from "./practice";
import {
  finishPractice,
  getPractice,
  type PracticeOutcome,
} from "./practice-api";

/** A lesson is one line, kept here so the page doesn't load the API schemas */
export const MAX_LESSON = 140;

/** What went wrong, in the frames' order, one pick on a miss */
export const CAUSES: readonly { value: PracticeCause; label: string }[] = [
  { value: "unknown-approach", label: "Didn't know the approach" },
  { value: "wrong-invariant", label: "Wrong invariant" },
  { value: "code-bug", label: "Bug in the code" },
  { value: "missed-edge-case", label: "Missed an edge case" },
  { value: "unsure-language", label: "Unsure of the language" },
  { value: "cant-explain", label: "Couldn't explain it" },
  { value: "out-of-time", label: "Ran out of time" },
  { value: "froze", label: "Knew it but froze" },
];

const CAUSE_VALUES: readonly string[] = CAUSES.map((c) => c.value);

/** Causes recall can't fix, the same ones the API keeps out of mistakes */
const HOW_IT_WENT: readonly PracticeCause[] = ["out-of-time", "froze"];

/** Whether this miss becomes a mistake, whose recalls ask for the line */
export function becomesMistake(miss: boolean, cause: PracticeCause | null) {
  return miss && cause !== null && !HOW_IT_WENT.includes(cause);
}

export interface DebriefAnswers {
  lookedUp: boolean | null;
  explained: boolean | null;
  cause: PracticeCause | null;
  lesson: string;
}

export const NO_ANSWERS: DebriefAnswers = {
  lookedUp: null,
  explained: null,
  cause: null,
  lesson: "",
};

export type DebriefField = "lookedUp" | "explained" | "cause" | "lesson";

/** In the order the questions show, so focus goes to the first one */
export const FIELD_ORDER: readonly DebriefField[] = [
  "lookedUp",
  "explained",
  "cause",
  "lesson",
];

export type DebriefErrors = Partial<Record<DebriefField, string>>;

/** What's missing or too long, with the message for each */
export function checkAnswers(
  answers: DebriefAnswers,
  miss: boolean,
): DebriefErrors {
  const errors: DebriefErrors = {};
  if (answers.lookedUp === null) {
    errors.lookedUp = "Pick yes or no to save your Debrief.";
  }
  if (answers.explained === null) {
    errors.explained = "Pick yes or no to save your Debrief.";
  }
  if (miss && answers.cause === null) {
    errors.cause = "Pick the main cause to save your Debrief.";
  }
  const lesson = answers.lesson.trim();
  if (lesson.length > MAX_LESSON) {
    errors.lesson = `One line to remember must be ${MAX_LESSON} characters or less.`;
  } else if (lesson === "" && becomesMistake(miss, answers.cause)) {
    errors.lesson =
      "Write one line to save your Debrief. Tomorrow's recall asks for it.";
  }
  return errors;
}

/** The errors on screen after an answer changes, without adding any before the next save */
export function errorsLeft(
  shown: DebriefErrors,
  found: DebriefErrors,
): DebriefErrors {
  const left: DebriefErrors = {};
  for (const field of FIELD_ORDER) {
    if (shown[field] && found[field]) left[field] = found[field];
  }
  return left;
}

/** The finish request for these answers, once checkAnswers finds nothing */
export function finishBody(
  answers: DebriefAnswers,
  miss: boolean,
  base: Pick<
    FinishPracticeBody,
    "scores" | "answer" | "activeSeconds" | "firstPassSeconds"
  >,
): FinishPracticeBody {
  const lesson = answers.lesson.trim();
  return {
    ...base,
    lookedUp: answers.lookedUp === true,
    explained: answers.explained === true,
    ...(miss && answers.cause ? { cause: answers.cause } : {}),
    ...(lesson ? { lesson } : {}),
  };
}

/** What the page says when a save didn't land */
export function saveProblem(
  outcome: Exclude<PracticeOutcome<unknown>, { ok: true }>,
) {
  if (outcome.reason === "signed_out") {
    return "You've been signed out. Sign in again, then try again. Your Debrief is kept in this browser.";
  }
  return "Your Debrief didn't save. It's kept in this browser, so nothing is lost. Check your connection, then try again.";
}

// True when the finished session holds these same answers
function savedAlready(session: PracticeSession, body: FinishPracticeBody) {
  return (
    session.finishedAt !== null &&
    session.lookedUp === body.lookedUp &&
    session.explained === body.explained &&
    (session.cause ?? undefined) === body.cause &&
    (session.lesson ?? undefined) === body.lesson
  );
}

export interface OpenDebrief {
  sessionId: string;
  answers: DebriefAnswers;
  /** The levels the learner picked, for coding, which scores in the Debrief */
  scores: Record<string, number>;
}

type DebriefMode = "practice" | "rehearsal" | "mixed";

const FINISHED = "practice_finished";

const RUN_ADDED = "practice_run_added";
const RUN_ADDED_TEXT = "A test run just finished. Save your Debrief again.";

/** What the page says when the session was finished from another tab or device */
export const ENDED_ELSEWHERE =
  "This session was already finished in another tab or on another device, so this Debrief can't be added to it.";

/**
 * Finishes the session with the Debrief. A retry after a save whose answer
 * got lost finds it finished, which counts when the server kept these answers.
 */
export async function saveDebrief(
  sessionId: string,
  body: FinishPracticeBody,
): Promise<{ saved: true } | { saved: false; problem: string; ended?: true }> {
  const finished = await finishPractice(sessionId, body);
  if (finished.ok) return { saved: true };
  if (finished.code === FINISHED) {
    const session = await getPractice(sessionId);
    if (session.ok && savedAlready(session.value, body)) return { saved: true };
    // Finished with other answers, so trying this session again can't work
    if (session.ok)
      return { saved: false, problem: ENDED_ELSEWHERE, ended: true };
  }
  if (finished.code === RUN_ADDED)
    return { saved: false, problem: RUN_ADDED_TEXT };
  return { saved: false, problem: saveProblem(finished) };
}

function openKey(trackId: string, exerciseId: string, mode: DebriefMode) {
  return `meritory.debrief.${trackId}.${exerciseId}.${mode}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cleanAnswers(value: unknown): DebriefAnswers {
  if (typeof value !== "object" || value === null) return NO_ANSWERS;
  const v = value as Partial<Record<keyof DebriefAnswers, unknown>>;
  const flag = (x: unknown) => (typeof x === "boolean" ? x : null);
  return {
    lookedUp: flag(v.lookedUp),
    explained: flag(v.explained),
    cause:
      typeof v.cause === "string" && CAUSE_VALUES.includes(v.cause)
        ? (v.cause as PracticeCause)
        : null,
    lesson: typeof v.lesson === "string" ? v.lesson.slice(0, 1000) : "",
  };
}

/** The Debrief open for an exercise, kept until it saves so a reload or a failed save loses nothing */
export function readOpenDebrief(
  trackId: string,
  exerciseId: string,
  mode: DebriefMode,
): OpenDebrief | null {
  const raw = readStored(openKey(trackId, exerciseId, mode));
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const v = value as Partial<Record<keyof OpenDebrief, unknown>>;
    if (typeof v.sessionId !== "string" || !UUID.test(v.sessionId)) return null;
    return {
      sessionId: v.sessionId,
      answers: cleanAnswers(v.answers),
      scores: cleanScores(v.scores),
    };
  } catch {
    return null;
  }
}

export function writeOpenDebrief(
  trackId: string,
  exerciseId: string,
  mode: DebriefMode,
  open: OpenDebrief | null,
) {
  writeStored(
    openKey(trackId, exerciseId, mode),
    open ? JSON.stringify(open) : null,
  );
}

/** What a session means for transfer checks and mistakes, as the API says */
export type DebriefTransfer = Pick<
  PracticeSession,
  "checkFor" | "nextCheck" | "ifMissed"
>;

/** "Friday, December 4" for a YYYY-MM-DD day, which is the same anywhere */
export function checkDay(day: string) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

/** Reads the session for what comes after it, and nothing when it can't */
export async function readTransfer(
  sessionId: string,
): Promise<DebriefTransfer | null> {
  const session = await getPractice(sessionId);
  if (!session.ok) return null;
  const { checkFor, nextCheck, ifMissed } = session.value;
  return { checkFor, nextCheck, ifMissed };
}

/** "41 minutes", rounded up so a short session isn't 0 */
export function durationText(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}
