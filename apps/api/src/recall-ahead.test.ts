import { randomUUID } from "node:crypto";
import {
  COMPANY_TRACK,
  RecallAheadResponse,
  type RecallRating,
} from "@meritory/contracts";
import {
  type LearnerSettings,
  type RecallCard,
  reviewRecallCard,
  SCHEDULER_VERSION,
  SUGGESTED_SETTINGS,
} from "@meritory/learning";
import {
  createDatabase,
  createRecallStore,
  type LiveCompanyCard,
  type RecallStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import Value from "typebox/value";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedChapter, ServedContent } from "./content.ts";
import { RECALL_LIMITS } from "./recall.ts";
import { AHEAD_LIMIT, recallAhead } from "./recall-ahead.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (iso: string) => new Date(iso);
// Thursday at 9 a.m. in Toronto, three days before its clocks go back
const NOW = at("2026-10-29T13:00:00Z");

const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("A refused request reached the store");
    },
  },
);

const chapter = (
  chapterId: string,
  cards: ServedChapter["cards"],
): ServedChapter => ({ trackId: "dsa", chapterId, cards });

const named = (ids: string[]) =>
  ids.map((id) => ({ id, version: 2, title: id }));

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open(options: {
  recall: RecallStore;
  userIds: string[];
  now?: () => Date;
}) {
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    currentSession: async (headers): Promise<CurrentSession | null> => {
      const id = options.userIds.find(
        (user) => headers.get("cookie") === `s=${user}`,
      );
      return id
        ? {
            user: { id, name: "Anna", email: "anna@example.com" },
            sessionId: randomUUID(),
            fresh: true,
          }
        : null;
    },
    content: { chapters: [chapter("arrays", named(["a"]))] } as ServedContent,
    recall: options.recall,
    practice: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    now: options.now ?? (() => NOW),
  });
  return app;
}

describe("the week ahead, before the database", () => {
  it("answers 401 without a session", async () => {
    const api = await open({ recall: UNREACHABLE as never, userIds: [] });
    const res = await api.inject({ url: "/v1/recall/ahead" });
    expect(res.statusCode).toBe(401);
  });

  it("refuses a query it doesn't know", async () => {
    const api = await open({ recall: UNREACHABLE as never, userIds: ["me"] });
    for (const query of ["userId=someone", "days=400", "company=maybe"]) {
      const res = await api.inject({
        url: `/v1/recall/ahead?${query}`,
        headers: { cookie: "s=me" },
      });
      expect(res.statusCode, query).toBe(400);
    }
  });
});

describe.skipIf(!url)("the week ahead against Postgres", () => {
  const database = createDatabase(url ?? "");
  const store = createRecallStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  async function learner(
    settings: Partial<LearnerSettings> = {},
    interviewDate: string | null = null,
  ) {
    const id = await users.create();
    await store.saveSettings(
      id,
      {
        timeZone: "America/Toronto",
        interviewDate,
        learner: { ...SUGGESTED_SETTINGS, ...settings },
      },
      at("2026-09-01T00:00:00Z"),
    );
    return id;
  }

  const rate = async (
    userId: string,
    chapterId: string,
    cardId: string,
    rating: RecallRating,
    when: Date,
    arrives = when,
    target = 0.9,
  ) => {
    const result = await store.review(
      userId,
      {
        id: randomUUID(),
        trackId: "dsa",
        chapterId,
        cardId,
        cardVersion: 2,
        rating,
        answeredAt: when,
        durationMs: 4000,
      },
      arrives,
      target,
    );
    if (result.kind !== "saved") throw new Error(result.kind);
    return result.review.dueAt;
  };

  /** Missed, then right at both learning steps, so it's next due a day later */
  const learn = async (userId: string, cardId: string, when: Date) => {
    await rate(userId, "arrays", cardId, "again", when);
    let due = when;
    for (const minutes of [2, 13]) {
      const then = new Date(when.getTime() + minutes * MINUTE);
      due = await rate(userId, "arrays", cardId, "good", then);
    }
    return due;
  };

  const ahead = (userId: string, chapters: ServedChapter[], now = NOW) =>
    recallAhead({ store, chapters }, userId, now);

  it("covers 7 recall days in the learner's own zone, across a clock change", async () => {
    const me = await learner({ dayStartsAt: 5 });
    const { days } = await ahead(me, [], NOW);
    expect(days.map((day) => day.date)).toEqual([
      "2026-10-29",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);
    // 5 a.m. is 09:00 UTC before the clocks go back, and 10:00 after
    expect(days[0]?.startsAt).toBe("2026-10-29T09:00:00.000Z");
    expect(days[3]?.startsAt).toBe("2026-11-01T10:00:00.000Z");
    expect(days[6]?.endsAt).toBe("2026-11-05T10:00:00.000Z");
    for (const [i, day] of days.slice(1).entries()) {
      expect(day.startsAt).toBe(days[i]?.endsAt);
    }
  });

  it("has cards due in the week with their schedules, and today's new cards only", async () => {
    const me = await learner({ newCardsPerDay: 2 });
    const cards = named(["overdue", "soon", "later", "n1", "n2", "n3"]);
    const arrays = chapter("arrays", cards);
    await store.start(me, arrays, at("2026-10-20T13:00:00Z"));
    await rate(me, "arrays", "overdue", "again", at("2026-10-20T13:01:00Z"));
    const soon = await learn(me, "soon", at("2026-10-28T18:00:00Z"));
    const later = await rate(
      me,
      "arrays",
      "later",
      "easy",
      at("2026-10-28T13:00:00Z"),
    );
    const week = await ahead(me, [arrays]);
    const end = new Date(week.days.at(-1)?.endsAt ?? "");
    expect(soon.getTime()).toBeLessThan(end.getTime());
    expect(later.getTime()).toBeGreaterThan(end.getTime());

    // Soonest first, then as many new cards as today still allows
    expect(week.cards.map((card) => card.cardId)).toEqual([
      "overdue",
      "soon",
      "n1",
      "n2",
    ]);
    expect(week.cards[0]).toMatchObject({
      retry: true,
      version: 2,
      pausesAt: null,
    });
    expect(week.cards[1]?.schedule.dueAt).toBe(soon.toISOString());
    expect(week.schedulerVersion).toBe(SCHEDULER_VERSION);
    expect(week.madeAt).toBe(NOW.toISOString());

    // One new card done today leaves room for one more
    await rate(me, "arrays", "n1", "easy", NOW);
    const after = await ahead(me, [arrays], new Date(NOW.getTime() + MINUTE));
    expect(
      after.cards.filter((c) => c.schedule.scheduleStatus === "new"),
    ).toHaveLength(1);
  });

  it("lets a phone work out the same schedule the server saves later", async () => {
    const me = await learner();
    const arrays = chapter("arrays", named(["a", "b"]));
    await store.start(me, arrays, at("2026-10-20T13:00:00Z"));
    await learn(me, "a", at("2026-10-27T13:00:00Z"));
    const week = await ahead(me, [arrays]);
    for (const [cardId, rating] of [
      ["a", "again"],
      ["b", "good"],
    ] as const) {
      const sent = week.cards.find((card) => card.cardId === cardId);
      if (!sent) throw new Error(`${cardId} wasn't sent`);
      // As it comes out of the response, with its times as text
      const { dueAt, lastReviewAt, ...rest } = JSON.parse(
        JSON.stringify(sent.schedule),
      );
      const card = {
        ...rest,
        cardId: `${sent.trackId}/${sent.chapterId}/${sent.cardId}`,
        dueAt: new Date(dueAt),
        lastReviewAt: lastReviewAt && new Date(lastReviewAt),
      } as RecallCard;
      // Answered offline two days on, and sent the day after that
      const answered = new Date(NOW.getTime() + 2 * DAY);
      const target = week.days[2]?.target;
      const onPhone = reviewRecallCard(card, rating, answered, target);
      const saved = await rate(
        me,
        "arrays",
        cardId,
        rating,
        answered,
        new Date(answered.getTime() + DAY),
        target,
      );
      expect(onPhone.card.dueAt.toISOString(), cardId).toBe(
        saved.toISOString(),
      );
    }
  });

  it("raises the target from the day the interview weeks begin", async () => {
    // One week before is 1 November, the fourth day
    const me = await learner({ interviewWeeks: 1 }, "2026-11-08");
    const { days } = await ahead(me, []);
    expect(days.map((day) => day.target)).toEqual([
      0.9, 0.9, 0.9, 0.95, 0.95, 0.95, 0.95,
    ]);
  });

  it("counts today's reviews against its cap, and gives later days the whole cap", async () => {
    const me = await learner({ reviewsPerDay: 100 });
    const arrays = chapter("arrays", named(["a", "b"]));
    await store.start(me, arrays, at("2026-10-20T13:00:00Z"));
    await rate(me, "arrays", "a", "good", at("2026-10-20T13:00:00Z"));
    await rate(me, "arrays", "a", "good", new Date(NOW.getTime() - HOUR));
    const { days } = await ahead(me, [arrays]);
    expect(days.map((day) => day.reviewsLeft)).toEqual([
      99, 100, 100, 100, 100, 100, 100,
    ]);
    const free = await learner();
    expect((await ahead(free, [])).days[1]?.reviewsLeft).toBeNull();
  });

  it("says when a card pauses, and leaves out one that comes due after that", async () => {
    const me = await learner({ newCardsPerDay: 0 });
    const leaning = (id: string, ...checkedOn: string[]) => ({
      id,
      version: 2,
      title: id,
      facts: {
        facts: checkedOn.map((_, i) => `f${i}`),
        known: checkedOn.map((date, i) => ({ id: `f${i}`, checkedOn: date })),
      },
    });
    const arrays = chapter("arrays", [
      // Checked 6 months before 31 October, the third day
      leaning("pauses-later", "2026-09-01", "2026-04-30"),
      leaning("due-after-pause", "2026-04-30"),
      leaning("already-paused", "2026-04-01"),
      leaning("fresh", "2026-10-01"),
      ...named(["plain"]),
    ]);
    const started = at("2026-10-20T13:00:00Z");
    await store.start(me, arrays, started);
    for (const id of ["pauses-later", "already-paused", "fresh", "plain"]) {
      await rate(me, "arrays", id, "again", started);
    }
    const due = await learn(me, "due-after-pause", at("2026-10-29T12:00:00Z"));
    expect(due.getTime()).toBeGreaterThan(at("2026-10-30T00:00:00Z").getTime());
    const { cards } = await ahead(me, [arrays]);
    expect(
      Object.fromEntries(cards.map((card) => [card.cardId, card.pausesAt])),
    ).toEqual({
      "pauses-later": "2026-10-30T00:00:00.000Z",
      fresh: "2027-04-01T00:00:00.000Z",
      plain: null,
    });
  });

  it("sends company cards with their words only when asked", async () => {
    const me = await learner();
    const jobId = randomUUID();
    await store.start(
      me,
      {
        trackId: COMPANY_TRACK,
        chapterId: jobId,
        cards: [{ id: "fact", version: 1 }],
      },
      NOW,
    );
    const live = {
      jobId,
      company: "Larkspur Payments",
      question: "What do they sell?",
      answer: "Card readers.",
      url: null,
      foundOn: null,
      version: 1,
    } as LiveCompanyCard;
    const company = {
      liveCards: async () =>
        new Map([[`${COMPANY_TRACK}/${jobId}/fact`, live]]),
    };
    expect((await ahead(me, [])).cards).toEqual([]);
    const week = await recallAhead({ store, chapters: [], company }, me, NOW);
    expect(week.cards).toMatchObject([
      { cardId: "fact", company: { answer: "Card readers.", url: null } },
    ]);
    expect(week.cards[0]?.company).not.toHaveProperty("jobId");
  });

  it("answers each learner with their own cards, and shares the reads limit", async () => {
    const [me, other] = [await learner(), await learner()];
    await store.start(me, chapter("arrays", named(["a"])), NOW);
    const api = await open({ recall: store, userIds: [me, other] });
    const get = (user: string) =>
      api.inject({ url: "/v1/recall/ahead", headers: { cookie: `s=${user}` } });
    const mine = await get(me);
    expect(mine.statusCode, mine.body).toBe(200);
    expect(Value.Check(RecallAheadResponse, mine.json())).toBe(true);
    expect(mine.json().cards).toHaveLength(1);
    expect((await get(other)).json().cards).toEqual([]);
    for (let i = 1; i < RECALL_LIMITS.reads; i++) await get(me);
    expect((await get(me)).statusCode).toBe(429);
    expect((await get(other)).statusCode).toBe(200);
  });

  it("holds a set number of cards at most, the soonest due", async () => {
    const me = await learner();
    const many = named(
      Array.from({ length: AHEAD_LIMIT + 5 }, (_, i) => `c${i}`),
    );
    const real = createRecallStore(database.db);
    const rows = many.map((card, i) => ({
      trackId: "dsa",
      chapterId: "arrays",
      cardId: card.id,
      position: i,
      cardVersion: 2,
      addedAt: at("2026-10-01T00:00:00Z"),
      lastMissed: false,
      card: {
        scheduleStatus: "review",
        // The last ones are the soonest
        dueAt: new Date(NOW.getTime() - i * MINUTE),
        lastReviewAt: at("2026-10-01T00:00:00Z"),
      } as RecallCard,
    }));
    const week = await recallAhead(
      {
        store: { ...real, cards: async () => rows },
        chapters: [chapter("arrays", many)],
      },
      me,
      NOW,
    );
    expect(week.cards).toHaveLength(AHEAD_LIMIT);
    expect(week.cards[0]?.cardId).toBe(`c${AHEAD_LIMIT + 4}`);
  });
});
