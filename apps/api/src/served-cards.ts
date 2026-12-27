import { buildRecallQueue, recallDate } from "@meritory/learning";
import type {
  CompanyStore,
  LiveCompanyCard,
  RecallStore,
  StoredRecallCard,
} from "@meritory/server";
import {
  factsPaused,
  type ServedChapter,
  type ServedFacts,
} from "./content.ts";
import { learnerDay } from "./learner-day.ts";

export const chapterKey = (trackId: string, chapterId: string) =>
  `${trackId}/${chapterId}`;

type BundleIndex = {
  order: Map<string, number>;
  cards: Map<string, { version: number; place: number; facts?: ServedFacts }>;
};
const indexes = new WeakMap<ServedChapter[], BundleIndex>();

// Built once for a bundle, since every due and session read needs it
function bundleIndex(chapters: ServedChapter[]): BundleIndex {
  const kept = indexes.get(chapters);
  if (kept) return kept;
  const order = new Map<string, number>();
  const cards: BundleIndex["cards"] = new Map();
  chapters.forEach((chapter, index) => {
    const key = chapterKey(chapter.trackId, chapter.chapterId);
    order.set(key, index);
    chapter.cards.forEach((card, place) => {
      cards.set(`${key}/${card.id}`, {
        version: card.version,
        place,
        facts: card.facts,
      });
    });
  });
  const built = { order, cards };
  indexes.set(chapters, built);
  return built;
}

/**
 * Cards still in the bundle, with their current version. Chapters come in
 * the order they were started, so a card a chapter gains later comes up
 * beside its chapter, in the chapter's own order. A card that leans on a
 * fact due for a recheck waits, with its schedule kept, until the fact is
 * checked again.
 */
function liveCards(
  stored: StoredRecallCard[],
  chapters: ServedChapter[],
  company: Map<string, LiveCompanyCard>,
  now: Date,
) {
  const { order, cards } = bundleIndex(chapters);
  const startedAt = new Map<string, number>();
  for (const row of stored) {
    const key = chapterKey(row.trackId, row.chapterId);
    const at = row.addedAt.getTime();
    startedAt.set(key, Math.min(at, startedAt.get(key) ?? at));
  }
  return stored
    .flatMap((row) => {
      const key = chapterKey(row.trackId, row.chapterId);
      const extra = company.get(`${key}/${row.cardId}`);
      // A company card comes after the lessons' chapters, in the order its facts were kept
      const card = extra
        ? { version: extra.version, place: row.position }
        : cards.get(`${key}/${row.cardId}`);
      const chapterOrder = extra ? chapters.length : order.get(key);
      if (card === undefined || chapterOrder === undefined) return [];
      const facts = "facts" in card ? card.facts : undefined;
      if (facts && factsPaused(facts, now)) return [];
      return [
        {
          ...row,
          version: card.version,
          place: card.place,
          facts,
          chapterOrder,
          chapterStartedAt: startedAt.get(key) ?? 0,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.chapterStartedAt - b.chapterStartedAt ||
        a.chapterOrder - b.chapterOrder ||
        a.place - b.place,
    );
}

/** A company card's words, which the lessons don't have */
export function companyText(card: LiveCompanyCard | undefined) {
  if (!card) return {};
  const { company, question, answer, url, foundOn } = card;
  return { company: { company, question, answer, url, foundOn } };
}

/** The queue a sitting would serve today, without the session's length limit. Company cards join only when their store is given. */
export async function servedCards(
  store: RecallStore,
  chapters: ServedChapter[],
  userId: string,
  now: Date,
  companyCards?: Pick<CompanyStore, "liveCards">,
) {
  const day = await learnerDay(store, userId, now);
  const today = recallDate(
    now,
    day.stored.timeZone,
    day.stored.learner.dayStartsAt,
  );
  const company = companyCards
    ? await companyCards.liveCards(userId, today)
    : new Map<string, LiveCompanyCard>();
  const cards = liveCards(await store.cards(userId), chapters, company, now);
  const queue = buildRecallQueue(
    cards.map((stored) => ({
      dueAt: stored.card.dueAt,
      scheduleStatus: stored.card.scheduleStatus,
      trackId: stored.trackId,
      stored,
    })),
    now,
    day.limits,
  );
  return { day, cards, queue, company };
}
