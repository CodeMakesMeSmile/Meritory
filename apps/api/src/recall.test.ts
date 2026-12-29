import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
  RECALL_ERRORS,
} from "@meritory/contracts";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import { SQL_ATTACKS } from "@meritory/security-testing";
import {
  createDatabase,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
  type PracticeStore,
  type RankStore,
  type RecallStore,
  type RecordStore,
  type StampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedChapter, ServedContent } from "./content.ts";
import { RECALL_LIMITS } from "./recall.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 9 a.m. in Toronto
const NINE_AM = new Date("2026-11-19T14:00:00Z");

const START = "/v1/recall/tracks/sample/chapters/splitting-amounts/start";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a refused request ever reaches the database
const UNREACHABLE = new Proxy({} as RecallStore, {
  get: () => () => {
    throw new Error("A refused request reached the store");
  },
});

const SIGNED_IN: CurrentSession = {
  user: { id: randomUUID(), name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
};

async function start(options: {
  recall: RecallStore;
  practice?: PracticeStore;
  ranks?: RankStore;
  record?: RecordStore;
  stamps?: StampStore;
  sessions?: Record<string, CurrentSession>;
  content?: ServedContent;
  now?: () => Date;
}) {
  const sessions = options.sessions ?? { "session=good": SIGNED_IN };
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      sessions[headers.get("cookie") ?? ""] ?? null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: options.content ?? (await builtContent()),
    recall: options.recall,
    practice: options.practice ?? (UNREACHABLE as never),
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: options.record ?? (UNREACHABLE as never),
    ranks: options.ranks ?? (UNREACHABLE as never),
    stamps: options.stamps ?? (UNREACHABLE as never),
    now: options.now,
  });
  return app;
}

const review = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  trackId: "sample",
  chapterId: "splitting-amounts",
  cardId: "split-steps",
  cardVersion: 1,
  rating: "good",
  answeredAt: NINE_AM.toISOString(),
  durationMs: 5000,
  ...over,
});

describe("recall routes refuse bad requests before the database", () => {
  const routes = [
    { method: "POST" as const, url: START },
    { method: "GET" as const, url: "/v1/recall/due" },
    { method: "GET" as const, url: "/v1/recall/session" },
    { method: "POST" as const, url: "/v1/recall/reviews", payload: review() },
    {
      method: "POST" as const,
      url: `/v1/recall/reviews/${randomUUID()}/undo`,
    },
    {
      method: "PUT" as const,
      url: "/v1/me/time-zone",
      payload: { timeZone: "UTC" },
    },
    { method: "GET" as const, url: "/v1/me/interview-date" },
    { method: "GET" as const, url: "/v1/me/settings" },
    { method: "GET" as const, url: "/v1/time-zones" },
    {
      method: "PUT" as const,
      url: "/v1/me/settings",
      payload: { newCardsPerDay: 20 },
    },
    { method: "POST" as const, url: "/v1/me/settings/reset" },
  ];

  it("answers 401 without a session", async () => {
    const api = await start({ recall: UNREACHABLE });
    for (const route of routes) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });

  it("refuses changes from another site", async () => {
    const api = await start({ recall: UNREACHABLE });
    for (const route of routes.filter((r) => r.method !== "GET")) {
      const res = await api.inject({
        ...route,
        headers: { cookie: "session=good", origin: "https://evil.example" },
      });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(403);
    }
  });

  it("refuses attack strings in every id", async () => {
    const api = await start({ recall: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const attack of SQL_ATTACKS) {
      const part = encodeURIComponent(attack);
      for (const url of [
        `/v1/recall/tracks/${part}/chapters/splitting-amounts/start`,
        `/v1/recall/tracks/sample/chapters/${part}/start`,
        `/v1/recall/reviews/${part}/undo`,
      ]) {
        const res = await api.inject({ method: "POST", url, headers });
        expect(res.statusCode, url).toBe(400);
      }
      for (const field of ["id", "trackId", "chapterId", "cardId"]) {
        const res = await api.inject({
          method: "POST",
          url: "/v1/recall/reviews",
          headers,
          payload: review({ [field]: attack }),
        });
        expect(res.statusCode, `${field} ${attack}`).toBe(400);
      }
      const res = await api.inject({
        method: "PUT",
        url: "/v1/me/time-zone",
        headers,
        payload: { timeZone: attack },
      });
      expect(res.statusCode, attack).toBe(400);
      for (const payload of [
        { trackNewLimits: { [attack]: 1 } },
        { timeZone: attack },
        { interviewDate: attack },
        { codeLanguage: attack },
      ]) {
        const res = await api.inject({
          method: "PUT",
          url: "/v1/me/settings",
          headers,
          payload,
        });
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
    }
  });

  it("refuses settings of the wrong type or with extra fields", async () => {
    const api = await start({ recall: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const payload of [
      { newCardsPerDay: "20" },
      { newCardsPerDay: 2.5 },
      { recallTarget: -1 },
      { reviewsPerDay: 100000 },
      { followDeviceTimeZone: "yes" },
      { rehearsalMinutes: { designReview: 45 } },
      { userId: randomUUID() },
      {
        trackNewLimits: Object.fromEntries(
          Array.from({ length: 21 }, (_, i) => [`t${i}`, 1]),
        ),
      },
    ]) {
      const res = await api.inject({
        method: "PUT",
        url: "/v1/me/settings",
        headers,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it("refuses extra fields, bad ratings, and bad times", async () => {
    const api = await start({ recall: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const payload of [
      review({ userId: randomUUID() }),
      review({ rating: "forgot" }),
      review({ answeredAt: "yesterday" }),
      review({ cardVersion: 0 }),
      review({ durationMs: -1 }),
    ]) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it("refuses a time that fits the format but isn't a real moment", async () => {
    const api = await start({ recall: UNREACHABLE });
    for (const answeredAt of [
      "2026-12-31T23:59:60Z",
      "2026-11-19T14:00:00Z[UTC]",
    ]) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers: { cookie: "session=good", origin: ORIGIN },
        payload: review({ answeredAt }),
      });
      expect(res.statusCode, answeredAt).toBe(400);
      expect(res.json().code).toBe("validation_failed");
    }
  });

  it("refuses a body far bigger than a review", async () => {
    const api = await start({ recall: UNREACHABLE });
    const res = await api.inject({
      method: "POST",
      url: "/v1/recall/reviews",
      headers: { cookie: "session=good", origin: ORIGIN },
      payload: review({ padding: "x".repeat(4096) }),
    });
    expect(res.statusCode).toBe(413);
  });

  it("answers 404 for a chapter or card that isn't in the bundle", async () => {
    const api = await start({ recall: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    const chapter = await api.inject({
      method: "POST",
      url: "/v1/recall/tracks/sample/chapters/no-such-chapter/start",
      headers,
    });
    expect(chapter.statusCode).toBe(404);
    for (const payload of [
      review({ cardId: "no-such-card" }),
      review({ cardVersion: 99 }),
    ]) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers,
        payload,
      });
      expect(res.statusCode).toBe(404);
      // Not the code an address that doesn't exist answers with
      expect(res.json().code).toBe(RECALL_ERRORS.cardGone);
    }
  });
});

describe.skipIf(!url)("recall routes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const store = createRecallStore(database.db);
  // Saving evidence raises ranks and awards stamps, which read practice and marks too
  const ranked = {
    practice: createPracticeStore(database.db, {
      maxRuns: MAX_RUNS,
      deadlineGraceMs: DEADLINE_GRACE_MS,
      listed: LISTED_SESSIONS,
    }),
    ranks: createRankStore(database.db),
    record: createRecordStore(database.db),
    stamps: createStampStore(database.db),
  };
  const accounts = testUsers(database.db);
  let content: ServedContent;
  let clock = NINE_AM;
  const now = () => clock;

  beforeAll(async () => {
    content = await builtContent();
  });

  afterAll(async () => {
    await accounts.removeAll();
    await database.close();
  });

  async function person() {
    const id = await accounts.create();
    const cookie = `session=${id}`;
    const session: CurrentSession = {
      user: { id, name: "Anna", email: "anna@example.com" },
      sessionId: randomUUID(),
      fresh: true,
    };
    return { id, cookie, session, headers: { cookie, origin: ORIGIN } };
  }

  async function signedIn(people: Awaited<ReturnType<typeof person>>[]) {
    clock = NINE_AM;
    return start({
      recall: store,
      ...ranked,
      sessions: Object.fromEntries(people.map((p) => [p.cookie, p.session])),
      content,
      now,
    });
  }

  const chapterCards = () =>
    content.chapters.find((c) => c.chapterId === "splitting-amounts")?.cards ??
    [];

  const ADDED = { id: "split-added", version: 1, title: "Added card" };

  // The sample cards under a chapter name of their own, so a gain reaches no other test
  function ownChapter() {
    const chapter: ServedChapter = {
      trackId: "sample",
      chapterId: `copy-${randomUUID()}`,
      cards: chapterCards(),
    };
    const [first, ...rest] = chapter.cards;
    const grown: ServedChapter = {
      ...chapter,
      cards: [...(first ? [first] : []), ADDED, ...rest],
    };
    const startUrl = `/v1/recall/tracks/sample/chapters/${chapter.chapterId}/start`;
    return { chapter, grown, startUrl };
  }

  const withChapters = (...chapters: ServedChapter[]): ServedContent => ({
    ...content,
    chapters: [...chapters, ...content.chapters],
  });

  async function reopen(
    me: Awaited<ReturnType<typeof person>>,
    served: ServedContent,
  ) {
    await app?.close();
    return start({
      recall: store,
      ...ranked,
      sessions: { [me.cookie]: me.session },
      content: served,
      now,
    });
  }

  it("leaves a card out while a fact it leans on is due, and brings it back", async () => {
    const me = await person();
    const { chapter, startUrl } = ownChapter();
    const [first, ...rest] = chapter.cards;
    if (!first) throw new Error("no cards");
    // The test's clock is 19 November 2026, so a fact checked on 19 May is due that day
    const leaning = (checkedOn: string | null): ServedChapter => ({
      ...chapter,
      cards: [
        {
          ...first,
          facts: {
            facts: ["page-limit"],
            known: checkedOn ? [{ id: "page-limit", checkedOn }] : [],
          },
        },
        ...rest,
      ],
    });
    const cardIds = async (served: ServedChapter) => {
      const api = await reopen(me, withChapters(served));
      await api.inject({ method: "POST", url: startUrl, headers: me.headers });
      const session = await api.inject({
        url: "/v1/recall/session",
        headers: me.headers,
      });
      const due = await api.inject({
        url: "/v1/recall/due",
        headers: me.headers,
      });
      const mine = (
        due.json().chapters as { chapterId: string; new: number }[]
      ).find((c) => c.chapterId === chapter.chapterId);
      return {
        ids: (session.json().cards as { chapterId: string; cardId: string }[])
          .filter((card) => card.chapterId === chapter.chapterId)
          .map((card) => card.cardId),
        counted: mine?.new,
      };
    };

    const fresh = await cardIds(leaning("2026-11-01"));
    expect(fresh.ids).toContain(first.id);
    expect(fresh.counted).toBe(chapter.cards.length);

    for (const stale of [leaning("2026-05-19"), leaning(null)]) {
      const paused = await cardIds(stale);
      expect(paused.ids).not.toContain(first.id);
      expect(paused.counted).toBe(rest.length);
    }

    // The day before it's due, and again once the fact is checked
    expect((await cardIds(leaning("2026-05-20"))).ids).toContain(first.id);
    expect((await cardIds(leaning("2026-11-19"))).ids).toContain(first.id);
  });

  it("starts a chapter once and lists its cards as new", async () => {
    const me = await person();
    const api = await signedIn([me]);
    const first = await api.inject({
      method: "POST",
      url: START,
      headers: me.headers,
    });
    expect(first.json()).toEqual({ added: chapterCards().length });
    const again = await api.inject({
      method: "POST",
      url: START,
      headers: me.headers,
    });
    expect(again.json()).toEqual({ added: 0 });

    const due = await api.inject({
      url: "/v1/recall/due",
      headers: me.headers,
    });
    expect(due.headers["cache-control"]).toBe("no-store");
    expect(due.json()).toEqual({
      newLeftToday: 10,
      newCardsPerDay: 10,
      waiting: 0,
      reviewsPerDay: null,
      reviewsLeftToday: null,
      dueTomorrow: 0,
      overdue: 0,
      dayStartedAt: expect.any(String),
      dayEndsAt: expect.any(String),
      chapters: [
        {
          trackId: "sample",
          chapterId: "splitting-amounts",
          due: 0,
          new: chapterCards().length,
          offered: Math.min(10, chapterCards().length),
          learned: 0,
          total: chapterCards().length,
        },
      ],
    });
  });

  it("counts learned, tomorrow's, overdue, and missed cards", async () => {
    const me = await person();
    const api = await signedIn([me]);
    await api.inject({
      method: "PUT",
      url: "/v1/me/time-zone",
      headers: me.headers,
      payload: { timeZone: "America/Toronto" },
    });
    await api.inject({ method: "POST", url: START, headers: me.headers });
    const rate = async (cardId: string, rating: string) =>
      (
        await api.inject({
          method: "POST",
          url: "/v1/recall/reviews",
          headers: me.headers,
          payload: review({ cardId, rating, answeredAt: clock.toISOString() }),
        })
      ).json();
    const [first, second, third] = chapterCards();
    if (!first || !second || !third) throw new Error("chapter too short");

    await rate(first.id, "easy");
    await rate(second.id, "again");
    await rate(third.id, "good");
    clock = new Date(NINE_AM.getTime() + 10 * MINUTE);
    const graduated = await rate(third.id, "good");

    const session = (
      await api.inject({ url: "/v1/recall/session", headers: me.headers })
    ).json();
    const retryOf = (cardId: string) =>
      session.cards.find((c: { cardId: string }) => c.cardId === cardId)?.retry;
    expect(retryOf(second.id)).toBe(true);
    expect(
      session.cards.filter((c: { retry: boolean }) => c.retry),
    ).toHaveLength(1);

    const dueNow = async () =>
      (await api.inject({ url: "/v1/recall/due", headers: me.headers })).json();
    const today = await dueNow();
    expect(today.chapters[0].learned).toBe(2);
    expect(today.dueTomorrow).toBe(0);
    // The missed card is due, but not from before today
    expect(today.overdue).toBe(0);
    expect(today.dayStartedAt).toBe("2026-11-19T09:00:00.000Z");
    expect(today.dayEndsAt).toBe("2026-11-20T09:00:00.000Z");

    // A day later the missed card is overdue, and today ends at 4 a.m. Toronto time
    clock = new Date(NINE_AM.getTime() + DAY);
    const nextDay = await dueNow();
    expect(nextDay.overdue).toBe(1);
    expect(nextDay.dayEndsAt).toBe("2026-11-21T09:00:00.000Z");

    // From the day before it's due, the graduated card counts for tomorrow
    const due = new Date(graduated.dueAt);
    clock = new Date(due.getTime() - DAY);
    expect((await dueNow()).dueTomorrow).toBe(1);
    // Tomorrow's recall day ends at 4 a.m. Toronto time
    clock = new Date(due.getTime() - 2 * DAY);
    expect((await dueNow()).dueTomorrow).toBe(0);
  });

  it("offers ten new cards with the learning-step times", async () => {
    const me = await person();
    const api = await signedIn([me]);
    await api.inject({ method: "POST", url: START, headers: me.headers });
    const res = await api.inject({
      url: "/v1/recall/session",
      headers: me.headers,
    });
    const body = res.json();
    expect(body.newLeftToday).toBe(10);
    expect(body.cards).toHaveLength(10);
    // The chapter's own order
    expect(body.cards.map((c: { cardId: string }) => c.cardId)).toEqual(
      chapterCards()
        .slice(0, 10)
        .map((card) => card.id),
    );
    const minutes = (iso: string) =>
      (Date.parse(iso) - NINE_AM.getTime()) / MINUTE;
    const { next } = body.cards[0];
    expect(minutes(next.again)).toBe(1);
    expect(Math.round(minutes(next.hard))).toBe(6);
    expect(minutes(next.good)).toBe(10);
    expect(Math.round(minutes(next.easy) / (24 * 60))).toBe(54);
  });

  it("stores a retried review once and refuses a reused id", async () => {
    const me = await person();
    const api = await signedIn([me]);
    await api.inject({ method: "POST", url: START, headers: me.headers });
    const payload = review();
    const post = (body: object) =>
      api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers: me.headers,
        payload: body,
      });
    const first = await post(payload);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      id: payload.id,
      dueAt: new Date(NINE_AM.getTime() + 10 * MINUTE).toISOString(),
      undoUntil: new Date(NINE_AM.getTime() + DAY).toISOString(),
    });
    const retry = await post(payload);
    expect(retry.json()).toEqual(first.json());
    const reused = await post({ ...payload, rating: "easy" });
    expect(reused.statusCode).toBe(422);
    expect(reused.json().code).toBe("review_id_reused");

    await api.inject({
      method: "POST",
      url: `/v1/recall/reviews/${payload.id}/undo`,
      headers: me.headers,
    });
    const undone = await post(payload);
    expect(undone.statusCode).toBe(409);
    expect(undone.json().code).toBe("review_undone");
  });

  it("answers as if another user's card and review don't exist", async () => {
    const me = await person();
    const other = await person();
    const api = await signedIn([me, other]);
    await api.inject({ method: "POST", url: START, headers: other.headers });
    const theirs = review();
    await api.inject({
      method: "POST",
      url: "/v1/recall/reviews",
      headers: other.headers,
      payload: theirs,
    });

    const mine = await api.inject({
      method: "POST",
      url: "/v1/recall/reviews",
      headers: me.headers,
      payload: review(),
    });
    expect(mine.statusCode).toBe(404);
    const undo = await api.inject({
      method: "POST",
      url: `/v1/recall/reviews/${theirs.id}/undo`,
      headers: me.headers,
    });
    expect(undo.statusCode).toBe(404);
    expect(undo.json().code).toBe(RECALL_ERRORS.reviewNotFound);
    const due = await api.inject({
      url: "/v1/recall/due",
      headers: me.headers,
    });
    expect(due.json().chapters).toEqual([]);
  });

  it("undoes the latest rating within a day only", async () => {
    const me = await person();
    const api = await signedIn([me]);
    await api.inject({ method: "POST", url: START, headers: me.headers });
    const rate = (payload: object) =>
      api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers: me.headers,
        payload,
      });
    const undo = (id: string) =>
      api.inject({
        method: "POST",
        url: `/v1/recall/reviews/${id}/undo`,
        headers: me.headers,
      });

    const first = review();
    await rate(first);
    const undone = await undo(first.id);
    expect(undone.statusCode).toBe(200);
    expect(undone.json()).toEqual({
      trackId: "sample",
      chapterId: "splitting-amounts",
      cardId: "split-steps",
      dueAt: NINE_AM.toISOString(),
    });

    const older = review({ cardId: "why-not-decimals" });
    await rate(older);
    await rate(review({ cardId: "why-not-decimals" }));
    const notLatest = await undo(older.id);
    expect(notLatest.statusCode).toBe(409);
    expect(notLatest.json().code).toBe("not_latest_review");

    const slow = review();
    await rate(slow);
    clock = new Date(NINE_AM.getTime() + 11 * MINUTE);
    expect((await undo(slow.id)).statusCode).toBe(200);

    const late = review();
    await rate(late);
    clock = new Date(clock.getTime() + DAY + MINUTE);
    const expired = await undo(late.id);
    expect(expired.statusCode).toBe(409);
    expect(expired.json().code).toBe("undo_expired");
  });

  it("stops new cards after ten until 4 a.m. local time", async () => {
    const me = await person();
    const api = await signedIn([me]);
    await api.inject({
      method: "PUT",
      url: "/v1/me/time-zone",
      headers: me.headers,
      payload: { timeZone: "America/Toronto" },
    });
    await api.inject({ method: "POST", url: START, headers: me.headers });
    for (const card of chapterCards().slice(0, 10)) {
      await api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers: me.headers,
        payload: review({ cardId: card.id, rating: "easy" }),
      });
    }
    const session = async () =>
      (
        await api.inject({ url: "/v1/recall/session", headers: me.headers })
      ).json();

    expect(await session()).toEqual({ newLeftToday: 0, cards: [] });
    // 3:59 a.m. the next day still counts as today
    clock = new Date(NINE_AM.getTime() + DAY - 5 * 60 * MINUTE - MINUTE);
    expect((await session()).newLeftToday).toBe(0);
    clock = new Date(NINE_AM.getTime() + DAY - 5 * 60 * MINUTE);
    const morning = await session();
    expect(morning.newLeftToday).toBe(10);
    expect(morning.cards.length).toBeGreaterThan(0);
  });

  it("keeps the schedule when a card changes, and hides removed cards", async () => {
    const me = await person();
    const api = await signedIn([me]);
    await api.inject({ method: "POST", url: START, headers: me.headers });
    await api.inject({
      method: "POST",
      url: "/v1/recall/reviews",
      headers: me.headers,
      payload: review({ rating: "again" }),
    });
    await app?.close();

    // The same cards, with the first one edited and the last one removed
    const cards = chapterCards();
    const edited: ServedContent = {
      ...content,
      chapters: content.chapters.map((chapter) =>
        chapter.chapterId === "splitting-amounts"
          ? {
              ...chapter,
              cards: cards
                .slice(0, -1)
                .map((card) =>
                  card.id === "split-steps"
                    ? { ...card, version: card.version + 1 }
                    : card,
                ),
            }
          : chapter,
      ),
    };
    clock = new Date(NINE_AM.getTime() + 2 * MINUTE);
    const api2 = await start({
      recall: store,
      ...ranked,
      sessions: { [me.cookie]: me.session },
      content: edited,
      now,
    });
    const body = (
      await api2.inject({ url: "/v1/recall/session", headers: me.headers })
    ).json();
    const changed = body.cards.find(
      (c: { cardId: string }) => c.cardId === "split-steps",
    );
    const before = cards.find((card) => card.id === "split-steps");
    expect(changed).toMatchObject({
      version: (before?.version ?? 0) + 1,
      isNew: false,
      dueAt: new Date(NINE_AM.getTime() + MINUTE).toISOString(),
    });
    const removed = cards.at(-1)?.id;
    const due = (
      await api2.inject({ url: "/v1/recall/due", headers: me.headers })
    ).json();
    expect(due.chapters[0].new).toBe(cards.length - 2);
    expect(
      body.cards.some((c: { cardId: string }) => c.cardId === removed),
    ).toBe(false);
  });

  it("never adds cards when recall is read", async () => {
    const me = await person();
    const own = ownChapter();
    clock = NINE_AM;
    const api = await reopen(me, withChapters(own.chapter));
    await api.inject({
      method: "POST",
      url: own.startUrl,
      headers: me.headers,
    });

    const api2 = await reopen(me, withChapters(own.grown));
    const due = (
      await api2.inject({ url: "/v1/recall/due", headers: me.headers })
    ).json();
    await api2.inject({ url: "/v1/recall/session", headers: me.headers });
    expect(due.chapters).toEqual([
      expect.objectContaining({
        chapterId: own.chapter.chapterId,
        new: own.chapter.cards.length,
        total: own.grown.cards.length,
      }),
    ]);
    expect(await store.cards(me.id)).toHaveLength(own.chapter.cards.length);
  });

  it("counts a gained card toward the new cards a day", async () => {
    const me = await person();
    const own = ownChapter();
    clock = NINE_AM;
    const api = await reopen(me, withChapters(own.chapter));
    await api.inject({
      method: "POST",
      url: own.startUrl,
      headers: me.headers,
    });
    for (const card of own.chapter.cards.slice(0, 10)) {
      await api.inject({
        method: "POST",
        url: "/v1/recall/reviews",
        headers: me.headers,
        payload: review({
          chapterId: own.chapter.chapterId,
          cardId: card.id,
          rating: "easy",
        }),
      });
    }

    clock = new Date(NINE_AM.getTime() + HOUR);
    expect(await store.addGainedCards([own.grown], clock)).toBe(1);
    const api2 = await reopen(me, withChapters(own.grown));
    const session = async () =>
      (
        await api2.inject({ url: "/v1/recall/session", headers: me.headers })
      ).json();
    expect(await session()).toEqual({ newLeftToday: 0, cards: [] });
    clock = new Date(NINE_AM.getTime() + DAY);
    const ids = (await session()).cards.map(
      (c: { cardId: string }) => c.cardId,
    );
    expect(ids).toContain(ADDED.id);
  });

  it("dates a gained card's first review no earlier than when it was added", async () => {
    const me = await person();
    const own = ownChapter();
    clock = NINE_AM;
    const api = await reopen(me, withChapters(own.chapter));
    await api.inject({
      method: "POST",
      url: own.startUrl,
      headers: me.headers,
    });

    clock = new Date(NINE_AM.getTime() + HOUR);
    await store.addGainedCards([own.grown], clock);
    const api2 = await reopen(me, withChapters(own.grown));
    const res = await api2.inject({
      method: "POST",
      url: "/v1/recall/reviews",
      headers: me.headers,
      payload: review({
        chapterId: own.chapter.chapterId,
        cardId: ADDED.id,
        rating: "again",
        addedAt: clock.toISOString(),
      }),
    });
    expect(res.json().dueAt).toBe(
      new Date(clock.getTime() + MINUTE).toISOString(),
    );
  });

  it("puts a gained card with its own chapter, in the chapter's order", async () => {
    const me = await person();
    const own = ownChapter();
    const second: ServedChapter = {
      trackId: "sample",
      chapterId: `copy-${randomUUID()}`,
      cards: [{ id: "second-card", version: 1, title: "Second card" }],
    };
    // Before the other chapter in the lessons, but started after it
    clock = NINE_AM;
    const api = await reopen(me, withChapters(second, own.chapter));
    await api.inject({
      method: "POST",
      url: own.startUrl,
      headers: me.headers,
    });
    clock = new Date(NINE_AM.getTime() + MINUTE);
    await api.inject({
      method: "POST",
      url: `/v1/recall/tracks/sample/chapters/${second.chapterId}/start`,
      headers: me.headers,
    });
    // Room for every new card, so the whole order shows
    await api.inject({
      method: "PUT",
      url: "/v1/me/settings",
      headers: me.headers,
      payload: { newCardsPerDay: 20 },
    });

    clock = new Date(NINE_AM.getTime() + HOUR);
    await store.addGainedCards([own.grown], clock);
    const api2 = await reopen(me, withChapters(second, own.grown));
    const body = (
      await api2.inject({ url: "/v1/recall/session", headers: me.headers })
    ).json();
    expect(
      body.cards.map(
        (c: { chapterId: string; cardId: string }) =>
          `${c.chapterId}/${c.cardId}`,
      ),
    ).toEqual([
      ...own.grown.cards.map((card) => `${own.chapter.chapterId}/${card.id}`),
      `${second.chapterId}/second-card`,
    ]);
  });

  it("saves a known time zone by its IANA name and refuses others", async () => {
    const me = await person();
    const api = await signedIn([me]);
    const put = (timeZone: string) =>
      api.inject({
        method: "PUT",
        url: "/v1/me/time-zone",
        headers: me.headers,
        payload: { timeZone },
      });
    expect((await put("Asia/Kolkata")).statusCode).toBe(204);
    expect(await store.timeZone(me.id)).toBe("Asia/Kolkata");
    const unknown = await put("Mars/Olympus_Mons");
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().code).toBe("unknown_time_zone");
    expect(await store.timeZone(me.id)).toBe("Asia/Kolkata");
  });

  describe("interview date", () => {
    async function setUp() {
      const me = await person();
      const targets: number[] = [];
      const spied: RecallStore = {
        ...store,
        review: (userId, input, at, target) => {
          targets.push(target ?? 0);
          return store.review(userId, input, at, target);
        },
      };
      clock = NINE_AM;
      const api = await start({
        recall: spied,
        ...ranked,
        sessions: { [me.cookie]: me.session },
        content,
        now,
      });
      const send = (date: unknown) =>
        api.inject({
          method: "PUT",
          url: "/v1/me/settings",
          headers: me.headers,
          payload: { interviewDate: date },
        });
      // Answers with the interview part, as the old route did
      const put = async (date: unknown) => {
        const res = await send(date);
        return {
          statusCode: res.statusCode,
          json: () => {
            const body = res.json();
            return res.statusCode === 200 ? body.interview : body;
          },
        };
      };
      const get = async () =>
        (
          await api.inject({
            method: "GET",
            url: "/v1/me/interview-date",
            headers: me.headers,
          })
        ).json();
      return { me, api, put, get, targets };
    }

    it("starts with no date and the usual target", async () => {
      const { get } = await setUp();
      expect(await get()).toEqual({
        date: null,
        startsOn: null,
        status: "none",
        target: 0.9,
      });
    });

    it("aims higher from 28 days before through the day itself", async () => {
      const { put, get } = await setUp();
      // NINE_AM is November 19 in UTC
      const on = await put("2026-12-17");
      expect(on.statusCode).toBe(200);
      expect(on.json()).toEqual({
        date: "2026-12-17",
        startsOn: "2026-11-19",
        status: "on",
        target: 0.95,
      });
      expect((await put("2026-12-18")).json()).toMatchObject({
        startsOn: "2026-11-20",
        status: "later",
        target: 0.9,
      });
      expect((await put("2026-11-19")).json().target).toBe(0.95);
      clock = new Date(NINE_AM.getTime() + DAY);
      expect(await get()).toMatchObject({ status: "passed", target: 0.9 });
    });

    it("refuses a past date or something that isn't a date", async () => {
      const { put, get } = await setUp();
      const past = await put("2026-11-18");
      expect(past.statusCode).toBe(400);
      expect(past.json().problems).toEqual([
        {
          field: "interviewDate",
          message: "That date has passed. Pick today or a later date.",
        },
      ]);
      const notReal = await put("2026-02-30");
      expect(notReal.statusCode).toBe(400);
      expect(notReal.json().problems[0].message).toBe(
        "That isn't a date. Pick one from the calendar.",
      );
      for (const bad of [
        "tomorrow",
        "2026-12-14T00:00",
        20261214,
        {},
        ...SQL_ATTACKS,
      ]) {
        expect((await put(bad)).statusCode).toBe(400);
      }
      expect((await get()).date).toBeNull();
    });

    it("clears the date with null", async () => {
      const { put } = await setUp();
      await put("2026-12-14");
      expect((await put(null)).json()).toMatchObject({
        date: null,
        status: "none",
        target: 0.9,
      });
    });

    it("reviews with the target that applies today", async () => {
      const { me, api, put, targets } = await setUp();
      await api.inject({ method: "POST", url: START, headers: me.headers });
      const rate = () =>
        api.inject({
          method: "POST",
          url: "/v1/recall/reviews",
          headers: me.headers,
          payload: review({ answeredAt: clock.toISOString() }),
        });
      expect((await rate()).statusCode).toBe(200);
      await put("2026-12-01");
      expect((await rate()).statusCode).toBe(200);
      await put(null);
      expect((await rate()).statusCode).toBe(200);
      expect(targets).toEqual([0.9, 0.95, 0.9]);
    });
  });

  it("lists the time zones it accepts", async () => {
    const me = await person();
    const api = await signedIn([me]);
    const res = await api.inject({
      url: "/v1/time-zones",
      headers: me.headers,
    });
    expect(res.json().timeZones).toContain("America/Toronto");
  });

  describe("settings", () => {
    async function setUp() {
      const me = await person();
      const api = await signedIn([me]);
      const put = (payload: Record<string, unknown>) =>
        api.inject({
          method: "PUT",
          url: "/v1/me/settings",
          headers: me.headers,
          payload,
        });
      const get = async () =>
        (
          await api.inject({ url: "/v1/me/settings", headers: me.headers })
        ).json();
      const due = async () =>
        (
          await api.inject({ url: "/v1/recall/due", headers: me.headers })
        ).json();
      return { me, api, put, get, due };
    }

    it("starts at the suggested values", async () => {
      const { get } = await setUp();
      expect(await get()).toEqual({
        settings: SUGGESTED_SETTINGS,
        suggested: SUGGESTED_SETTINGS,
        timeZone: "UTC",
        interview: { date: null, startsOn: null, status: "none", target: 0.9 },
      });
    });

    it("serves new cards by the overall and track limits", async () => {
      const { me, api, put, due } = await setUp();
      await api.inject({ method: "POST", url: START, headers: me.headers });
      expect((await put({ newCardsPerDay: 3 })).statusCode).toBe(200);
      expect((await due()).chapters[0].offered).toBe(3);
      const res = await put({ trackNewLimits: { sample: 1 } });
      expect(res.json().settings).toMatchObject({
        newCardsPerDay: 3,
        trackNewLimits: { sample: 1 },
      });
      expect((await due()).chapters[0].offered).toBe(1);
    });

    it("names every setting out of range and saves none of them", async () => {
      const { put, get } = await setUp();
      const res = await put({
        newCardsPerDay: 51,
        recallTarget: 98,
        trackNewLimits: { "no-such-track": 2 },
        timeZone: "Mars/Olympus_Mons",
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        code: "settings_out_of_range",
        message: "Some settings can't be saved. Check the ones marked.",
        problems: [
          { field: "newCardsPerDay", message: "Pick a number from 0 to 50." },
          {
            field: "recallTarget",
            message: "Pick from 70% to 97%. Above 97%, reviews pile up fast.",
          },
          {
            field: "trackNewLimits.no-such-track",
            message: "That track doesn't exist.",
          },
          { field: "timeZone", message: "Pick a time zone from the list." },
        ],
      });
      expect((await get()).settings).toEqual(SUGGESTED_SETTINGS);
    });

    it("aims for the learner's own targets", async () => {
      const { put } = await setUp();
      const res = await put({
        recallTarget: 85,
        interviewTarget: 92,
        interviewWeeks: 1,
        interviewDate: "2026-11-26",
      });
      expect(res.json().interview).toEqual({
        date: "2026-11-26",
        startsOn: "2026-11-19",
        status: "on",
        target: 0.92,
      });
    });

    it("starts the day at the learner's hour and shows the reviews cap", async () => {
      const { put, due } = await setUp();
      await put({ dayStartsAt: 6, reviewsPerDay: 150 });
      expect(await due()).toMatchObject({
        dayEndsAt: "2026-11-20T06:00:00.000Z",
        reviewsPerDay: 150,
        reviewsLeftToday: 150,
      });
    });

    it("keeps a picked time zone when the device sends its own", async () => {
      const { me, api, put } = await setUp();
      await put({ followDeviceTimeZone: false, timeZone: "Asia/Kolkata" });
      const device = await api.inject({
        method: "PUT",
        url: "/v1/me/time-zone",
        headers: me.headers,
        payload: { timeZone: "America/Toronto" },
      });
      expect(device.statusCode).toBe(204);
      expect(await store.timeZone(me.id)).toBe("Asia/Kolkata");
      await put({ followDeviceTimeZone: true, timeZone: "America/Toronto" });
      expect(await store.timeZone(me.id)).toBe("America/Toronto");
    });

    it("resets every setting and keeps the interview date", async () => {
      const { me, api, put } = await setUp();
      await put({
        newCardsPerDay: 20,
        codeLanguage: "python",
        interviewDate: "2026-12-14",
      });
      const res = await api.inject({
        method: "POST",
        url: "/v1/me/settings/reset",
        headers: me.headers,
      });
      expect(res.json().settings).toEqual(SUGGESTED_SETTINGS);
      expect(res.json().interview.date).toBe("2026-12-14");
    });
  });

  it("limits how often each user can call a route", async () => {
    const me = await person();
    const other = await person();
    const api = await signedIn([me, other]);
    const startChapter = (headers: Record<string, string>) =>
      api.inject({ method: "POST", url: START, headers });
    for (let i = 0; i < RECALL_LIMITS.starts; i++) {
      expect((await startChapter(me.headers)).statusCode).toBe(200);
    }
    const limited = await startChapter(me.headers);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("rate_limited");
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    // Each user has their own count
    expect((await startChapter(other.headers)).statusCode).toBe(200);
  });
});
