import type { Mistake, TodayItem } from "@meritory/contracts";
import { afterRecall } from "@meritory/learning";
import { recallsDue } from "@meritory/recall-client";
import type { RecallToSave } from "./waiting-reviews";

/** The mistakes a sitting can ask about by the last saved day. Transfer checks need an exercise, so they stay online. */
export const recallsBy = (mistakes: readonly Mistake[], lastDay: string) =>
  mistakes.filter(
    ({ step, lineFor, dueOn }) =>
      step !== "check" && lineFor !== null && dueOn <= lastDay,
  );

/**
 * The mistakes to recall today, once every answer since the sync is counted.
 * A right one moves its mistake on from the day it was given, as the API does.
 */
export function mistakesToday(
  mistakes: readonly Mistake[],
  /** In the order they were given */
  answers: readonly RecallToSave[],
  dayOf: (at: Date) => string,
  today: string,
): Mistake[] {
  const byId = new Map(mistakes.map((mistake) => [mistake.id, mistake]));
  for (const { mistakeId, step, rating, answeredAt } of answers) {
    const mistake = byId.get(mistakeId);
    if (rating === "missed" || mistake?.step !== step) continue;
    byId.set(mistakeId, {
      ...mistake,
      ...afterRecall(step, dayOf(answeredAt)),
    });
  }
  const standing = [...byId.values()].map((mistake) => ({
    ...mistake,
    due: mistake.dueOn <= today,
  }));
  return recallsDue(standing).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** Leaves out a mistake whose right answer is still held, which the server's list can't know */
export const withoutHeld = (
  mistakes: readonly Mistake[],
  held: readonly RecallToSave[],
) =>
  mistakes.filter(
    ({ id, step }) =>
      !held.some(
        (recall) =>
          recall.mistakeId === id &&
          recall.step === step &&
          recall.rating === "got-it",
      ),
  );

/** Today's row for them, the same as the API's */
export function mistakesRow(due: readonly Mistake[]): TodayItem[] {
  const missed = [...new Set(due.map(({ missedOn }) => missedOn))].sort();
  const [missedOn] = missed;
  const [first] = due;
  if (!first || !missedOn) return [];
  return [
    {
      kind: "mistakes",
      titles: due.map(({ title }) => title),
      missedOn,
      severalDays: missed.length > 1,
      dueOn: first.dueOn,
    },
  ];
}
