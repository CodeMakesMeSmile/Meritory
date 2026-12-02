import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
} from "@meritory/contracts";
import { HTML_ATTACKS, SQL_ATTACKS } from "@meritory/security-testing";
import {
  createDatabase,
  createPracticeStore,
  type PracticeStore,
  type RecallStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedContent } from "./content.ts";
import { findExercise } from "./practice.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
const NOW = new Date("2026-12-02T14:00:00Z");

const CODING = {
  trackId: "dsa",
  chapterId: "arrays-and-hashing",
  exerciseId: "price-pair",
};
const DESIGN = {
  trackId: "system-design",
  chapterId: "case-studies",
  exerciseId: "unified-data-api",
};

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let content: ServedContent;

beforeAll(async () => {
  content = await builtContent();
}, 60000);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Fails the test if a refused request ever reaches the database
const UNREACHABLE = new Proxy({} as PracticeStore, {
  get: () => () => {
    throw new Error("A refused request reached the store");
  },
});

const signedIn = (id: string): CurrentSession => ({
  user: { id, name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
});

async function start(options: {
  practice: PracticeStore;
  sessions?: Record<string, CurrentSession>;
  now?: () => Date;
}) {
  const sessions = options.sessions ?? {
    "session=good": signedIn(randomUUID()),
  };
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
    content,
    recall: UNREACHABLE as unknown as RecallStore,
    practice: options.practice,
    now: options.now,
  });
  return app;
}

const startBody = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  ...CODING,
  mode: "practice",
  ...over,
});

describe("practice routes refuse bad requests before the database", () => {
  const id = randomUUID();
  const routes = [
    {
      method: "POST" as const,
      url: "/v1/practice/sessions",
      payload: startBody(),
    },
    {
      method: "GET" as const,
      url: "/v1/practice/sessions?trackId=dsa&exerciseId=price-pair",
    },
    { method: "GET" as const, url: `/v1/practice/sessions/${id}` },
    {
      method: "POST" as const,
      url: `/v1/practice/sessions/${id}/lock`,
      payload: { answer: "x" },
    },
    {
      method: "POST" as const,
      url: `/v1/practice/sessions/${id}/finish`,
      payload: { scores: {} },
    },
  ];

  it("answers 401 without a session", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const route of routes) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });

  it("refuses changes from another site", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const route of routes.filter((r) => r.method !== "GET")) {
      for (const headers of [
        { origin: "https://evil.example" },
        { "sec-fetch-site": "cross-site" },
      ]) {
        const res = await api.inject({
          ...route,
          headers: { cookie: "session=good", ...headers },
        });
        expect(res.statusCode, `${route.method} ${route.url}`).toBe(403);
      }
    }
  });

  it("refuses attack strings in every id and field", async () => {
    const api = await start({ practice: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const attack of SQL_ATTACKS) {
      const part = encodeURIComponent(attack);
      for (const route of [
        { method: "GET" as const, url: `/v1/practice/sessions/${part}` },
        {
          method: "GET" as const,
          url: `/v1/practice/sessions?trackId=${part}&exerciseId=price-pair`,
        },
        {
          method: "POST" as const,
          url: "/v1/practice/sessions",
          payload: startBody({ exerciseId: attack }),
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${id}/finish`,
          payload: { scores: { [attack]: 3 } },
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${id}/finish`,
          payload: { scores: {}, cause: attack },
        },
      ]) {
        const res = await api.inject({ ...route, headers });
        expect(res.statusCode, `${route.url} ${attack}`).toBe(400);
      }
    }
  });

  it("refuses NUL in answers and line breaks in a lesson", async () => {
    const api = await start({ practice: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const payload of [
      { answer: "a\u0000b" },
      { answer: "x".repeat(20001) },
    ]) {
      const res = await api.inject({
        method: "POST",
        url: `/v1/practice/sessions/${id}/lock`,
        headers,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    for (const lesson of ["one\ntwo", "x".repeat(201)]) {
      const res = await api.inject({
        method: "POST",
        url: `/v1/practice/sessions/${id}/finish`,
        headers,
        payload: { scores: {}, lesson },
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("refuses unknown exercises and minutes that don't fit the mode", async () => {
    const api = await start({ practice: UNREACHABLE });
    const headers = { cookie: "session=good", origin: ORIGIN };
    for (const [payload, status] of [
      [startBody({ exerciseId: "nope" }), 404],
      [startBody({ minutes: 45 }), 400],
      [startBody({ mode: "rehearsal", minutes: 45 }), 400],
      [startBody({ ...DESIGN, mode: "rehearsal" }), 400],
      [startBody({ ...DESIGN, mode: "rehearsal", minutes: 91 }), 400],
    ] as const) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/practice/sessions",
        headers,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(status);
    }
  });
});

describe.skipIf(!url)("practice routes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const store = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  let clock = NOW;

  async function twoLearners() {
    const [anna, other] = [await users.create(), await users.create()];
    clock = NOW;
    const api = await start({
      practice: store,
      sessions: {
        "session=anna": signedIn(anna),
        "session=other": signedIn(other),
      },
      now: () => clock,
    });
    const as =
      (cookie: string) =>
      (method: "GET" | "POST", url: string, payload?: object) =>
        api.inject({
          method,
          url,
          headers: { cookie: `session=${cookie}`, origin: ORIGIN },
          payload,
        });
    return { anna: as("anna"), other: as("other") };
  }

  const designCriteria = () =>
    (findExercise(content.chapters, DESIGN)?.rubric.criteria ?? [])
      .filter((c) => c.scoredBy === "self")
      .map((c) => c.id);

  it("starts with the versions being served, and resumes the open one", async () => {
    const { anna } = await twoLearners();
    const served = findExercise(content.chapters, CODING);
    const first = await anna("POST", "/v1/practice/sessions", startBody());
    expect(first.statusCode).toBe(201);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.json()).toMatchObject({
      exerciseVersion: served?.version,
      rubricVersion: served?.rubric.version,
      startedAt: NOW.toISOString(),
      endsAt: null,
    });
    const again = await anna("POST", "/v1/practice/sessions", startBody());
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
  });

  it("answers 404 to anyone but the owner", async () => {
    const { anna, other } = await twoLearners();
    const id = (await anna("POST", "/v1/practice/sessions", startBody())).json()
      .id;
    const base = `/v1/practice/sessions/${id}`;
    expect((await other("GET", base)).statusCode).toBe(404);
    expect(
      (await other("POST", `${base}/lock`, { answer: "x" })).statusCode,
    ).toBe(404);
    expect(
      (await other("POST", `${base}/finish`, { scores: {} })).statusCode,
    ).toBe(404);
    const listed = await other(
      "GET",
      "/v1/practice/sessions?trackId=dsa&exerciseId=price-pair",
    );
    expect(listed.json()).toEqual({ open: [], finished: [] });
    expect((await anna("GET", base)).statusCode).toBe(200);
  });

  it("runs a rehearsal from start to finish", async () => {
    const { anna } = await twoLearners();
    const started = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody({ ...DESIGN, mode: "rehearsal", minutes: 45 }),
    );
    expect(started.json().endsAt).toBe(
      new Date(NOW.getTime() + 45 * MINUTE).toISOString(),
    );
    const base = `/v1/practice/sessions/${started.json().id}`;
    const scores = Object.fromEntries(designCriteria().map((id) => [id, 3]));
    expect((await anna("POST", `${base}/finish`, { scores })).json().code).toBe(
      "practice_not_locked",
    );
    clock = new Date(NOW.getTime() + 30 * MINUTE);
    const answer = HTML_ATTACKS.join("\n");
    const locked = await anna("POST", `${base}/lock`, { answer });
    expect(locked.json()).toMatchObject({ answer });
    expect(
      (await anna("POST", `${base}/finish`, { scores, answer: "x" }))
        .statusCode,
    ).toBe(400);
    const finished = await anna("POST", `${base}/finish`, {
      scores,
      cause: "froze",
      activeSeconds: 1800,
    });
    expect(finished.statusCode).toBe(200);
    expect(finished.json()).toMatchObject({
      total: 3 * designCriteria().length,
      cause: "froze",
      finishedAt: clock.toISOString(),
    });
    expect((await anna("POST", `${base}/finish`, { scores })).json().code).toBe(
      "practice_finished",
    );
    const listed = await anna(
      "GET",
      `/v1/practice/sessions?trackId=${DESIGN.trackId}&exerciseId=${DESIGN.exerciseId}`,
    );
    expect(listed.json().finished).toEqual([
      expect.objectContaining({ id: started.json().id, mode: "rehearsal" }),
    ]);
  });

  it("refuses a rehearsal answer after the clock and its grace", async () => {
    const { anna } = await twoLearners();
    const id = (
      await anna(
        "POST",
        "/v1/practice/sessions",
        startBody({ ...DESIGN, mode: "rehearsal", minutes: 5 }),
      )
    ).json().id;
    clock = new Date(NOW.getTime() + 5 * MINUTE + DEADLINE_GRACE_MS + 1000);
    const late = await anna("POST", `/v1/practice/sessions/${id}/lock`, {
      answer: "late",
    });
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("practice_deadline_passed");
  });

  it("checks scores against the rubric the session started on", async () => {
    const { anna } = await twoLearners();
    const id = (
      await anna("POST", "/v1/practice/sessions", startBody(DESIGN))
    ).json().id;
    const base = `/v1/practice/sessions/${id}/finish`;
    const [first, ...rest] = designCriteria();
    const some = Object.fromEntries(rest.map((c) => [c, 4]));
    for (const scores of [some, { ...some, [first as string]: 4, extra: 2 }]) {
      const res = await anna("POST", base, { scores });
      expect(res.json().code).toBe("practice_scores_dont_match");
    }
    const all = { ...some, [first as string]: 4 };
    const done = await anna("POST", base, { scores: all, answer: "Answer" });
    expect(done.json()).toMatchObject({ passed: true, answer: "Answer" });
  });
});
