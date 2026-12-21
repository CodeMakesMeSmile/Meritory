import { addDays } from "./interview.ts";

/** Days from a Debrief to its transfer check, so it tests transfer and not short-term memory */
export const TRANSFER_DAYS = 3;

export type MistakeStep = "recall-1" | "recall-2" | "check";

/** Days from finishing the step before, which starts with the miss itself */
export const MISTAKE_DAYS: Readonly<Record<MistakeStep, number>> = {
  "recall-1": 1,
  "recall-2": 2,
  check: 4,
};

/** The step a mistake is on, and the learner's own day it's due */
export interface MistakeState {
  step: MistakeStep;
  dueOn: string;
}

const NEXT_STEP = { "recall-1": "recall-2", "recall-2": "check" } as const;

/** Causes that say how the attempt went, not what the learner still has to learn */
const NOT_KNOWLEDGE: ReadonlySet<string> = new Set(["out-of-time", "froze"]);

/** Whether a miss with this cause is something recall can fix */
export function isKnowledgeGap(cause: string | null | undefined): boolean {
  return Boolean(cause) && !NOT_KNOWLEDGE.has(cause as string);
}

const stepFrom = (step: MistakeStep, today: string): MistakeState => ({
  step,
  dueOn: addDays(today, MISTAKE_DAYS[step]),
});

/** Where a mistake begins, and where a missed transfer check sends it back to */
export function firstRecall(today: string): MistakeState {
  return stepFrom("recall-1", today);
}

/** The step after a recall, dated from the day it was done, so a late one moves the rest */
export function afterRecall(
  step: Exclude<MistakeStep, "check">,
  today: string,
): MistakeState {
  return stepFrom(NEXT_STEP[step], today);
}

/** The same transfer check again, when the miss wasn't a knowledge gap */
export function checkAgain(today: string): MistakeState {
  return { step: "check", dueOn: addDays(today, TRANSFER_DAYS) };
}

export interface MissedExercise {
  id: string;
  /** Empty when the sibling left the content */
  sibling: string | null;
  /** Other exercises that share a skill, in the order to try them */
  related: readonly string[];
}

/**
 * The exercise that checks a mistake: its sibling, another that shares a
 * skill, or the missed one again. Never one that's already solved, so there's
 * none when all of them are. One already checking another mistake comes last.
 */
export function checkExercise(
  { id, sibling, related }: MissedExercise,
  solved: ReadonlySet<string>,
  taken: ReadonlySet<string> = new Set(),
): string | null {
  const unsolved = [sibling, ...related, id].filter(
    (exercise): exercise is string =>
      exercise !== null && !solved.has(exercise),
  );
  return (
    unsolved.find((exercise) => !taken.has(exercise)) ?? unsolved[0] ?? null
  );
}
