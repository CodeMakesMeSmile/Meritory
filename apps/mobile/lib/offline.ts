import { keptContent } from "./content-copy";
import { contentFiles } from "./content-files";
import { type Offline, openOffline } from "./saved-week";
import { savedWeek } from "./saved-week-files";
import { waitingReviews } from "./waiting-files";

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
      held: () => waitingReviews.held(userId, true),
    },
    new Date(),
  );
}
