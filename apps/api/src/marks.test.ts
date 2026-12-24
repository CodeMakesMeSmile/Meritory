import { randomUUID } from "node:crypto";
import { MarksResponse } from "@meritory/contracts";
import {
  createDatabase,
  createMarkStore,
  createRecallStore,
  type MarkStore,
  type RecallStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import Value from "typebox/value";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const at = (iso: string) => new Date(iso);
// Wednesday 2026-12-02 at 3 p.m. in Toronto, whose week began Monday at 4 a.m.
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
  marks: MarkStore;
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
    practice: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    content: { chapters: [] } as unknown as ServedContent,
    recall: options.recall,
    marks: options.marks,
    dataExport: UNREACHABLE as never,
    record: UNREACHABLE as never,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    now: () => NOW,
  });
  return app;
}

describe("marks", () => {
  it("answers 401 without a session", async () => {
    const api = await start({
      marks: UNREACHABLE as MarkStore,
      recall: UNREACHABLE as RecallStore,
    });
    const res = await api.inject({ method: "GET", url: "/v1/me/marks" });
    expect(res.statusCode).toBe(401);
  });

  it("has no route that names another learner", async () => {
    const id = randomUUID();
    const api = await start({
      marks: UNREACHABLE as MarkStore,
      recall: UNREACHABLE as RecallStore,
      sessions: { me: signedIn(randomUUID()) },
    });
    const res = await api.inject({
      method: "GET",
      url: `/v1/me/marks/${id}`,
      headers: { cookie: "me" },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe.skipIf(!url)("marks against Postgres", () => {
  const database = createDatabase(url ?? "");
  const recall = createRecallStore(database.db);
  const marks = createMarkStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const CARDS = ["a", "b", "c", "d", "e", "f"].map((id) => ({
    id: `card-${id}`,
    version: 1,
  }));

  /** Each new card's first review earns 1 mark at the time it's answered */
  async function reviewed(userId: string, times: string[]) {
    await recall.start(
      userId,
      { trackId: "dsa", chapterId: "splitting-amounts", cards: CARDS },
      at("2026-09-01T12:00:00Z"),
    );
    for (const [i, time] of times.entries()) {
      const result = await recall.review(
        userId,
        {
          id: randomUUID(),
          trackId: "dsa",
          chapterId: "splitting-amounts",
          cardId: CARDS[i]?.id ?? "",
          cardVersion: 1,
          rating: "good",
          answeredAt: at(time),
          durationMs: 3000,
        },
        at(time),
      );
      expect(result.kind).toBe("saved");
    }
  }

  it("gives weekly totals and the 8-week average for the signed-in learner only", async () => {
    const me = await users.create();
    const other = await users.create();
    await recall.saveSettings(me, { timeZone: "America/Toronto" });
    await reviewed(me, [
      // A minute before the first finished week, so it's left out
      "2026-10-05T07:59:00Z",
      // Monday 2026-10-05 at 4 a.m. in Toronto, which starts it
      "2026-10-05T08:00:00Z",
      // Sunday night before 4 a.m. still counts toward last week
      "2026-11-30T08:30:00Z",
      "2026-11-30T09:00:00Z",
      "2026-12-02T15:00:00Z",
    ]);
    await reviewed(other, ["2026-12-02T15:00:00Z", "2026-12-02T16:00:00Z"]);

    const api = await start({
      marks,
      recall,
      sessions: { me: signedIn(me) },
    });
    const res = await api.inject({
      method: "GET",
      url: "/v1/me/marks",
      headers: { cookie: "me" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.json();
    expect(Value.Check(MarksResponse, body)).toBe(true);
    expect(body.weeks.map((week: { start: string }) => week.start)).toEqual([
      "2026-10-05",
      "2026-10-12",
      "2026-10-19",
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
    expect(body.weeks.map((week: { marks: number }) => week.marks)).toEqual([
      1, 0, 0, 0, 0, 0, 0, 1, 2,
    ]);
    expect(body.thisWeek).toBe(2);
    // 2 marks over 8 weeks, rounded to one decimal
    expect(body.average).toBe(0.3);
  });

  it("answers zeros for a learner with no marks", async () => {
    const me = await users.create();
    const api = await start({
      marks,
      recall,
      sessions: { me: signedIn(me) },
    });
    const res = await api.inject({
      method: "GET",
      url: "/v1/me/marks",
      headers: { cookie: "me" },
    });
    const body = res.json();
    expect(body.weeks).toHaveLength(9);
    expect(
      body.weeks.every((week: { marks: number }) => week.marks === 0),
    ).toBe(true);
    expect(body.thisWeek).toBe(0);
    expect(body.average).toBe(0);
  });
});
