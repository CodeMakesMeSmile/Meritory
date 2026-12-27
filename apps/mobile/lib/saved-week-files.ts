import { keptContent } from "./content-copy";
import { contentFiles } from "./content-files";
import {
  createSavedWeek,
  type Offline,
  openOffline,
  WEEK_FILES,
} from "./saved-week";
import { documentDisk, waitingReviews } from "./waiting-files";
import { createWaitingStore } from "./waiting-reviews";

/** The next 7 days of recall, kept from the last sync */
export const savedWeek = createSavedWeek(
  createWaitingStore(documentDisk, WEEK_FILES),
);

/** How long a screen waits for the server when the phone could show its saved week instead */
const ONLINE_WAIT_MS = 10_000;

/** With no saved week there's nothing else to show, so the wait has no limit of its own */
export async function onlineLimit(userId: string): Promise<number | null> {
  return (await savedWeek.read(userId)) ? ONLINE_WAIT_MS : null;
}

/** Today and Recall from what's on the phone, with nothing asked of the server */
export function loadOffline(userId: string): Promise<Offline> {
  return openOffline(
    {
      week: () => savedWeek.read(userId),
      content: () => keptContent(contentFiles),
      held: () => waitingReviews.list(userId, true),
    },
    new Date(),
  );
}
