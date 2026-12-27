import { randomUUID } from "node:crypto";
import { RECORD_ERRORS, RecordResponse } from "@meritory/contracts";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import {
  ATTACKS,
  CONTROL_ATTACKS,
  SQL_ATTACKS,
} from "@meritory/security-testing";
import {
  createDatabase,
  createRecallStore,
  createRecordStore,
  type RecordStore,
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
// Wednesday 2026-12-23 at noon in Toronto, in the week of Monday 2026-12-21
const NOW = at("2026-12-23T17:00:00Z");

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
  record: RecordStore;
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
    recall: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: options.record,
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    now: () => NOW,
  });
  return app;
}

const ROUTES = [
  { method: "GET", url: "/v1/me/record" },
  { method: "PUT", url: "/v1/me/practice-goal", payload: { goal: 4 } },
  { method: "POST", url: "/v1/me/away-weeks", payload: { week: "2026-12-28" } },
  {
    method: "PUT",
    url: "/v1/me/practice-emails",
    payload: { weeklySummary: true },
  },
] as const;

describe("days on record", () => {
  it("answers 401 without a session", async () => {
    const api = await start({ record: UNREACHABLE as RecordStore });
    for (const route of ROUTES) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode).toBe(401);
    }
  });

  it("refuses changes from another site", async () => {
    const api = await start({
      record: UNREACHABLE as RecordStore,
      sessions: { me: signedIn(randomUUID()) },
    });
    for (const route of ROUTES.slice(1)) {
      const res = await api.inject({
        ...route,
        headers: { cookie: "me", origin: "https://evil.example" },
      });
      expect(res.statusCode).toBe(403);
      const site = await api.inject({
        ...route,
        headers: { cookie: "me", "sec-fetch-site": "cross-site" },
      });
      expect(site.statusCode).toBe(403);
    }
  });

  it("has no route that names another learner", async () => {
    const api = await start({
      record: UNREACHABLE as RecordStore,
      sessions: { me: signedIn(randomUUID()) },
    });
    const res = await api.inject({
      method: "GET",
      url: `/v1/me/record/${randomUUID()}`,
      headers: { cookie: "me" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("refuses a goal outside 1 to 7 or of the wrong shape", async () => {
    const api = await start({
      record: UNREACHABLE as RecordStore,
      sessions: { me: signedIn(randomUUID()) },
    });
    const bodies = [
      {},
      { goal: 0 },
      { goal: 8 },
      { goal: -1 },
      { goal: 2.5 },
      { goal: null },
      { goal: [3] },
      { goal: 3, userId: randomUUID() },
      ...SQL_ATTACKS.map((attack) => ({ goal: attack })),
    ];
    for (const payload of bodies) {
      const res = await api.inject({
        method: "PUT",
        url: "/v1/me/practice-goal",
        headers: { cookie: "me", origin: ORIGIN },
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("refuses practice email changes of the wrong shape", async () => {
    const api = await start({
      record: UNREACHABLE as RecordStore,
      sessions: { me: signedIn(randomUUID()) },
    });
    const bodies = [
      {},
      { weeklySummary: "true" },
      { weeklySummary: null },
      { weeklySummary: 1 },
      { reminderDay: "Monday" },
      { reminderDay: "funday" },
      { reminderDay: 1 },
      { reminderDay: ["monday"] },
      { weeklySummary: true, userId: randomUUID() },
      ...[...ATTACKS, ...SQL_ATTACKS, ...CONTROL_ATTACKS].map((attack) => ({
        reminderDay: attack,
      })),
    ];
    for (const payload of bodies) {
      const res = await api.inject({
        method: "PUT",
        url: "/v1/me/practice-emails",
        headers: { cookie: "me", origin: ORIGIN },
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("refuses an Away week that isn't a date", async () => {
    const api = await start({
      record: UNREACHABLE as RecordStore,
      sessions: { me: signedIn(randomUUID()) },
    });
    const bodies = [
      {},
      { week: "" },
      { week: "2026-13-01" },
      { week: "2026-12-28T00:00:00Z" },
      { week: 20261228 },
      { week: "2026-12-28", userId: randomUUID() },
      ...[...ATTACKS, ...CONTROL_ATTACKS].map((attack) => ({ week: attack })),
    ];
    for (const payload of bodies) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/me/away-weeks",
        headers: { cookie: "me", origin: ORIGIN },
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });
});

describe.skipIf(!url)("days on record against Postgres", () => {
  const database = createDatabase(url ?? "");
  const recall = createRecallStore(database.db);
  const record = createRecordStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const CHAPTER = {
    trackId: "dsa",
    chapterId: "splitting-amounts",
    cards: Array.from({ length: 10 }, (_, i) => ({
      id: `card-${i}`,
      version: 1,
    })),
  };

  /** A learner in Toronto since November, with a first review at noon on each date */
  async function learner(dates: string[]) {
    const id = await users.create();
    await recall.saveSettings(
      id,
      {
        timeZone: "America/Toronto",
        learner: SUGGESTED_SETTINGS,
      },
      at("2026-11-01T00:00:00Z"),
    );
    await recall.start(id, CHAPTER, at("2026-09-01T12:00:00Z"));
    for (const [i, date] of dates.entries()) {
      const time = at(`${date}T17:00:00Z`);
      const result = await recall.review(
        id,
        {
          id: randomUUID(),
          trackId: CHAPTER.trackId,
          chapterId: CHAPTER.chapterId,
          cardId: `card-${i}`,
          cardVersion: 1,
          rating: "good",
          answeredAt: time,
          durationMs: 3000,
        },
        time,
      );
      expect(result.kind).toBe("saved");
    }
    return id;
  }

  const STEADY = [
    "2026-12-02",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-14",
    "2026-12-15",
    "2026-12-16",
    "2026-12-22",
  ];

  async function signedInAs(id: string) {
    const api = await start({ record, sessions: { me: signedIn(id) } });
    const headers = { cookie: "me", origin: ORIGIN };
    return {
      get: () => api.inject({ method: "GET", url: "/v1/me/record", headers }),
      goal: (goal: number) =>
        api.inject({
          method: "PUT",
          url: "/v1/me/practice-goal",
          headers,
          payload: { goal },
        }),
      away: (week: string) =>
        api.inject({
          method: "POST",
          url: "/v1/me/away-weeks",
          headers,
          payload: { week },
        }),
      emails: (payload: object) =>
        api.inject({
          method: "PUT",
          url: "/v1/me/practice-emails",
          headers,
          payload,
        }),
    };
  }

  it("gives the signed-in learner's own record", async () => {
    const me = await learner(STEADY);
    // Someone else's practice never reaches it
    await learner(["2026-12-21", "2026-12-23"]);
    const api = await signedInAs(me);
    const res = await api.get();
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.json();
    expect(Value.Check(RecordResponse, body)).toBe(true);
    expect(body).toEqual({
      daysOnRecord: 8,
      bestRun: 8,
      goal: 3,
      nextGoal: null,
      thisWeek: {
        start: "2026-12-21",
        practiceDays: 1,
        goal: 3,
        away: false,
        // The last practice was the day before
        todayCounts: false,
      },
      awayWeeksLeft: 2,
      awayWeeks: [],
      weeklySummary: false,
      reminderDay: null,
    });
  });

  it("gives an empty record to a learner with no practice", async () => {
    const me = await users.create();
    const api = await signedInAs(me);
    expect((await api.get()).json()).toEqual({
      daysOnRecord: 0,
      bestRun: 0,
      goal: 3,
      nextGoal: null,
      // In UTC, the suggested zone
      thisWeek: {
        start: "2026-12-21",
        practiceDays: 0,
        goal: 3,
        away: false,
        todayCounts: false,
      },
      awayWeeksLeft: 2,
      awayWeeks: [],
      weeklySummary: false,
      reminderDay: null,
    });
  });

  it("ends the run quietly when a finished week misses the goal", async () => {
    const me = await learner(STEADY.filter((date) => date !== "2026-12-16"));
    const body = (await (await signedInAs(me)).get()).json();
    expect(body).toMatchObject({ daysOnRecord: 1, bestRun: 4 });
  });

  it("applies a new goal from next week", async () => {
    const me = await learner(STEADY);
    const api = await signedInAs(me);
    const res = await api.goal(5);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      daysOnRecord: 8,
      goal: 3,
      nextGoal: 5,
      thisWeek: { goal: 3 },
    });
    // Back to this week's goal, so nothing changes next week
    expect((await api.goal(3)).json()).toMatchObject({
      goal: 3,
      nextGoal: null,
    });
  });

  it("takes Away weeks, which count neither way", async () => {
    const me = await learner(STEADY);
    const api = await signedInAs(me);
    const next = await api.away("2026-12-28");
    expect(next.statusCode).toBe(200);
    expect(next.json()).toMatchObject({
      daysOnRecord: 8,
      awayWeeksLeft: 1,
      awayWeeks: ["2026-12-28"],
    });
    // Taking it again answers the same
    expect((await api.away("2026-12-28")).json()).toMatchObject({
      awayWeeksLeft: 1,
    });
    // This week's practice day no longer adds
    expect((await api.away("2026-12-21")).json()).toMatchObject({
      daysOnRecord: 7,
      thisWeek: { away: true, practiceDays: 1 },
      awayWeeksLeft: 0,
      awayWeeks: ["2026-12-21", "2026-12-28"],
    });
  });

  it("refuses an Away week that has passed, isn't a Monday, or is too far ahead", async () => {
    const me = await learner([]);
    const api = await signedInAs(me);
    const cases = [
      ["2026-12-14", RECORD_ERRORS.passed],
      ["2026-12-29", RECORD_ERRORS.notMonday],
      ["2027-12-27", RECORD_ERRORS.tooFar],
    ] as const;
    for (const [week, code] of cases) {
      const res = await api.away(week);
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe(code);
    }
    expect((await api.get()).json().awayWeeks).toEqual([]);
  });

  it("refuses a third Away week in a quarter", async () => {
    const me = await learner([]);
    const api = await signedInAs(me);
    expect((await api.away("2027-01-04")).statusCode).toBe(200);
    expect((await api.away("2027-03-29")).statusCode).toBe(200);
    const res = await api.away("2027-02-01");
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe(RECORD_ERRORS.quarterFull);
    // This quarter still has both
    expect((await api.get()).json().awayWeeksLeft).toBe(2);
  });

  it("turns each practice email on and off without touching the other", async () => {
    const me = await learner([]);
    const api = await signedInAs(me);
    const on = await api.emails({ weeklySummary: true });
    expect(on.statusCode).toBe(200);
    expect(Value.Check(RecordResponse, on.json())).toBe(true);
    expect(on.json()).toMatchObject({ weeklySummary: true, reminderDay: null });
    expect((await api.emails({ reminderDay: "sunday" })).json()).toMatchObject({
      weeklySummary: true,
      reminderDay: "sunday",
    });
    expect(
      (await api.emails({ weeklySummary: false, reminderDay: null })).json(),
    ).toMatchObject({ weeklySummary: false, reminderDay: null });
    // Someone else's settings stay as they were
    const other = await learner([]);
    expect((await (await signedInAs(other)).get()).json()).toMatchObject({
      weeklySummary: false,
      reminderDay: null,
    });
  });
});
