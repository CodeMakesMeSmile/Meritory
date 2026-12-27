import type {
  RecallAheadCard,
  RecallRating,
  TodayItem,
} from "@meritory/contracts";
import {
  newRecallCard,
  nextDueDates,
  type RecallCard,
  reviewRecallCard,
  SCHEDULER_VERSION,
} from "@meritory/learning";
import { type ReviewToSave, sittingCards } from "@meritory/recall-client";
import { describe, expect, it } from "vitest";
import {
  createSavedWeek,
  heldDueAt,
  offlineDay,
  openOffline,
  parseWeek,
  type SavedWeek,
  SITTING_LIMIT,
  weekState,
} from "./saved-week";
import { keep } from "./waiting-reviews";

const ME = "user-a";
const OTHER = "user-b";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// Each day runs from 4 a.m. in Toronto, and the first is Thursday, December 24
const DATES = [24, 25, 26, 27, 28, 29, 30].map((d) => `2026-12-${d}`);
const startOf = (index: number) =>
  new Date(Date.parse("2026-12-24T09:00:00Z") + index * DAY);
/** 10 a.m. on a day of the week, 0 being the day of the sync */
const morning = (index: number) =>
  new Date(startOf(index).getTime() + 6 * 60 * MINUTE);
const NOW = morning(0);

const scheduleOf = (card: RecallCard): RecallAheadCard["schedule"] => ({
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
});

/** A card out of its learning steps, last seen in early December */
function learned(cardId: string): RecallCard {
  const at = new Date("2026-12-01T15:00:00Z");
  const easy = reviewRecallCard(newRecallCard(cardId, at), "easy", at).card;
  expect(easy.scheduleStatus).toBe("review");
  return easy;
}

const ahead = (
  cardId: string,
  dueAt: Date,
  over: Partial<RecallAheadCard> = {},
): RecallAheadCard => ({
  trackId: "dsa",
  chapterId: "arrays",
  cardId,
  version: 1,
  retry: false,
  schedule: { ...scheduleOf(learned(cardId)), dueAt: dueAt.toISOString() },
  pausesAt: null,
  ...over,
});

const fresh = (
  cardId: string,
  over: Partial<RecallAheadCard> = {},
): RecallAheadCard => ({
  ...ahead(cardId, NOW, over),
  schedule: scheduleOf(newRecallCard(cardId, startOf(0))),
});

function week(
  cards: RecallAheadCard[],
  over: { reviewsLeft?: number | null; items?: TodayItem[] } = {},
): SavedWeek {
  return {
    version: 1,
    userId: ME,
    ahead: {
      madeAt: NOW.toISOString(),
      schedulerVersion: SCHEDULER_VERSION,
      days: DATES.map((date, i) => ({
        date,
        startsAt: startOf(i).toISOString(),
        endsAt: startOf(i + 1).toISOString(),
        target: 0.9,
        reviewsLeft: over.reviewsLeft ?? null,
      })),
      cards,
    },
    due: {
      newLeftToday: 0,
      newCardsPerDay: 7,
      waiting: 0,
      reviewsPerDay: null,
      reviewsLeftToday: null,
      dueTomorrow: 0,
      overdue: 0,
      dayEndsAt: startOf(1).toISOString(),
      chapters: ["arrays", "graphs"].map((chapterId) => ({
        trackId: "dsa",
        chapterId,
        due: 0,
        new: cards.filter(
          (card) =>
            card.chapterId === chapterId &&
            card.schedule.scheduleStatus === "new",
        ).length,
        offered: 0,
        learned: 11,
        total: 21,
      })),
    },
    today: { today: "2026-12-24", top: over.items ?? [], more: [], next: null },
    since: [],
  };
}

const ids = (day: ReturnType<typeof offlineDay>) =>
  day?.session.cards.map(({ cardId }) => cardId);

let made = 0;
function answer(
  from: SavedWeek,
  held: ReviewToSave[],
  cardId: string,
  rating: RecallRating,
  at: Date,
): ReviewToSave {
  const card = offlineDay(from, held, at)?.session.cards.find(
    (one) => one.cardId === cardId,
  );
  if (!card) throw new Error(`${cardId} isn't due`);
  made += 1;
  return { id: `r${made}`, card, rating, answeredAt: at, durationMs: 1000 };
}

describe("a day of recall from the saved week", () => {
  it("serves what's due, oldest first, with today's new cards last", () => {
    const saved = week([
      ahead("later-today", new Date(NOW.getTime() + 60 * MINUTE)),
      ahead("due", new Date(NOW.getTime() - MINUTE)),
      ahead("overdue", startOf(-3)),
      ahead("tomorrow", morning(1)),
      fresh("new"),
    ]);
    const day = offlineDay(saved, [], NOW);
    expect(ids(day)).toEqual(["overdue", "due", "new"]);
    expect(day).toMatchObject({
      date: "2026-12-24",
      tomorrow: 1,
      later: true,
      newWait: false,
      through: "2026-12-30",
    });
    expect(day?.items).toEqual([
      {
        kind: "recall",
        trackId: "dsa",
        chapterId: "arrays",
        due: 2,
        offered: 1,
      },
    ]);
  });

  it("promises the same dates on the buttons as the server would", () => {
    const saved = week([ahead("a", startOf(0))]);
    const card = { ...learned("a"), dueAt: startOf(0) };
    const next = nextDueDates(card, NOW, 0.9);
    expect(offlineDay(saved, [], NOW)?.session.cards[0]?.next).toEqual({
      again: next.again.toISOString(),
      hard: next.hard.toISOString(),
      good: next.good.toISOString(),
      easy: next.easy.toISOString(),
    });
  });

  it("moves to the next day at 4 a.m., with reviews only", () => {
    const saved = week([
      ahead("thursday", startOf(0)),
      ahead("friday", morning(1)),
      fresh("new"),
    ]);
    const before = new Date(startOf(1).getTime() - 1);
    expect(offlineDay(saved, [], before)?.date).toBe("2026-12-24");
    expect(offlineDay(saved, [], startOf(1))?.date).toBe("2026-12-25");
    const friday = offlineDay(saved, [], morning(1));
    expect(ids(friday)).toEqual(["thursday", "friday"]);
    expect(friday?.newWait).toBe(true);
    // None are waiting once the last new card is answered
    const held = [answer(saved, [], "new", "easy", NOW)];
    expect(offlineDay(saved, held, morning(1))?.newWait).toBe(false);
  });

  it("closes once the 7th day ends, and stays shut when the clock is set back", () => {
    const saved = week([ahead("a", startOf(0))]);
    const last = new Date(startOf(7).getTime() - 1);
    expect(weekState(saved, last)).toBe("open");
    expect(offlineDay(saved, [], last)).toMatchObject({
      date: "2026-12-30",
      tomorrow: null,
      later: false,
    });
    expect(weekState(saved, startOf(7))).toBe("over");
    expect(offlineDay(saved, [], startOf(7))).toBeNull();
    expect(weekState(saved, startOf(-1))).toBe("early");
    expect(offlineDay(saved, [], startOf(-1))).toBeNull();
  });

  it("leaves out a card from the day a fact it leans on needs a recheck", () => {
    const saved = week([
      ahead("paused", startOf(0), { pausesAt: startOf(1).toISOString() }),
      ahead("other", startOf(0)),
    ]);
    expect(ids(offlineDay(saved, [], NOW))).toEqual(["paused", "other"]);
    expect(ids(offlineDay(saved, [], morning(1)))).toEqual(["other"]);
  });

  it("keeps a sitting to the API's length", () => {
    const cards = Array.from({ length: SITTING_LIMIT + 5 }, (_, i) =>
      ahead(`c${i}`, startOf(0)),
    );
    expect(ids(offlineDay(week(cards), [], NOW))).toHaveLength(SITTING_LIMIT);
  });

  it("lists owed work after recall, and none of the daily extras", () => {
    const mistakes: TodayItem = {
      kind: "mistakes",
      titles: ["Group anagrams"],
      missedOn: "2026-12-23",
      severalDays: false,
      dueOn: "2026-12-24",
    };
    const saved = week([ahead("a", startOf(0))], {
      items: [mistakes, { kind: "mixed", patterns: 4 }],
    });
    expect(offlineDay(saved, [], NOW)?.items.map(({ kind }) => kind)).toEqual([
      "recall",
      "mistakes",
    ]);
  });

  it("gives each job's company cards a row and their own words", () => {
    const company = {
      company: "Example Co",
      question: "What do they sell?",
      answer: "Maps",
      url: null,
      foundOn: null,
    };
    const saved = week([
      ahead("fact", startOf(0), {
        trackId: "job-company",
        chapterId: "job-1",
        company,
      }),
    ]);
    const day = offlineDay(saved, [], NOW);
    expect(day?.items).toEqual([
      {
        kind: "company",
        jobId: "job-1",
        company: "Example Co",
        due: 1,
        offered: 0,
      },
    ]);
    expect(day?.session.cards[0]?.company).toEqual(company);
  });
});

describe("answers held on the phone", () => {
  it("runs a whole sitting with no server, and brings a miss back in 10 minutes", () => {
    const saved = week([
      ahead("a", startOf(0)),
      ahead("b", startOf(0)),
      fresh("c"),
    ]);
    const held: ReviewToSave[] = [];
    for (const [cardId, rating] of [
      ["a", "again"],
      ["b", "good"],
      ["c", "easy"],
    ] as const) {
      held.push(answer(saved, held, cardId, rating, NOW));
    }
    const done = offlineDay(saved, held, NOW);
    expect(ids(done)).toEqual([]);
    expect(done?.items).toEqual([]);

    const soon = offlineDay(saved, held, new Date(NOW.getTime() + 10 * MINUTE));
    expect(ids(soon)).toEqual(["a"]);
    // Asked in other words, the same as after a miss online
    expect(soon?.session.cards[0]?.retry).toBe(true);
  });

  it("schedules from each answer in the order it was given, whatever order it's held in", () => {
    const saved = week([ahead("a", startOf(0))]);
    const first = answer(saved, [], "a", "again", NOW);
    const later = new Date(NOW.getTime() + 10 * MINUTE);
    const second = answer(saved, [first], "a", "good", later);
    const missed = reviewRecallCard(
      { ...learned("a"), dueAt: startOf(0) },
      "again",
      NOW,
      0.9,
    ).card;
    const back = reviewRecallCard(missed, "good", later, 0.9).card.dueAt;
    for (const held of [
      [first, second],
      [second, first],
    ]) {
      const just = new Date(back.getTime() - 1);
      expect(ids(offlineDay(saved, held, just))).toEqual([]);
      expect(ids(offlineDay(saved, held, back))).toEqual(["a"]);
    }
  });

  it("counts an answer once when the server had it and its reply was lost", () => {
    const saved = week([ahead("a", startOf(0))]);
    const review = answer(saved, [], "a", "good", NOW);
    const counted = reviewRecallCard(
      { ...learned("a"), dueAt: startOf(0) },
      "good",
      NOW,
      0.9,
    ).card;
    const synced = week([
      ahead("a", startOf(0), { schedule: scheduleOf(counted) }),
    ]);
    const at = counted.dueAt.getTime();
    // Only looks inside the saved days when the card comes back that soon
    const look = new Date(Math.min(at, startOf(7).getTime() - 1));
    expect(offlineDay(synced, [review], look)?.session).toEqual(
      offlineDay(synced, [], look)?.session,
    );
  });

  it("doesn't ask again for a card the server took an answer to since the sync", () => {
    const saved = week([ahead("a", startOf(0)), ahead("b", startOf(0))], {
      reviewsLeft: 5,
    });
    const review = answer(saved, [], "a", "good", NOW);
    const taken = { ...saved, since: [keep(review)] };
    const day = offlineDay(taken, [], NOW);
    expect(ids(day)).toEqual(["b"]);
    // In both files for a moment, and still counted once
    expect(offlineDay(taken, [review], NOW)).toEqual(day);
    expect(offlineDay(saved, [review], NOW)).toEqual(day);
  });

  it("stops at the day's reviews cap, and starts again the next day", () => {
    const saved = week(
      ["a", "b", "c"].map((id) => ahead(id, startOf(0))),
      { reviewsLeft: 2 },
    );
    expect(ids(offlineDay(saved, [], NOW))).toEqual(["a", "b"]);
    const held = [answer(saved, [], "a", "easy", NOW)];
    expect(ids(offlineDay(saved, held, NOW))).toEqual(["b"]);
    held.push(answer(saved, held, "b", "easy", NOW));
    expect(ids(offlineDay(saved, held, NOW))).toEqual([]);
    expect(ids(offlineDay(saved, held, morning(1)))).toContain("c");
  });

  it("counts cards learned offline in their chapter, and unlearned ones out", () => {
    const saved = week([
      ahead("a", startOf(0)),
      fresh("b", { chapterId: "graphs" }),
    ]);
    const held = [answer(saved, [], "a", "again", NOW)];
    held.push(answer(saved, held, "b", "easy", NOW));
    const day = offlineDay(saved, held, NOW);
    expect(day?.chapters.map(({ learned }) => learned)).toEqual([10, 12]);
  });

  it("ignores one for a card the week doesn't have", () => {
    const saved = week([ahead("a", startOf(0))]);
    const gone = answer(saved, [], "a", "good", NOW);
    const other = { ...gone, card: { ...gone.card, cardId: "gone" } };
    expect(ids(offlineDay(saved, [other], NOW))).toEqual(["a"]);
  });

  it("says when a card comes back from when it was answered", () => {
    const saved = week([ahead("a", startOf(0))]);
    const review = answer(saved, [], "a", "again", NOW);
    const late = new Date(NOW.getTime() + 3 * MINUTE);
    expect(heldDueAt({ ...review, answeredAt: late }, NOW)).toEqual(
      new Date(Date.parse(review.card.next.again) + 3 * MINUTE),
    );
  });
});

describe("opening the phone's copy", () => {
  const content = {
    hash: "0".repeat(64),
    tracks: [
      {
        id: "dsa",
        title: "DSA",
        chapters: [{ id: "arrays", title: "Arrays", cards: [{ id: "a" }] }],
      },
    ],
  } as never;
  const open = (
    saved: SavedWeek | null,
    now = NOW,
    over: { content?: null; held?: ReviewToSave[] } = {},
  ) =>
    openOffline(
      {
        week: async () => saved,
        content: async () => (over.content === null ? null : content),
        held: async () => over.held ?? [],
      },
      now,
    );

  it("gives a sitting the card's words and how many answers wait", async () => {
    const saved = week([ahead("a", startOf(0))]);
    const offline = await open(saved);
    if (offline.state !== "ready") throw new Error(offline.state);
    expect(offline.waiting).toBe(0);
    const [item] = sittingCards(offline.content, offline.day.session);
    expect(item?.chapterTitle).toBe("Arrays");
    const held = [answer(saved, [], "a", "good", NOW)];
    expect(await open(saved, NOW, { held })).toMatchObject({ waiting: 1 });
  });

  it("says when the account had only the sample at its last sync", async () => {
    const saved = week([ahead("a", startOf(0))]);
    expect(await open(saved)).toMatchObject({ sampleOnly: false });
    expect(await open({ ...saved, sampleOnly: true })).toMatchObject({
      sampleOnly: true,
    });
  });

  it("asks for sign-in once the 7 days are over, even with no lessons left", async () => {
    const saved = week([ahead("a", startOf(0))]);
    expect(await open(saved, startOf(7))).toEqual({ state: "over" });
    expect(await open(saved, startOf(7), { content: null })).toEqual({
      state: "over",
    });
  });

  it("has nothing to show without a week, the lessons, or a right clock", async () => {
    const saved = week([ahead("a", startOf(0))]);
    const none = { state: "none" };
    expect(await open(null)).toEqual(none);
    expect(await open(saved, NOW, { content: null })).toEqual(none);
    expect(await open(saved, startOf(-2))).toEqual(none);
  });
});

describe("the saved week's file", () => {
  const memory = (text: string | null = null) => {
    const store = {
      text,
      fail: false,
      async read() {
        return store.text;
      },
      async write(next: string) {
        if (store.fail) throw new Error("can't write");
        store.text = next;
      },
      async remove() {
        store.text = null;
      },
    };
    return store;
  };
  const saved = week([ahead("a", startOf(0))]);

  it("gives back what a sync saved, to the same account only", async () => {
    const weeks = createSavedWeek(memory());
    expect(await weeks.read(ME)).toBeNull();
    await weeks.save(ME, saved, weeks.began());
    expect(await weeks.read(ME)).toEqual(saved);
    expect(await weeks.read(OTHER)).toBeNull();
  });

  it("keeps answers the server took until a sync that began after them", async () => {
    const weeks = createSavedWeek(memory());
    await weeks.save(ME, saved, weeks.began());
    const first = answer(saved, [], "a", "good", NOW);
    await weeks.answered(ME, first);
    await weeks.answered(ME, first);
    await weeks.answered(OTHER, { ...first, id: "theirs" });
    const since = async () =>
      (await weeks.read(ME))?.since.map(({ id }) => id) ?? null;
    expect(await since()).toEqual([first.id]);

    const began = weeks.began();
    await weeks.answered(ME, { ...first, id: "during" });
    await weeks.save(ME, saved, began);
    expect(await since()).toEqual(["during"]);
    await weeks.undone(ME, "during");
    expect(await since()).toEqual([]);
  });

  it("keeps no answer once the week is gone", async () => {
    const store = memory();
    const weeks = createSavedWeek(store);
    await weeks.save(ME, saved, weeks.began());
    await weeks.clear();
    await weeks.answered(ME, answer(saved, [], "a", "good", NOW));
    expect(store.text).toBeNull();
  });

  it("keeps the last good week when a save fails", async () => {
    const store = memory();
    const weeks = createSavedWeek(store);
    await weeks.save(ME, saved, weeks.began());
    store.fail = true;
    await weeks.save(ME, week([]), weeks.began());
    expect(await weeks.read(ME)).toEqual(saved);
  });

  it("is gone after a sign-out, even when a sync ends after it", async () => {
    const store = memory();
    const weeks = createSavedWeek(store);
    const began = weeks.began();
    await weeks.save(ME, saved, began);
    const late = weeks.save(ME, saved, began);
    await weeks.clear();
    await late;
    await weeks.save(ME, saved, began);
    expect(store.text).toBeNull();
  });

  it("goes when it leans on a track the account no longer gets", async () => {
    const store = memory();
    const weeks = createSavedWeek(store);
    await weeks.save(ME, saved, weeks.began());
    await weeks.keepTo(["sample", "dsa"]);
    expect(await weeks.read(ME)).toEqual(saved);
    const began = weeks.began();
    await weeks.keepTo(["sample"]);
    expect(store.text).toBeNull();
    // The sync that found out still saves the week it brought
    const sample = week([
      ahead("s", startOf(0), { trackId: "sample", chapterId: "cents" }),
    ]);
    sample.due.chapters = [];
    await weeks.save(ME, { ...sample, sampleOnly: true }, began);
    await weeks.keepTo(["sample"]);
    expect(await weeks.read(ME)).toMatchObject({ sampleOnly: true });
  });

  it("stays when only a job's cards are outside the lessons", async () => {
    const company = {
      company: "Acme",
      question: "Q",
      answer: "A",
      url: "https://example.com/about",
      foundOn: "2026-12-20",
    };
    const weeks = createSavedWeek(memory());
    const both = week([
      ahead("a", startOf(0)),
      ahead("c", startOf(0), { trackId: "company", chapterId: "j", company }),
    ]);
    await weeks.save(ME, both, weeks.began());
    await weeks.keepTo(["dsa"]);
    expect(await weeks.read(ME)).toEqual(both);
  });

  it("isn't used when it's damaged, from another layout, or from another scheduler", () => {
    const text = JSON.stringify(saved);
    expect(parseWeek(text)).toEqual(saved);
    for (const bad of [
      "",
      "null",
      "[]",
      text.slice(0, -20),
      JSON.stringify({ ...saved, version: 2 }),
      JSON.stringify({ ...saved, today: undefined }),
      JSON.stringify({ ...saved, since: undefined }),
      JSON.stringify({ ...saved, ahead: { ...saved.ahead, days: [] } }),
      JSON.stringify({
        ...saved,
        ahead: { ...saved.ahead, schedulerVersion: "fsrs6-v1" },
      }),
    ]) {
      expect(parseWeek(bad), bad.slice(0, 40)).toBeNull();
    }
  });
});
