import {
  DAYS_AFTER,
  dayName,
  RATING_LABELS,
  type RecallItem,
  type RecallRating,
  type UndoLine,
  undoRetryText,
} from "@meritory/recall-client";
import type { OfflineDay } from "./saved-week";

/** Said once at the top of Today, with any reviews still held */
export function offlineLine(
  /** The phone has a connection, so it's Meritory that can't be reached */
  connected: boolean,
  waiting: number,
): string {
  const start = connected
    ? "We can't reach Meritory right now."
    : "You're offline.";
  const when = connected ? "once we can" : "when you're back online";
  if (waiting === 0) {
    return `${start} Recall still works, and your answers sync ${when}.`;
  }
  return waiting === 1
    ? `${start} 1 review is kept on this phone, and it syncs ${when}.`
    : `${start} ${waiting} reviews are kept on this phone, and they sync ${when}.`;
}

/** Said under mistakes the last sync didn't bring */
export const needsConnection = (mistakes: number) =>
  mistakes === 1 ? "This one needs a connection." : "These need a connection.";

/** The note over Start recall: what waits, and how far ahead the phone can go */
export function savedNote(
  { newWait, through }: OfflineDay,
  connected: boolean,
): string {
  const saved = `Cards due through ${dayName(through)} are saved on this phone.`;
  if (!newWait) return saved;
  const until = connected ? "we can reach Meritory" : "you're online";
  return `New cards wait until ${until}. ${saved}`;
}

/** The line under "Cards done for today" */
export function nextSavedLine({ tomorrow, later, through }: OfflineDay) {
  if (tomorrow === null) return "Today is the last day saved on this phone.";
  if (tomorrow === 1) {
    return "1 more comes up tomorrow, and it's saved on this phone.";
  }
  if (tomorrow > 1) {
    return `${tomorrow} more come up tomorrow, and they're saved on this phone.`;
  }
  return later
    ? `Cards due through ${dayName(through)} are saved on this phone.`
    : `Nothing more comes up through ${dayName(through)}.`;
}

/** The done screen's first line, when some or all of the sitting's answers are held on the phone */
export function keptLine(held: number, total: number): string {
  const [who, are] =
    held === total
      ? [held === 1 ? "It" : "They", held === 1 ? "'s" : "'re"]
      : [`${held} of them`, held === 1 ? " is" : " are"];
  const sync = held === 1 ? "it syncs" : "they sync";
  return `${who}${are} kept on this phone, and ${sync} when you're back online.`;
}

/** What's next for a mistake whose right answer is held, with no date until the API sets it */
export const heldNextLine = (step: RecallItem["step"]) =>
  step === "recall-1"
    ? `Recall 2 comes in ${DAYS_AFTER["recall-2"]} days.`
    : `Its transfer check comes in ${DAYS_AFTER.check} days.`;

/** The line above the next card, which on the phone can be for a rating that hasn't been sent */
export type SittingLine = UndoLine & {
  held?: boolean;
  /** The phone couldn't write the last Undo */
  stuck?: boolean;
};

export const ratedText = (rating: RecallRating, held: boolean) =>
  held
    ? `Last card kept on this phone as ${RATING_LABELS[rating]}.`
    : `Last card saved as ${RATING_LABELS[rating]}.`;

/** What the line says, and whether it's about an Undo that didn't work */
export function lineText(line: SittingLine): { text: string; failed: boolean } {
  if (line.kind === "kept") return { text: line.text, failed: true };
  if (line.stuck) {
    return {
      text: "This phone couldn't undo that rating. Try again.",
      failed: true,
    };
  }
  if (line.offline) return { text: undoRetryText(line), failed: true };
  return { text: ratedText(line.rating, line.held === true), failed: false };
}
