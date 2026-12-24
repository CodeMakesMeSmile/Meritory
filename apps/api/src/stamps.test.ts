import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
  StampsResponse,
} from "@meritory/contracts";
import {
  createDatabase,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
  type StampStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import Value from "typebox/value";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedChapter, ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import { STAMP_READS } from "./stamps.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const at = (iso: string) => new Date(iso);
// Wednesday 2026-12-23 at noon in Toronto, in the week of Monday 2026-12-21
const NOW = at("2026-12-23T17:00:00Z");

let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a request reaches a store it shouldn't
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

const base = {
  pingDatabase: async () => true,
  handleAuth: async () => new Response(null),
  publicApiUrl: `${ORIGIN}/api`,
  webOrigin: ORIGIN,
  accountSessions: UNREACHABLE as never,
  signInMethods: UNREACHABLE as never,
  accountDeletion: UNREACHABLE as never,
  dataExport: UNREACHABLE as never,
};

describe("stamps", () => {
  async function start(
    stamps: StampStore,
    sessions: Record<string, CurrentSession> = {},
  ) {
    app = await buildApp({
      ...base,
      currentSession: async (headers) =>
        sessions[headers.get("cookie") ?? ""] ?? null,
      content: { chapters: [] } as unknown as ServedContent,
      recall: UNREACHABLE as never,
      practice: UNREACHABLE as never,
      mistakes: UNREACHABLE as never,
      marks: UNREACHABLE as never,
      record: UNREACHABLE as never,
      ranks: UNREACHABLE as never,
      stamps,
      now: () => NOW,
    });
    return app;
  }

  it("answers 401 without a session", async () => {
    const api = await start(UNREACHABLE as StampStore);
    const res = await api.inject({ method: "GET", url: "/v1/me/stamps" });
    expect(res.statusCode).toBe(401);
  });

  it("has no route that names another learner", async () => {
    const api = await start(UNREACHABLE as StampStore, {
      me: signedIn(randomUUID()),
    });
    const res = await api.inject({
      method: "GET",
      url: `/v1/me/stamps/${randomUUID()}`,
      headers: { cookie: "me" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("gives each stamp only the details its kind has", async () => {
    const me = randomUUID();
    const asked: string[] = [];
    const api = await start(
      {
        list: async (userId: string) => {
          asked.push(userId);
          return [
            {
              kind: "rank",
              trackId: "dsa",
              skillId: null,
              rank: "approved",
              weeks: null,
              earnedAt: at("2026-12-22T15:00:00Z"),
            },
            {
              kind: "on-record",
              trackId: null,
              skillId: null,
              rank: null,
              weeks: 12,
              earnedAt: at("2026-12-21T09:00:00Z"),
            },
            {
              kind: "first-entry",
              trackId: null,
              skillId: null,
              rank: null,
              weeks: null,
              earnedAt: at("2026-09-28T16:00:00Z"),
            },
          ];
        },
      } as unknown as StampStore,
      { me: signedIn(me) },
    );
    const res = await api.inject({
      method: "GET",
      url: "/v1/me/stamps",
      headers: { cookie: "me" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(asked).toEqual([me]);
    const body = res.json();
    expect(Value.Check(StampsResponse, body)).toBe(true);
    expect(body).toEqual({
      stamps: [
        {
          kind: "rank",
          trackId: "dsa",
          rank: "approved",
          earnedAt: "2026-12-22T15:00:00.000Z",
        },
        { kind: "on-record", weeks: 12, earnedAt: "2026-12-21T09:00:00.000Z" },
        { kind: "first-entry", earnedAt: "2026-09-28T16:00:00.000Z" },
      ],
    });
  });

  it("limits each learner's reads on their own", async () => {
    const empty = { list: async () => [] } as unknown as StampStore;
    const api = await start(empty, {
      me: signedIn(randomUUID()),
      other: signedIn(randomUUID()),
    });
    const read = (cookie: string) =>
      api.inject({ method: "GET", url: "/v1/me/stamps", headers: { cookie } });
    for (let i = 0; i < STAMP_READS; i++) {
      expect((await read("me")).statusCode).toBe(200);
    }
    expect((await read("me")).statusCode).toBe(429);
    expect((await read("other")).statusCode).toBe(200);
  });
});

const card = (id: string) => ({ id, version: 1, title: id });

/** One-card skills, plus a skill with a design exercise and no cards */
const ARRAYS: ServedChapter = {
  trackId: "dsa",
  chapterId: "arrays",
  cards: ["a", "b", "c"].map((id) => card(`card-${id}`)),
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
    ...["a", "b", "c"].map((id) => ({
      id,
      cards: [`card-${id}`],
      exercises: [],
    })),
    { id: "designing", cards: [], exercises: ["design-a"] },
  ],
};

/** Practice seeded straight into the store, in a track the content doesn't serve */
const SEEDED = {
  trackId: "seeded",
  chapterId: "history",
  cards: Array.from({ length: 60 }, (_, i) => ({
    id: `card-${i}`,
    version: 1,
  })),
};

/** Monday, Tuesday, and Wednesday at noon in Toronto, which keeps a goal of 3 */
const keptWeek = (monday: string) =>
  [0, 1, 2].map((offset) => {
    const day = new Date(at(`${monday}T17:00:00Z`).getTime() + offset * DAY);
    return day.toISOString();
  });

describe.skipIf(!url)("stamps against Postgres", () => {
  const database = createDatabase(url ?? "");
  const recall = createRecallStore(database.db);
  const practice = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const stamps = createStampStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  let clock = NOW;

  async function open(userIds: string[]) {
    await app?.close();
    app = await buildApp({
      ...base,
      currentSession: async (headers) => {
        const id = userIds.find((u) => headers.get("cookie") === `s=${u}`);
        return id ? signedIn(id) : null;
      },
      content: { chapters: [ARRAYS] } as ServedContent,
      recall,
      practice,
      mistakes: createMistakeStore(database.db),
      marks: UNREACHABLE as never,
      record: createRecordStore(database.db),
      ranks: createRankStore(database.db),
      stamps,
      now: () => clock,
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
        async review(id: string, reviewId: string = randomUUID()) {
          const res = await api.inject({
            method: "POST",
            url: "/v1/recall/reviews",
            headers,
            payload: {
              id: reviewId,
              trackId: "dsa",
              chapterId: "arrays",
              cardId: `card-${id}`,
              cardVersion: 1,
              rating: "good",
              answeredAt: clock.toISOString(),
              durationMs: 4000,
            },
          });
          expect(res.statusCode, res.body).toBe(200);
          return res.json() as { id: string; dueAt: string };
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
        async stamps() {
          const res = await api.inject({ url: "/v1/me/stamps", headers });
          expect(res.statusCode, res.body).toBe(200);
          const body = res.json();
          expect(Value.Check(StampsResponse, body)).toBe(true);
          return body.stamps as Record<string, unknown>[];
        },
      };
    };
  }

  /** A learner in Toronto since September */
  async function learner() {
    const id = await users.create();
    await recall.saveSettings(
      id,
      { timeZone: "America/Toronto" },
      at("2026-09-01T00:00:00Z"),
    );
    return id;
  }

  /** Each seeded card's first review earns a mark at its time */
  async function seed(userId: string, times: string[], from = 0) {
    await recall.start(userId, SEEDED, at("2026-09-01T12:00:00Z"));
    for (const [i, time] of times.entries()) {
      const result = await recall.review(
        userId,
        {
          id: randomUUID(),
          trackId: SEEDED.trackId,
          chapterId: SEEDED.chapterId,
          cardId: `card-${from + i}`,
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

  const kinds = (list: Record<string, unknown>[]) =>
    list.map(({ kind }) => kind);

  it("awards nothing on a read", async () => {
    clock = NOW;
    const me = await learner();
    await seed(me, keptWeek("2026-12-14"));
    const as = await open([me]);
    expect(await as(me).stamps()).toEqual([]);
  });

  it("stamps First entry and Rank reached on the first review, once each", async () => {
    clock = NOW;
    const me = await learner();
    const as = await open([me]);
    await as(me).start();
    const { id } = await as(me).review("a");
    // Retrying the same review, and more reviews, add nothing
    await as(me).review("a", id);
    await as(me).review("b");
    expect(await as(me).stamps()).toEqual([
      {
        kind: "rank",
        trackId: "dsa",
        rank: "checked",
        earnedAt: NOW.toISOString(),
      },
      { kind: "first-entry", earnedAt: NOW.toISOString() },
    ]);
  });

  it("keeps stamps when the review that earned them is undone", async () => {
    clock = NOW;
    const me = await learner();
    const as = await open([me]);
    await as(me).start();
    await as(me).review("a");
    // The second of 4 skills at Learning makes the track Checked
    const { id } = await as(me).review("b");
    const before = await as(me).stamps();
    expect(kinds(before)).toEqual(["rank", "first-entry"]);
    await as(me).undo(id);
    expect(await as(me).stamps()).toEqual(before);
  });

  it("stamps First entry from finished practice", async () => {
    clock = NOW;
    const me = await learner();
    const as = await open([me]);
    await as(me).practise();
    // 1 of 4 skills is still Draft
    expect(kinds(await as(me).stamps())).toEqual(["first-entry"]);
  });

  it("stamps Rank reached from finished practice", async () => {
    clock = NOW;
    const me = await learner();
    const as = await open([me]);
    await as(me).start();
    await as(me).review("a");
    expect(kinds(await as(me).stamps())).toEqual(["first-entry"]);
    clock = new Date(NOW.getTime() + MINUTE);
    await as(me).practise();
    expect(await as(me).stamps()).toContainEqual({
      kind: "rank",
      trackId: "dsa",
      rank: "checked",
      earnedAt: clock.toISOString(),
    });
  });

  it("dates First entry by the first mark, even one from before", async () => {
    clock = NOW;
    const me = await learner();
    await seed(me, ["2026-10-07T17:00:00Z"]);
    const as = await open([me]);
    await as(me).start();
    await as(me).review("a");
    expect(await as(me).stamps()).toContainEqual({
      kind: "first-entry",
      earnedAt: "2026-10-07T17:00:00.000Z",
    });
  });

  it("stamps Retained once, on the day-30 recall that makes the skill Retained", async () => {
    const first = at("2026-11-02T17:00:00Z");
    clock = first;
    const me = await learner();
    const as = await open([me]);
    await as(me).start();
    let retainedAt: string | null = null;
    for (let i = 0; i < 20 && !retainedAt; i++) {
      const { dueAt } = await as(me).review("a");
      const found = (await as(me).stamps()).find(
        (stamp) => stamp.kind === "retained",
      );
      if (found) {
        retainedAt = clock.toISOString();
        expect(found).toEqual({
          kind: "retained",
          trackId: "dsa",
          skillId: "a",
          earnedAt: retainedAt,
        });
        break;
      }
      clock = new Date(new Date(dueAt).getTime() + MINUTE);
    }
    expect(retainedAt).not.toBeNull();
    // Not before 30 days from the first answer
    expect(new Date(retainedAt ?? 0).getTime()).toBeGreaterThanOrEqual(
      first.getTime() + 29 * DAY,
    );
    // A later recall of the same skill adds nothing
    clock = new Date(clock.getTime() + 60 * DAY);
    await as(me).review("a");
    const retained = (await as(me).stamps()).filter(
      (stamp) => stamp.kind === "retained",
    );
    expect(retained).toHaveLength(1);
  });

  it("stamps On record for 12 weeks at the start of the run's 12th week", async () => {
    clock = NOW;
    const me = await learner();
    // 11 kept weeks from Monday 2026-10-05, then this week is the 12th
    const mondays = Array.from({ length: 11 }, (_, i) =>
      new Date(at("2026-10-05T12:00:00Z").getTime() + i * 7 * DAY)
        .toISOString()
        .slice(0, 10),
    );
    await seed(me, mondays.flatMap(keptWeek));
    const as = await open([me]);
    await as(me).start();
    await as(me).review("a");
    await as(me).review("b");
    const onRecord = (await as(me).stamps()).filter(
      (stamp) => stamp.kind === "on-record",
    );
    // Monday 2026-12-21 at 4 a.m. in Toronto
    expect(onRecord).toEqual([
      { kind: "on-record", weeks: 12, earnedAt: "2026-12-21T09:00:00.000Z" },
    ]);
  });

  it("gives nothing for a run shorter than 12 weeks", async () => {
    clock = NOW;
    const me = await learner();
    await seed(me, ["2026-10-19", "2026-10-26"].flatMap(keptWeek));
    const as = await open([me]);
    await as(me).start();
    await as(me).review("a");
    expect(kinds(await as(me).stamps())).not.toContain("on-record");
  });

  it("stamps Back on record once for each return, after the return week ends", async () => {
    clock = NOW;
    const me = await learner();
    // Kept, then 4 weeks without practice, then kept again from Monday 2026-11-23
    await seed(me, [...keptWeek("2026-10-19"), ...keptWeek("2026-11-23")]);
    const as = await open([me]);
    await as(me).start();
    await as(me).review("a");
    await as(me).review("b");
    const back = () =>
      as(me)
        .stamps()
        .then((list) =>
          list.filter((stamp) => stamp.kind === "back-on-record"),
        );
    // Dated Monday 2026-11-30 at 4 a.m. in Toronto, when the week ended
    expect(await back()).toEqual([
      { kind: "back-on-record", earnedAt: "2026-11-30T09:00:00.000Z" },
    ]);

    // The week of NOW fell short, so with the empty weeks around it that's another gap
    await seed(me, keptWeek("2027-01-04"), 10);
    clock = at("2027-01-06T17:00:00Z");
    await as(me).review("c");
    // The return week isn't finished yet
    expect(await back()).toHaveLength(1);
    clock = at("2027-01-13T17:00:00Z");
    await as(me).review("a");
    await as(me).review("b");
    expect(await back()).toEqual([
      { kind: "back-on-record", earnedAt: "2027-01-11T09:00:00.000Z" },
      { kind: "back-on-record", earnedAt: "2026-11-30T09:00:00.000Z" },
    ]);
  });

  it("keeps each learner's stamps their own", async () => {
    clock = NOW;
    const me = await learner();
    const other = await learner();
    const as = await open([me, other]);
    await as(me).start();
    await as(me).review("a");
    expect(await as(other).stamps()).toEqual([]);
  });
});
