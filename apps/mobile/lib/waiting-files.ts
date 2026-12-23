import { File, Paths } from "expo-file-system";
import { createWaitingReviews, pendingToday } from "./waiting-reviews";

// The document folder, because the system may empty the cache folder
const file = () => new File(Paths.document, "waiting-reviews.json");

/** Reviews on this phone that haven't reached the API yet */
export const waitingReviews = createWaitingReviews({
  async read() {
    const kept = file();
    return kept.exists ? kept.text() : null;
  },
  async write(text) {
    const kept = file();
    if (!kept.exists) kept.create({ intermediates: true });
    await kept.write(text);
  },
});

/** How many reviews still wait, and whether today's square waits on one */
export async function heldReviews(
  dayEndsAt: string | null,
): Promise<{ waiting: number; pending: boolean }> {
  const [held, markedAt] = await Promise.all([
    waitingReviews.list(),
    waitingReviews.markedAt(),
  ]);
  return {
    waiting: held.length,
    pending:
      dayEndsAt !== null && pendingToday(held, markedAt, new Date(dayEndsAt)),
  };
}
