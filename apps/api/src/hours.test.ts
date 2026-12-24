import { randomUUID } from "node:crypto";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import {
  createDatabase,
  createPracticeStore,
  createRecallStore,
  type PracticeStore,
  type RecallStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const at = (iso: string) => new Date(iso);
// Wednesday 2026-12-02 at 3 p.m. in Toronto
const NOW = at("2026-12-02T20:00:00Z");

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a refused request ever reaches the database
const UNREACHABLE = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error("A refused request reached the store");
    },
  },
);

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

async function start(options: {
  practice: PracticeStore;
  recall: RecallStore;
  sessions?: Record<string, CurrentSession>;
}) {
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      options.sessions?.[headers.get("cookie") ?? ""] ?? null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: { chapters: [] } as unknown as ServedContent,
    recall: options.recall,
    practice: options.practice,
    now: () => NOW,
  });
  return app;
}

describe("week hours", () => {
  it("answers 401 without a session", async () => {
    const api = await start({
      practice: UNREACHABLE as PracticeStore,
      recall: UNREACHABLE as RecallStore,
    });
    const res = await api.inject({ method: "GET", url: "/v1/hours/week" });
    expect(res.statusCode).toBe(401);
  });
});

describe.skipIf(!url)("week hours against Postgres", () => {
  const database = createDatabase(url ?? "");
  const practice = createPracticeStore(database.db, {
    maxRuns: 100,
    deadlineGraceMs: 30_000,
    listed: 20,
  });
  const recall = createRecallStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  async function practised(userId: string, parts: [string, number][]) {
    const id = randomUUID();
    await practice.start({
      id,
      userId,
      trackId: "dsa",
      chapterId: "splitting-amounts",
      exerciseId: "share-the-bill",
      exerciseVersion: 1,
      kind: "coding",
      rubricId: "coding-practice",
      rubricVersion: 1,
      mode: "practice",
      startedAt: at("2026-11-29T12:00:00Z"),
      endsAt: null,
    });
    for (const [time, seconds] of parts) {
      await practice.addTime(
        userId,
        id,
        { id: randomUUID(), seconds },
        at(time),
      );
    }
  }

  async function recalled(
    userId: string,
    reviews: [string, string, number, "undo"?][],
  ) {
    await recall.start(
      userId,
      {
        trackId: "dsa",
        chapterId: "splitting-amounts",
        cards: [
          { id: "card-a", version: 1 },
          { id: "card-b", version: 1 },
          { id: "card-c", version: 1 },
        ],
      },
      at("2026-11-29T12:00:00Z"),
    );
    for (const [cardId, time, durationMs, undo] of reviews) {
      const review = {
        id: randomUUID(),
        trackId: "dsa",
        chapterId: "splitting-amounts",
        cardId,
        cardVersion: 1,
        rating: "good" as const,
        answeredAt: at(time),
        durationMs,
      };
      await recall.review(userId, review, at(time));
      if (undo) await recall.undo(userId, review.id, at(time));
    }
  }

  async function twoLearners() {
    const [anna, other] = [await users.create(), await users.create()];
    const api = await start({
      practice,
      recall,
      sessions: {
        "session=anna": signedIn(anna),
        "session=other": signedIn(other),
      },
    });
    const get = (cookie: string) =>
      api.inject({
        method: "GET",
        url: "/v1/hours/week",
        headers: { cookie: `session=${cookie}` },
      });
    return {
      anna,
      other,
      asAnna: () => get("anna"),
      asOther: () => get("other"),
    };
  }

  it("counts only the learner's own time since Monday's day start", async () => {
    const { anna, other, asAnna, asOther } = await twoLearners();
    await recall.saveSettings(anna, { timeZone: "America/Toronto" });
    await practised(anna, [
      // Monday at 3:30 a.m., still Sunday's recall day
      ["2026-11-30T08:30:00Z", 600],
      ["2026-12-01T15:00:00Z", 1200],
      ["2026-12-02T19:00:00Z", 300],
    ]);
    await recalled(anna, [
      ["card-a", "2026-11-29T12:00:00Z", 45_000],
      ["card-b", "2026-12-01T12:00:00Z", 61_500],
      ["card-c", "2026-12-02T12:00:00Z", 30_000, "undo"],
    ]);
    await practised(other, [["2026-12-01T15:00:00Z", 999]]);

    const res = await asAnna();
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({
      weekStart: "2026-11-30T09:00:00.000Z",
      practiceSeconds: 1500,
      recallSeconds: 61,
    });
    // Without a time zone saved, the day starts at 4 a.m. UTC
    expect((await asOther()).json()).toEqual({
      weekStart: "2026-11-30T04:00:00.000Z",
      practiceSeconds: 999,
      recallSeconds: 0,
    });
  });

  it("moves the week start with the day start from Settings", async () => {
    const { anna, asAnna } = await twoLearners();
    await recall.saveSettings(anna, {
      timeZone: "America/Toronto",
      learner: { ...SUGGESTED_SETTINGS, dayStartsAt: 0 },
    });
    await practised(anna, [["2026-11-30T08:30:00Z", 600]]);
    expect((await asAnna()).json()).toEqual({
      weekStart: "2026-11-30T05:00:00.000Z",
      practiceSeconds: 600,
      recallSeconds: 0,
    });
  });
});
