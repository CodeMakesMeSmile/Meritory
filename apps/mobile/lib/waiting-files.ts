import { File, Paths } from "expo-file-system";
import { recallApi } from "./api";
import {
  createWaitingReviews,
  createWaitingStore,
  pendingToday,
  type SendResult,
  type WaitingDisk,
  within,
} from "./waiting-reviews";

// The document folder, because the system may empty the cache folder
const file = (name: string) => new File(Paths.document, name);

export const documentDisk: WaitingDisk = {
  exists: (name) => file(name).exists,
  text: (name) => file(name).text(),
  async write(name, text) {
    const next = file(name);
    if (!next.exists) next.create({ intermediates: true });
    await next.write(text);
  },
  move: (from, to) => file(from).move(file(to), { overwrite: true }),
  delete: (name) => file(name).delete(),
};

/** Reviews on this phone that haven't reached the API yet */
export const waitingReviews = createWaitingReviews(
  createWaitingStore(documentDisk),
);

/** How long a screen waits for held reviews to send before it loads anyway */
const SCREEN_WAIT_MS = 5_000;

const STILL_WAITING: SendResult = { state: "waiting", dropped: 0 };

/** Sends what's held, and stops waiting after the limit while the send carries on */
export function sendHeld(userId: string): Promise<SendResult> {
  return within(
    waitingReviews.send(userId, recallApi.saveReview),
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
