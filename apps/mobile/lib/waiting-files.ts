import { recallApi } from "./api";
import { documentDisk } from "./document-disk";
import { savedWeek } from "./saved-week-files";
import {
  createWaitingReviews,
  createWaitingStore,
  pendingToday,
  type SendResult,
  within,
} from "./waiting-reviews";

/** Reviews on this phone that haven't reached the API yet */
export const waitingReviews = createWaitingReviews(
  createWaitingStore(documentDisk),
  savedWeek.answered,
);

/** How long a screen waits for held reviews to send before it loads anyway */
const SCREEN_WAIT_MS = 5_000;

const STILL_WAITING: SendResult = { state: "waiting", dropped: 0 };

/** Sends what's held, and stops waiting after the limit while the send carries on */
export function sendHeld(userId: string): Promise<SendResult> {
  return within(
    waitingReviews.send(userId, recallApi.saveReview, recallApi.undoReview),
    SCREEN_WAIT_MS,
    STILL_WAITING,
  );
}

/** How many reviews still wait, and whether today's square waits on one */
export async function heldReviews(
  userId: string,
  day: { dayStartedAt?: string; dayEndsAt: string } | null,
): Promise<{ waiting: number; pending: boolean }> {
  const [held, markedAt] = await Promise.all([
    waitingReviews.list(userId),
    waitingReviews.markedAt(userId),
  ]);
  return {
    waiting: held.length,
    pending:
      day !== null &&
      pendingToday(
        held,
        markedAt,
        new Date(day.dayEndsAt),
        day.dayStartedAt ? new Date(day.dayStartedAt) : null,
      ),
  };
}
