import type {
  ContentResponse,
  Mistake,
  PracticeCause,
} from "@meritory/contracts";
import {
  DAYS_AFTER,
  type MistakeRating,
  recallItems as sharedItems,
  mistakeRows as sharedRows,
} from "@meritory/recall-client";
import { chapterPath, type Track } from "./content";
import { becomesMistake, checkDay, type DebriefTransfer } from "./debrief";
import { exercisePath } from "./practice";

export {
  afterRating,
  DAYS_AFTER,
  doneHeading,
  MISTAKE_RATING_LABELS,
  MISTAKE_RATINGS,
  type MistakeRow,
  type MistakeSitting,
  matchingLesson,
  mistakeNames,
  nextLine,
  openLine,
  type RecalledMistake,
  type RecallItem,
  ratingWait,
  recallButton,
  recallsDue,
  refusedText,
  STEP_COLUMNS,
  type StepView,
  startSitting,
  type Turn,
  withoutCurrent,
} from "@meritory/recall-client";

export type RecallRating = MistakeRating;

/** A row for each mistake, in the API's order */
export const mistakeRows = (
  mistakes: readonly Mistake[],
  tracks: readonly Track[],
  thisYear: string,
) =>
  sharedRows(mistakes, tracks, thisYear, {
    exercise: exercisePath,
    recall: "/recall",
  });

/** Today's recalls, leaving out any whose exercise the bundle no longer has */
export const recallItems = (
  content: ContentResponse,
  mistakes: readonly Mistake[],
  thisYear: string,
) => sharedItems(content, mistakes, thisYear, chapterPath);

/**
 * What saving the Debrief sets, or nothing until the answers decide it. A miss
 * needs its cause first, since only some causes become mistakes.
 */
export function whatHappensNext(
  { checkFor, nextCheck, ifMissed }: DebriefTransfer,
  passed: boolean,
  cause: PracticeCause | null,
  mixed = false,
): string | null {
  if (!passed && cause === null) return null;
  if (becomesMistake(!passed, cause)) {
    if (!ifMissed) return null;
    const second = `Recall 2 comes ${DAYS_AFTER["recall-2"]} days later`;
    const check = `, then a transfer check ${DAYS_AFTER.check} days after that`;
    return `Recall 1 is tomorrow, ${checkDay(ifMissed.recallOn)}. ${second}${ifMissed.check ? check : ""}. Each one shows on Home when it's due.`;
  }
  if (ifMissed?.checkAgainOn) {
    return passed
      ? "That was the last step, so this mistake is done."
      : `This transfer check comes back on ${checkDay(ifMissed.checkAgainOn)}. It shows on Home that day.`;
  }
  if (!nextCheck || checkFor) return null;
  const stays = mixed ? ", and this exercise stays in mixed practice" : "";
  return `Transfer check on ${checkDay(nextCheck.dueOn)}: ${nextCheck.title}, the sibling of this problem. It shows on Home that day${stays}.`;
}
