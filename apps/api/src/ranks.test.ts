import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
} from "@meritory/contracts";
import {
  createDatabase,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedChapter, ServedContent, ServedSkill } from "./content.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
// 3 p.m. in Toronto
const NOW = new Date("2026-12-02T20:00:00Z");

const card = (id: string) => ({ id, version: 1, title: id });
const skill = (id: string, over: Partial<ServedSkill> = {}): ServedSkill => ({
  id,
  cards: [`card-${id}`],
  exercises: [],
  ...over,
});

/** A track whose skills each have one card, plus one skill with a design exercise */
function arrays(...ids: string[]): ServedChapter {
  return {
    trackId: "dsa",
    chapterId: "arrays",
    cards: ids.map((id) => card(`card-${id}`)),
    exercises: [
      {
        id: "design-a",
        title: "design-a",
        kind: "design",
        difficulty: "medium",
        sibling: "design-a",
        version: 1,
        requires: [],
        rubric: {
          id: "design-practice",
          version: 1,
          criteria: [],
          pass: { total: 0, lowest: 0 },
        },
      },
    ],
    skills: [
      ...ids.map((id) => skill(id)),
      skill("designing", { cards: [], exercises: ["design-a"] }),
    ],
  };
}

const OTHER_TRACK: ServedChapter = {
  trackId: "system-design",
  chapterId: "webhooks",
  cards: [card("card-hooks")],
  skills: [skill("hooks")],
};

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

describe.skipIf(!url)("track ranks against Postgres", () => {
  const database = createDatabase(url ?? "");
  const practice = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const recall = createRecallStore(database.db);
  const mistakes = createMistakeStore(database.db);
  const ranks = createRankStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  async function open(userIds: string[], chapters: ServedChapter[]) {
    await app?.close();
    app = await buildApp({
      pingDatabase: async () => true,
      handleAuth: async () => new Response(null),
      publicApiUrl: `${ORIGIN}/api`,
      webOrigin: ORIGIN,
      currentSession: async (headers) => {
        const id = userIds.find((u) => headers.get("cookie") === `s=${u}`);
        return id ? signedIn(id) : null;
      },
      accountSessions: {} as never,
      signInMethods: {} as never,
      accountDeletion: {} as never,
      dataExport: {} as never,
      content: { chapters } as ServedContent,
      recall,
      practice,
      mistakes,
      marks: {} as never,
      record: createRecordStore(database.db),
      ranks,
      stamps: createStampStore(database.db),
      now: () => NOW,
    });
    const api = app;
    return (userId: string) => {
      const headers = { cookie: `s=${userId}`, origin: ORIGIN };
      return {
        async start() {
          const res = await api.inject({
            method: "POST",
            url: "/v1/recall/tracks/dsa/chapters/arrays/start",
            headers,
          });
          expect(res.statusCode, res.body).toBeLessThan(300);
        },
        async review(id: string, rating = "good") {
          const res = await api.inject({
            method: "POST",
            url: "/v1/recall/reviews",
            headers,
            payload: {
              id: randomUUID(),
              trackId: "dsa",
              chapterId: "arrays",
              cardId: `card-${id}`,
              cardVersion: 1,
              rating,
              answeredAt: NOW.toISOString(),
              durationMs: 4000,
            },
          });
          expect(res.statusCode, res.body).toBe(200);
          return res.json().id as string;
        },
        async undo(reviewId: string) {
          const res = await api.inject({
            method: "POST",
            url: `/v1/recall/reviews/${reviewId}/undo`,
            headers,
          });
          expect(res.statusCode, res.body).toBe(200);
        },
        async practise() {
          const started = await api.inject({
            method: "POST",
            url: "/v1/practice/sessions",
            headers,
            payload: {
              id: randomUUID(),
              trackId: "dsa",
              chapterId: "arrays",
              exerciseId: "design-a",
              mode: "practice",
            },
          });
          expect(started.statusCode, started.body).toBe(201);
          const res = await api.inject({
            method: "POST",
            url: `/v1/practice/sessions/${started.json().id}/finish`,
            headers,
            payload: { scores: {}, lookedUp: false, explained: true },
          });
          expect(res.statusCode, res.body).toBe(200);
        },
        async ranks() {
          const res = await api.inject({ url: "/v1/progress", headers });
          expect(res.statusCode, res.body).toBe(200);
          return res.json().ranks;
        },
      };
    };
  }

  const draft = (trackId: string) => ({
    trackId,
    rank: "draft",
    recheckDue: false,
  });

  it("raises the rank when a review is saved, and lists every track", async () => {
    const me = await users.create();
    const as = await open([me], [arrays("a", "b", "c"), OTHER_TRACK]);
    await as(me).start();
    // 1 of 4 skills at Learning
    await as(me).review("a");
    expect(await ranks.highest(me)).toEqual(new Map());
    // 2 of 4 is exactly half
    await as(me).review("b");
    expect(await ranks.highest(me)).toEqual(new Map([["dsa", "checked"]]));
    expect(await as(me).ranks()).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: false },
      draft("system-design"),
    ]);
  });

  it("raises the rank when practice is finished", async () => {
    const me = await users.create();
    const as = await open([me], [arrays("a")]);
    await as(me).practise();
    expect(await ranks.highest(me)).toEqual(new Map([["dsa", "checked"]]));
  });

  it("keeps the rank and flags a recheck after an undo lowers it", async () => {
    const me = await users.create();
    const as = await open([me], [arrays("a", "b", "c")]);
    await as(me).start();
    await as(me).review("a");
    const reviewId = await as(me).review("b");
    await as(me).undo(reviewId);
    expect(await as(me).ranks()).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: true },
    ]);
  });

  it("flags a recheck when curriculum adds skills, until they're back above the bar", async () => {
    const me = await users.create();
    let as = await open([me], [arrays("a", "b", "c")]);
    await as(me).start();
    await as(me).review("a");
    await as(me).review("b");
    expect(await as(me).ranks()).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: false },
    ]);

    // Three new skills make it 2 of 7
    as = await open([me], [arrays("a", "b", "c", "d", "e", "f")]);
    expect(await as(me).ranks()).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: true },
    ]);
    await as(me).start();
    await as(me).review("d");
    await as(me).review("e");
    expect(await as(me).ranks()).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: false },
    ]);
  });

  it("works the rank out on a read without storing it", async () => {
    const me = await users.create();
    const as = await open([me], [arrays("a")]);
    await as(me).start();
    // Saved straight to the store, so no route raised the rank
    await recall.review(
      me,
      {
        id: randomUUID(),
        trackId: "dsa",
        chapterId: "arrays",
        cardId: "card-a",
        cardVersion: 1,
        rating: "good",
        answeredAt: NOW,
        durationMs: 4000,
      },
      NOW,
    );
    expect(await as(me).ranks()).toEqual([
      { trackId: "dsa", rank: "checked", recheckDue: false },
    ]);
    expect(await ranks.highest(me)).toEqual(new Map());
  });

  it("shows each learner only their own ranks", async () => {
    const me = await users.create();
    const other = await users.create();
    const as = await open([me, other], [arrays("a")]);
    await as(me).start();
    await as(me).review("a");
    expect(await as(other).ranks()).toEqual([draft("dsa")]);
    expect(await ranks.highest(other)).toEqual(new Map());
  });
});
