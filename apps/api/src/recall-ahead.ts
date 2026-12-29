import {
  RECALL_AHEAD_DAYS,
  type RecallAheadResponse,
} from "@meritory/contracts";
import {
  nextRecallDayStart,
  recallDate,
  recallTargetFor,
  SCHEDULER_VERSION,
} from "@meritory/learning";
import type { CompanyStore, RecallStore } from "@meritory/server";
import { pausesOn, type ServedChapter } from "./content.ts";
import { companyText, servedCards } from "./served-cards.ts";

/** The most cards one answer holds, soonest due first, so a long gap can't make it huge */
export const AHEAD_LIMIT = 1000;

/**
 * What a phone needs to run recall for a week with no connection: each day's
 * rules, and every card that comes due in it with its schedule. New cards
 * come for today only, since the server counts the new cards a day.
 */
export async function recallAhead(
  deps: {
    store: RecallStore;
    chapters: ServedChapter[];
    company?: Pick<CompanyStore, "liveCards">;
  },
  userId: string,
  now: Date,
): Promise<RecallAheadResponse> {
  const { day, cards, queue, company } = await servedCards(
    deps.store,
    deps.chapters,
    userId,
    now,
    deps.company,
  );
  const { timeZone, learner, interviewDate } = day.stored;
  const days: RecallAheadResponse["days"] = [];
  let startsAt = day.start;
  for (let i = 0; i < RECALL_AHEAD_DAYS; i++) {
    const endsAt = nextRecallDayStart(startsAt, timeZone, learner.dayStartsAt);
    const date = recallDate(startsAt, timeZone, learner.dayStartsAt);
    days.push({
      date,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      target: recallTargetFor(interviewDate, date, learner),
      reviewsLeft:
        i === 0 ? (day.limits.reviewsLeft ?? null) : learner.reviewsPerDay,
    });
    startsAt = endsAt;
  }
  const end = startsAt.getTime();

  const pauseOf = (stored: (typeof cards)[number]) => {
    const date = stored.facts ? pausesOn(stored.facts) : null;
    return date === null ? null : new Date(`${date}T00:00:00Z`);
  };
  const due = cards
    .filter((stored) => {
      if (stored.card.scheduleStatus === "new") return false;
      const at = stored.card.dueAt.getTime();
      const pause = pauseOf(stored)?.getTime() ?? Number.POSITIVE_INFINITY;
      return at < end && at < pause;
    })
    .sort((a, b) => a.card.dueAt.getTime() - b.card.dueAt.getTime());
  const fresh = queue
    .map(({ stored }) => stored)
    .filter(({ card }) => card.scheduleStatus === "new");

  return {
    madeAt: now.toISOString(),
    schedulerVersion: SCHEDULER_VERSION,
    days,
    cards: [...due, ...fresh].slice(0, AHEAD_LIMIT).map((stored) => {
      const { card, trackId, chapterId, cardId } = stored;
      const words = company.get(`${trackId}/${chapterId}/${cardId}`);
      return {
        trackId,
        chapterId,
        cardId,
        version: stored.version,
        retry: stored.lastMissed,
        addedAt: stored.addedAt.toISOString(),
        schedule: {
          stability: card.stability,
          stabilityFast: card.stabilityFast,
          difficulty: card.difficulty,
          state: card.state,
          scheduleStatus: card.scheduleStatus,
          reps: card.reps,
          lapses: card.lapses,
          scheduledDays: card.scheduledDays,
          learningStep: card.learningStep,
          dueAt: card.dueAt.toISOString(),
          lastReviewAt: card.lastReviewAt?.toISOString() ?? null,
        },
        pausesAt: pauseOf(stored)?.toISOString() ?? null,
        ...companyText(words),
      };
    }),
  };
}
