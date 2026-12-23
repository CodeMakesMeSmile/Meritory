import type { RecallApi, ReviewToSave } from "@meritory/recall-client";

/** Where the phone keeps reviews that didn't reach the API yet */
export interface WaitingStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

type Kept = Omit<ReviewToSave, "answeredAt"> & { answeredAt: string };

interface Saved {
  reviews: Kept[];
  /** The latest answer this phone saved that earned a mark */
  markedAt: string | null;
}

const EMPTY: Saved = { reviews: [], markedAt: null };
const DAY_MS = 86_400_000;

/** The API gives a mark when the card was due by the time it was answered */
export const earnsMark = (review: ReviewToSave) =>
  new Date(review.card.dueAt).getTime() <= review.answeredAt.getTime();

const sameCard = (a: ReviewToSave, b: ReviewToSave) =>
  a.card.trackId === b.card.trackId &&
  a.card.chapterId === b.card.chapterId &&
  a.card.cardId === b.card.cardId;

function parse(text: string | null): Saved {
  if (!text) return EMPTY;
  try {
    const value = JSON.parse(text) as Partial<Saved> | null;
    return {
      reviews: Array.isArray(value?.reviews) ? value.reviews : [],
      markedAt: typeof value?.markedAt === "string" ? value.markedAt : null,
    };
  } catch {
    return EMPTY;
  }
}

const revive = (kept: Kept): ReviewToSave => ({
  ...kept,
  answeredAt: new Date(kept.answeredAt),
});

const later = (a: string | null, b: Date) =>
  a && new Date(a).getTime() >= b.getTime() ? a : b.toISOString();

export type SendResult = "sent" | "waiting" | "signed_out";

/**
 * Reviews that didn't save are kept and sent again later. Each keeps the id it
 * was made with, so the API stores it once however often it's sent.
 */
export function createWaitingReviews(store: WaitingStore) {
  // Changes take turns, so two saves can't both write over the same old list
  let turn: Promise<unknown> = Promise.resolve();
  let sending: Promise<SendResult> | null = null;

  const read = async () => parse(await store.read().catch(() => null));

  function change(edit: (saved: Saved) => Saved): Promise<void> {
    const next = turn.then(async () => {
      await store.write(JSON.stringify(edit(await read())));
    });
    turn = next.catch(() => {});
    return next.catch(() => {});
  }

  function settle(review: ReviewToSave, saved: boolean) {
    return change(({ reviews, markedAt }) => ({
      // A newer answer to the same card wins, so the older one isn't sent after it
      reviews: reviews.filter(
        (kept) =>
          kept.id !== review.id &&
          !(
            saved &&
            sameCard(revive(kept), review) &&
            kept.answeredAt <= review.answeredAt.toISOString()
          ),
      ),
      markedAt:
        saved && earnsMark(review)
          ? later(markedAt, review.answeredAt)
          : markedAt,
    }));
  }

  async function sendAll(save: RecallApi["saveReview"]): Promise<SendResult> {
    const { reviews } = await read();
    const oldest = reviews
      .map(revive)
      .sort((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime());
    for (const review of oldest) {
      const result = await save(review);
      if (result.ok) {
        // Null means it was undone, so it never counted
        await settle(review, result.data !== null);
      } else if (result.reason === "signed_out") {
        return "signed_out";
      } else if (result.refused) {
        await settle(review, false);
      } else {
        return "waiting";
      }
    }
    return "sent";
  }

  return {
    async list(): Promise<ReviewToSave[]> {
      return (await read()).reviews.map(revive);
    },

    async markedAt(): Promise<Date | null> {
      const { markedAt } = await read();
      return markedAt ? new Date(markedAt) : null;
    },

    /** A save that may pass on a later try */
    hold(review: ReviewToSave) {
      return change(({ reviews, markedAt }) => ({
        reviews: [
          ...reviews.filter((kept) => kept.id !== review.id),
          { ...review, answeredAt: review.answeredAt.toISOString() },
        ],
        markedAt,
      }));
    },

    /** It reached the API, or won't ever, so it stops waiting */
    settle,

    /** Sends what's waiting, oldest first, and stops at the first that can't go */
    send(save: RecallApi["saveReview"]): Promise<SendResult> {
      sending ??= sendAll(save).finally(() => {
        sending = null;
      });
      return sending;
    },

    /** After sign-out, so the next account doesn't send this one's answers */
    clear() {
      return change(() => EMPTY);
    },
  };
}

export type WaitingReviews = ReturnType<typeof createWaitingReviews>;

/**
 * Today's square shows as waiting when a review that earns a mark is held
 * from today, and this phone hasn't already saved a mark today. The server
 * count never has the held review added to it.
 */
export function pendingToday(
  waiting: ReviewToSave[],
  markedAt: Date | null,
  dayEndsAt: Date,
): boolean {
  const end = dayEndsAt.getTime();
  const today = (time: Date) =>
    time.getTime() < end && time.getTime() >= end - DAY_MS;
  if (markedAt && today(markedAt)) return false;
  return waiting.some(
    (review) => earnsMark(review) && today(review.answeredAt),
  );
}

/** Said before a sign-out that would remove reviews the API never got */
export function signOutAsk(count: number): string {
  const held =
    count === 1 ? "1 review hasn't synced" : `${count} reviews haven't synced`;
  return `${held} yet. Signing out removes ${count === 1 ? "it" : "them"} from this phone, so ${count === 1 ? "it" : "they"} won't count.`;
}

/** "2 reviews waiting to sync", said with what happens to them */
export function waitingLine(count: number): string {
  if (count === 1) {
    return "1 review waiting to sync. It's kept on this phone until then.";
  }
  return `${count} reviews waiting to sync. They're kept on this phone until then.`;
}
