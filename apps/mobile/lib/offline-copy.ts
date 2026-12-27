import { dayName } from "@meritory/recall-client";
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

/** Said under mistakes, which are recalled with the server for now */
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

/** The done screen's first line, when the sitting's answers are held on the phone */
export const keptLine = (count: number) =>
  count === 1
    ? "It's kept on this phone, and it syncs when you're back online."
    : "They're kept on this phone, and they sync when you're back online.";
