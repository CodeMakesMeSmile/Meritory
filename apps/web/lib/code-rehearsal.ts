import type {
  CodeLanguage,
  CodeRunResponse,
  PracticeRun,
  PracticeSession,
  RehearsalBlock,
} from "@meritory/contracts";
import { readStored, writeDraftFor } from "./device-storage";

/** The clock and the caps, kept here so the page doesn't load the API schemas */
export const CODING_MINUTES = 30;
export const MAX_PLAN = 2000;
export const MAX_COST = 200;
export const MAX_REHEARSAL_CODE = 12000;

export interface Approach {
  plan: string;
  cost: string;
}

/** The hidden tests' one run, with the runner's messages when this visit ran them */
export interface HiddenRun {
  status: "pass" | "fail" | "error";
  passed: number;
  total: number;
  tests: {
    name: string;
    status: "pass" | "fail" | "error";
    message?: string;
  }[];
  message?: string;
  ranAt: Date;
}

/** A coding rehearsal on the server's clock, as its session gives it */
export interface CodeRun {
  sessionId: string;
  /** Milliseconds since the epoch, like Date.now() */
  startedAt: number;
  endsAt: number;
  /** Empty until the editor opens */
  approach: Approach | null;
  lockedAt: number | null;
  run: HiddenRun | null;
}

export type CodeStage = "start" | "approach" | "running" | "locked";

/** The clock running out locks it here too, before the server says so */
export function codeStage(run: CodeRun | null, now: number): CodeStage {
  if (!run) return "start";
  if (run.lockedAt !== null || now >= run.endsAt) return "locked";
  return run.approach ? "running" : "approach";
}

/** The run with its clock ended now, for when the server's clock ran out first */
export function clockEnded(run: CodeRun, at: number): CodeRun {
  return { ...run, endsAt: Math.min(run.endsAt, at) };
}

/** What a draft the server refused means for the page, or nothing when the next save may work */
export function draftRefusal(
  code: string | undefined,
): "time-up" | "too-long" | null {
  if (code === "practice_deadline_passed") return "time-up";
  // The route's own answer, or the body limit's, which counts bytes
  if (code === "code_too_large" || code === "payload_too_large")
    return "too-long";
  return null;
}

/** Said under the editor as soon as a draft doesn't fit, so it isn't a surprise at the submit */
export const DRAFT_TOO_LONG =
  "Your code and approach together are too long to save, so your last changes aren't saved yet. Shorten the code, and it saves again.";

/** The saved run, with the messages the runner sent in this visit */
export function hiddenRun(
  saved: PracticeRun,
  result?: CodeRunResponse | null,
): HiddenRun {
  const messages = new Map(result?.tests.map((t) => [t.name, t.message]));
  return {
    status: saved.status,
    passed: saved.passed,
    total: saved.total,
    tests: saved.tests.map((test) => ({
      ...test,
      message: messages.get(test.name),
    })),
    message: result?.message,
    ranAt: new Date(saved.ranAt),
  };
}

/** The open rehearsal a session holds, or nothing when it isn't one */
export function codeRun(session: PracticeSession): CodeRun | null {
  if (session.mode !== "rehearsal" || !session.endsAt) return null;
  const run = session.runs.at(0);
  return {
    sessionId: session.id,
    startedAt: Date.parse(session.startedAt),
    endsAt: Date.parse(session.endsAt),
    approach: session.approach,
    lockedAt: session.lockedAt ? Date.parse(session.lockedAt) : null,
    run: run ? hiddenRun(run) : null,
  };
}

export type ApproachErrors = Partial<Record<keyof Approach, string>>;

/** What's missing or too long, with the message for each field */
export function checkApproach({ plan, cost }: Approach): ApproachErrors {
  const errors: ApproachErrors = {};
  if (plan.trim() === "") {
    errors.plan = "Write your plan to open the editor. A rough one is fine.";
  } else if (plan.trim().length > MAX_PLAN) {
    errors.plan = "Plan must be 2,000 characters or less.";
  }
  if (cost.trim() === "") {
    errors.cost = "Add the time and space cost to open the editor.";
  } else if (cost.trim().length > MAX_COST) {
    errors.cost = "Time and space cost must be 200 characters or less.";
  }
  return errors;
}

// Postgres can't keep a NUL, and the cost is one line
const NUL = String.fromCharCode(0);
const isControl = (char: string) => {
  const code = char.charCodeAt(0);
  return code < 32 || code === 127;
};

/** The approach as it's sent, without characters the server refuses */
export function sentApproach({ plan, cost }: Approach): Approach {
  return {
    plan: plan.replaceAll(NUL, "").trim(),
    cost: [...cost]
      .map((char) => (isControl(char) ? " " : char))
      .join("")
      .trim(),
  };
}

/** Why a rehearsal can't start here, in the page's words */
export const BLOCKED_TEXT: Record<RehearsalBlock, string> = {
  "chapter-not-practised":
    "Rehearsals open once you've finished a practice session in this chapter. The Practice tab is the place to start.",
  solved:
    "You've already passed this one, so it isn't new to you. A rehearsal is for a problem you haven't solved yet.",
  "runner-offline":
    "The code runner isn't running, and a rehearsal needs it to run the hidden tests. Start it in Ubuntu, then open this page again.",
};

export type Codes = Partial<Record<CodeLanguage, string>>;

/** The code being written, kept in this browser between the saves to the server */
export interface KeptCode {
  sessionId: string;
  language: CodeLanguage;
  codes: Codes;
}

function keptKey(trackId: string, exerciseId: string) {
  return `meritory.rehearsal.${trackId}.${exerciseId}.code`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isLanguage = (value: unknown): value is CodeLanguage =>
  value === "typescript" || value === "python";

/** Reads the code kept for a rehearsal, dropping anything that doesn't fit */
export function readKeptCode(
  trackId: string,
  exerciseId: string,
): KeptCode | null {
  const raw = readStored(keptKey(trackId, exerciseId));
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { sessionId, language, codes } = value as Record<string, unknown>;
    if (typeof sessionId !== "string" || !UUID.test(sessionId)) return null;
    if (!isLanguage(language)) return null;
    const kept: Codes = {};
    if (typeof codes === "object" && codes !== null) {
      for (const [name, code] of Object.entries(codes)) {
        if (isLanguage(name) && typeof code === "string") {
          kept[name] = code.slice(0, MAX_REHEARSAL_CODE);
        }
      }
    }
    return { sessionId, language, codes: kept };
  } catch {
    return null;
  }
}

export function writeKeptCode(
  trackId: string,
  exerciseId: string,
  kept: KeptCode | null,
) {
  writeDraftFor(
    trackId,
    keptKey(trackId, exerciseId),
    kept ? JSON.stringify(kept) : null,
  );
}
