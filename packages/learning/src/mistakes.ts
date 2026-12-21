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
 * The first of these exercises that isn't solved, or none when all of them
 * are. One already checking another mistake comes last.
 */
export function firstUnsolved(
  exercises: readonly (string | null)[],
  solved: ReadonlySet<string>,
  taken: ReadonlySet<string> = new Set(),
): string | null {
  const unsolved = exercises.filter(
    (exercise): exercise is string =>
      exercise !== null && !solved.has(exercise),
  );
  return (
    unsolved.find((exercise) => !taken.has(exercise)) ?? unsolved[0] ?? null
  );
}

/** The exercise that checks a mistake: its sibling, another that shares a skill, or the missed one again */
export function checkExercise(
  { id, sibling, related }: MissedExercise,
  solved: ReadonlySet<string>,
  taken?: ReadonlySet<string>,
): string | null {
  return firstUnsolved([sibling, ...related, id], solved, taken);
}

/** Days a card is missed on before it becomes a mistake, so the normal misses of recall don't */
export const CARD_MISSED_DAYS = 3;

/** A card's answer on one of the learner's days */
export interface CardDay {
  day: string;
  recalled: boolean;
}

/** The first answer on each day, from answers oldest first */
export function firstAnswers<T extends CardDay>(answers: readonly T[]): T[] {
  const first: T[] = [];
  for (const answer of answers) {
    if (first.at(-1)?.day !== answer.day) first.push(answer);
  }
  return first;
}

/** Where a card's mistake stands, worked out afresh from its answers */
export interface CardMistake {
  /** The third missed day */
  missedOn: string;
  step: MistakeStep;
  recall1On: string | null;
  recall2On: string | null;
  /** The first day the step can count: after the last answer that did, or the check's own day */
  dueFrom: string;
}

/**
 * Reads a card's first answers each day, oldest first. A third missed day
 * makes it a mistake, its next two right answers are Recall 1 and Recall 2,
 * and a miss before both are done waits for Recall 1 again. Answers after
 * that leave it to its transfer check.
 */
export function cardMistake(days: readonly CardDay[]): CardMistake | null {
  let missed = 0;
  let state: CardMistake | null = null;
  for (const { day, recalled } of days) {
    const dueFrom = addDays(day, 1);
    if (!state) {
      if (!recalled && ++missed === CARD_MISSED_DAYS) {
        state = {
          missedOn: day,
          step: "recall-1",
          recall1On: null,
          recall2On: null,
          dueFrom,
        };
      }
      continue;
    }
    if (state.step === "check") break;
    if (!recalled) {
      state = { ...state, step: "recall-1", recall1On: null, dueFrom };
    } else if (state.step === "recall-1") {
      state = { ...state, step: "recall-2", recall1On: day, dueFrom };
    } else {
      const check = afterRecall("recall-2", day);
      state = {
        ...state,
        step: check.step,
        recall2On: day,
        dueFrom: check.dueOn,
      };
    }
  }
  return state;
}
