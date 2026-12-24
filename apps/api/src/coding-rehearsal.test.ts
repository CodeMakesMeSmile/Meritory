import { randomUUID } from "node:crypto";
import {
  CODING_REHEARSAL_MINUTES,
  type CodeRunResponse,
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_COST,
  MAX_PLAN,
  MAX_REHEARSAL_CODE,
  MAX_RUNS,
} from "@meritory/contracts";
import {
  CONTROL_ATTACKS,
  HTML_ATTACKS,
  SQL_ATTACKS,
} from "@meritory/security-testing";
import {
  createDatabase,
  createMarkStore,
  createMistakeStore,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  createRecordStore,
  createStampStore,
  type PracticeStore,
  type ScheduledCheck,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type { CodeRunner, RunnerAnswer } from "./code.ts";
import type { ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const MINUTE = 60 * 1000;
const NOW = new Date("2026-12-02T14:00:00Z");
const CLOCK = CODING_REHEARSAL_MINUTES * MINUTE;

const UNSEEN = {
  trackId: "sample",
  chapterId: "splitting-amounts",
  exerciseId: "share-the-bill",
};
const PRACTISED = { ...UNSEEN, exerciseId: "council-seats" };
const DESIGN = { ...UNSEEN, exerciseId: "group-trip-costs" };

const APPROACH = {
  plan: "Split in whole cents, then hand out what's left one cent at a time.",
  cost: "O(n) time, O(n) space for the shares",
};
const SELF = { approach: 2, "code-quality": 2, communication: 2 };
const DEBRIEF = { scores: SELF, lookedUp: false, explained: true };

/** 2 of 5 cases pass, which is a miss whatever the learner scores */
const MISSED: CodeRunResponse = {
  version: 3,
  status: "fail",
  tests: [
    { name: "an even split", status: "pass" },
    { name: "one person", status: "pass" },
    { name: "a leftover cent", status: "fail", message: "got [34, 33, 33]" },
    { name: "nothing to split", status: "fail", message: "got [1]" },
    { name: "more people than cents", status: "fail", message: "got []" },
  ],
};

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
let content: ServedContent;

beforeAll(async () => {
  content = await builtContent();
});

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

/** A runner that answers as told, and keeps what it was asked to run */
function fakeRunner(first: RunnerAnswer = { kind: "ok", result: MISSED }) {
  const state = { answer: first };
  const seen: { language: string; code: string; cases: unknown[] }[] = [];
  const runner: CodeRunner = {
    async run(request) {
      seen.push(request);
      return state.answer;
    },
  };
  return { runner, seen, state };
}

async function start(options: {
  practice: PracticeStore;
  stores?: Record<string, unknown>;
  codeRunner?: CodeRunner;
  sessions?: Record<string, CurrentSession>;
  now?: () => Date;
}) {
  const sessions = options.sessions ?? {
    "session=good": signedIn(randomUUID()),
  };
  const stores = options.stores ?? {};
  const store = (name: string) => (stores[name] ?? UNREACHABLE) as never;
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
    content,
    recall: store("recall"),
    practice: options.practice,
    mistakes: store("mistakes"),
    marks: UNREACHABLE as never,
    record: store("record"),
    ranks: store("ranks"),
    stamps: store("stamps"),
    codeRunner: options.codeRunner,
    now: options.now,
  });
  return app;
}

const startBody = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  ...UNSEEN,
  mode: "rehearsal",
  ...over,
});

const CODE = { language: "typescript", code: "export {}" };

describe("coding rehearsal routes refuse bad requests before the database", () => {
  const id = randomUUID();
  const base = `/v1/practice/sessions/${id}`;
  const query = new URLSearchParams(UNSEEN);
  const routes = [
    {
      method: "GET" as const,
      url: `/v1/practice/coding-rehearsal?${query}`,
    },
    { method: "POST" as const, url: `${base}/approach`, payload: APPROACH },
    { method: "POST" as const, url: `${base}/code`, payload: CODE },
    {
      method: "POST" as const,
      url: `/v1/code/rehearsals/${id}/submit`,
      payload: CODE,
    },
  ];
  const headers = { cookie: "session=good", origin: ORIGIN };

  it("answers 401 without a session", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const route of routes) {
      const res = await api.inject({ ...route, headers: { origin: ORIGIN } });
      expect(res.statusCode, route.url).toBe(401);
    }
  });

  it("refuses changes from another site", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const route of routes.filter((r) => r.method !== "GET")) {
      for (const from of [
        { origin: "https://evil.example" },
        { "sec-fetch-site": "cross-site" },
      ]) {
        const res = await api.inject({
          ...route,
          headers: { cookie: "session=good", ...from },
        });
        expect(res.statusCode, route.url).toBe(403);
      }
    }
  });

  it("refuses attack strings in every id", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const attack of SQL_ATTACKS) {
      const part = encodeURIComponent(attack);
      for (const route of [
        {
          method: "GET" as const,
          url: `/v1/practice/coding-rehearsal?${new URLSearchParams({ ...UNSEEN, exerciseId: attack })}`,
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${part}/approach`,
          payload: APPROACH,
        },
        {
          method: "POST" as const,
          url: `/v1/practice/sessions/${part}/code`,
          payload: CODE,
        },
        {
          method: "POST" as const,
          url: `/v1/code/rehearsals/${part}/submit`,
          payload: CODE,
        },
      ]) {
        const res = await api.inject({ ...route, headers });
        expect(res.statusCode, `${route.url} ${attack}`).toBe(400);
      }
    }
  });

  it("refuses an approach that's blank, too long, or holds control characters", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const payload of [
      { ...APPROACH, plan: "" },
      { ...APPROACH, plan: " \n\t " },
      { ...APPROACH, plan: "x".repeat(MAX_PLAN + 1) },
      { ...APPROACH, plan: "a\u0000b" },
      { ...APPROACH, cost: "" },
      { ...APPROACH, cost: "   " },
      { ...APPROACH, cost: "x".repeat(MAX_COST + 1) },
      ...CONTROL_ATTACKS.map((attack) => ({ ...APPROACH, cost: attack })),
      { plan: APPROACH.plan },
      { ...APPROACH, code: "export {}" },
      { ...APPROACH, plan: 7 },
    ]) {
      const res = await api.inject({
        method: "POST",
        url: `${base}/approach`,
        headers,
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload).slice(0, 80)).toBe(400);
    }
  });

  it("refuses code that's too long, a NUL, and other languages", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const payload of [
      { ...CODE, code: "x".repeat(MAX_REHEARSAL_CODE + 1) },
      { ...CODE, code: "a\u0000b" },
      { ...CODE, language: "ruby" },
      { code: "export {}" },
      { ...CODE, plan: "x" },
    ]) {
      for (const url of [`${base}/code`, `/v1/code/rehearsals/${id}/submit`]) {
        const res = await api.inject({ method: "POST", url, headers, payload });
        expect(res.statusCode, url).toBe(400);
      }
    }
  });

  it("sets the clock itself, so a coding rehearsal can't send minutes", async () => {
    const api = await start({ practice: UNREACHABLE });
    for (const minutes of [1, 30, 90]) {
      const res = await api.inject({
        method: "POST",
        url: "/v1/practice/sessions",
        headers,
        payload: startBody({ minutes }),
      });
      expect(res.statusCode).toBe(400);
    }
  });
});

describe.skipIf(!url)("coding rehearsals against Postgres", () => {
  const database = createDatabase(url ?? "");
  const store = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const mistakes = createMistakeStore(database.db);
  const marks = createMarkStore(database.db);
  const users = testUsers(database.db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  let clock = NOW;
  const after = (ms: number) => new Date(NOW.getTime() + ms);

  /** A finished session, which is what opens a chapter or solves an exercise */
  async function finished(
    userId: string,
    key: typeof UNSEEN,
    passed: boolean,
    over: { cause?: string; today?: string; next?: ScheduledCheck } = {},
  ) {
    const id = randomUUID();
    await store.start({
      id,
      userId,
      ...key,
      exerciseVersion: 1,
      kind: "coding",
      rubricId: "coding-practice",
      rubricVersion: 1,
      mode: "practice",
      startedAt: after(-60 * MINUTE),
      endsAt: null,
    });
    const done = await store.finish(
      userId,
      id,
      {
        scores: {},
        total: passed ? 14 : 8,
        max: 16,
        passed,
        ...(over.cause ? { cause: over.cause } : {}),
      },
      after(-50 * MINUTE),
      over.next ?? null,
      { today: over.today ?? "2026-12-02", uncheckable: [] },
    );
    expect(done.kind).toBe("finished");
  }

  /** Every case passing, which with a fair Debrief is a pass */
  const ALL_PASS: RunnerAnswer = {
    kind: "ok",
    result: {
      version: 3,
      status: "pass",
      tests: MISSED.tests.map(({ name }) => ({ name, status: "pass" })),
    },
  };

  async function twoLearners(runner?: CodeRunner | null) {
    const [anna, other] = [await users.create(), await users.create()];
    clock = NOW;
    const fake = fakeRunner();
    const api = await start({
      practice: store,
      stores: {
        mistakes,
        recall: createRecallStore(database.db),
        ranks: createRankStore(database.db),
        record: createRecordStore(database.db),
        stamps: createStampStore(database.db),
      },
      codeRunner: runner === null ? undefined : (runner ?? fake.runner),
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
    return {
      anna: as("anna"),
      other: as("other"),
      annaId: anna,
      otherId: other,
      fake,
    };
  }

  /** A learner with the chapter practised and a rehearsal on the clock */
  async function rehearsing(runner?: CodeRunner | null) {
    const made = await twoLearners(runner);
    await finished(made.annaId, PRACTISED, false);
    const started = await made.anna(
      "POST",
      "/v1/practice/sessions",
      startBody(),
    );
    expect(started.statusCode).toBe(201);
    const id: string = started.json().id;
    return {
      ...made,
      id,
      base: `/v1/practice/sessions/${id}`,
      submit: `/v1/code/rehearsals/${id}/submit`,
    };
  }

  const total = async (userId: string) =>
    (await marks.weekTotals(userId, [new Date(0)]))[0];

  it("opens only on an unsolved exercise in a practised chapter", async () => {
    const { anna, annaId } = await twoLearners();
    const check = `/v1/practice/coding-rehearsal?${new URLSearchParams(UNSEEN)}`;
    expect((await anna("GET", check)).json()).toEqual({
      minutes: 30,
      blocked: "chapter-not-practised",
    });
    const early = await anna("POST", "/v1/practice/sessions", startBody());
    expect(early.statusCode).toBe(409);
    expect(early.json().code).toBe("practice_rehearsal_not_open");

    await finished(annaId, PRACTISED, false);
    expect((await anna("GET", check)).json().blocked).toBeNull();

    await finished(annaId, UNSEEN, true);
    expect((await anna("GET", check)).json().blocked).toBe("solved");
    const solved = await anna("POST", "/v1/practice/sessions", startBody());
    expect(solved.statusCode).toBe(409);
    expect(solved.json().code).toBe("practice_rehearsal_not_open");
  });

  it("answers 404 for a design exercise's check", async () => {
    const { anna } = await twoLearners();
    const res = await anna(
      "GET",
      `/v1/practice/coding-rehearsal?${new URLSearchParams(DESIGN)}`,
    );
    expect(res.statusCode).toBe(404);
  });

  it("starts a 30 minute clock, and picks the open one up again", async () => {
    const { anna, annaId, other, id, base } = await rehearsing();
    const session = (await anna("GET", base)).json();
    expect(session).toMatchObject({
      mode: "rehearsal",
      startedAt: NOW.toISOString(),
      endsAt: after(CLOCK).toISOString(),
      lockedAt: null,
      answer: null,
      approach: null,
      code: null,
    });
    // Solved in practice since, which doesn't close the open rehearsal
    await finished(annaId, UNSEEN, true);
    clock = after(5 * MINUTE);
    const again = await anna("POST", "/v1/practice/sessions", startBody());
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({
      id,
      endsAt: after(CLOCK).toISOString(),
    });
    expect((await other("GET", base)).statusCode).toBe(404);
  });

  it("takes the approach once, before any code, and keeps it exactly", async () => {
    const { anna, other, base, submit } = await rehearsing();
    const early = await anna("POST", `${base}/code`, CODE);
    expect(early.statusCode).toBe(409);
    expect(early.json().code).toBe("practice_approach_needed");

    const attack = {
      plan: [...HTML_ATTACKS, ...SQL_ATTACKS].join("\n"),
      cost: `${HTML_ATTACKS[0]} ${SQL_ATTACKS[0]}`.slice(0, MAX_COST),
    };
    for (const path of ["approach", "code"]) {
      const payload = path === "approach" ? attack : CODE;
      expect((await other("POST", `${base}/${path}`, payload)).statusCode).toBe(
        404,
      );
    }
    expect((await other("POST", submit, CODE)).statusCode).toBe(404);

    const saved = await anna("POST", `${base}/approach`, attack);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ approach: attack, answer: null });
    // The same save again is a retry, and anything else is a change
    expect((await anna("POST", `${base}/approach`, attack)).statusCode).toBe(
      200,
    );
    const changed = await anna("POST", `${base}/approach`, APPROACH);
    expect(changed.statusCode).toBe(409);
    expect(changed.json().code).toBe("practice_approach_locked");

    const code = { language: "python", code: SQL_ATTACKS.join("\n") };
    expect((await anna("POST", `${base}/code`, code)).statusCode).toBe(204);
    expect((await anna("GET", base)).json()).toMatchObject({
      approach: attack,
      code: { language: "python", text: code.code },
    });
  });

  it("keeps the tests hidden while the clock runs", async () => {
    const { anna, id, base, submit, fake } = await rehearsing();
    await anna("POST", `${base}/approach`, APPROACH);
    const run = (sessionId: string) =>
      anna("POST", "/v1/code/runs", { sessionId, ...UNSEEN, ...CODE });
    const direct = await run(id);
    expect(direct.statusCode).toBe(409);
    expect(direct.json().code).toBe("practice_tests_hidden");

    // The Practice tab's own session can't show them either
    const practice = (
      await anna(
        "POST",
        "/v1/practice/sessions",
        startBody({ mode: "practice" }),
      )
    ).json().id;
    const sideways = await run(practice);
    expect(sideways.statusCode).toBe(409);
    expect(sideways.json().code).toBe("practice_tests_hidden");
    expect(fake.seen).toEqual([]);
    expect((await anna("GET", base)).json().runs).toEqual([]);

    // Once the rehearsal has locked and run, practice is its own thing again
    expect((await anna("POST", submit, CODE)).statusCode).toBe(200);
    expect((await run(practice)).statusCode).toBe(200);
    expect((await run(id)).json().code).toBe("practice_tests_hidden");
    expect((await anna("GET", base)).json().runs).toHaveLength(1);
  });

  it("runs the hidden tests once, when the learner submits", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    await anna("POST", `${base}/approach`, APPROACH);
    clock = after(10 * MINUTE);
    const code = { language: "python", code: "class Solution: pass" };
    const done = await anna("POST", submit, code);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({
      lockedAt: clock.toISOString(),
      code: { language: "python", text: code.code },
      run: { status: "fail", passed: 2, total: 5 },
      result: MISSED,
      notRun: null,
    });
    expect(fake.seen).toHaveLength(1);
    expect(fake.seen[0]).toMatchObject(code);
    expect(fake.seen[0]?.cases.length).toBeGreaterThan(0);

    // Nothing sent after the lock is kept or run
    clock = after(11 * MINUTE);
    const again = await anna("POST", submit, { ...CODE, code: "fixed" });
    expect(again.json()).toMatchObject({
      lockedAt: after(10 * MINUTE).toISOString(),
      code: { text: code.code },
      run: { passed: 2, total: 5 },
      result: null,
    });
    expect(fake.seen).toHaveLength(1);
    const draft = await anna("POST", `${base}/code`, CODE);
    expect(draft.json().code).toBe("practice_deadline_passed");
    const session = (await anna("GET", base)).json();
    expect(session.runs).toHaveLength(1);
    // The saved run carries no runner messages
    expect(session.runs[0].tests[2]).toEqual({
      name: "a leftover cent",
      status: "fail",
    });
    expect(session.code.text).toBe(code.code);
  });

  it("takes the code at time up when it comes within the grace", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    await anna("POST", `${base}/approach`, APPROACH);
    clock = after(CLOCK + DEADLINE_GRACE_MS - 1000);
    const done = await anna("POST", submit, CODE);
    expect(done.json()).toMatchObject({
      lockedAt: after(CLOCK).toISOString(),
      code: { text: CODE.code },
      run: { total: 5 },
    });
    expect(fake.seen[0]?.code).toBe(CODE.code);
  });

  it("locks at time up on the last code the server had in time", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    await anna("POST", `${base}/approach`, APPROACH);
    clock = after(CLOCK - MINUTE);
    const drafted = { language: "python", code: "in time" };
    expect((await anna("POST", `${base}/code`, drafted)).statusCode).toBe(204);
    clock = after(CLOCK + DEADLINE_GRACE_MS + 1000);
    const late = await anna("POST", `${base}/code`, CODE);
    expect(late.json().code).toBe("practice_deadline_passed");

    const done = await anna("POST", submit, {
      ...CODE,
      code: "after the bell",
    });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({
      lockedAt: after(CLOCK).toISOString(),
      code: { language: "python", text: "in time" },
      run: { total: 5 },
    });
    expect(fake.seen).toHaveLength(1);
    expect(fake.seen[0]).toMatchObject(drafted);
  });

  it("takes an approach sent within the grace", async () => {
    const { anna, base } = await rehearsing();
    clock = after(CLOCK + 1000);
    const saved = await anna("POST", `${base}/approach`, APPROACH);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().approach).toEqual(APPROACH);
  });

  it("runs on nothing when the editor never opened", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    clock = after(CLOCK + DEADLINE_GRACE_MS + 1000);
    const refused = await anna("POST", `${base}/approach`, APPROACH);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe("practice_deadline_passed");
    const done = await anna("POST", submit, CODE);
    expect(done.json()).toMatchObject({
      lockedAt: after(CLOCK).toISOString(),
      code: { text: "" },
      run: { total: 5 },
    });
    expect(fake.seen.map((request) => request.code)).toEqual([""]);
    expect((await anna("GET", base)).json().approach).toBeNull();
  });

  it("refuses a submit with no approach while there's time, and locks nothing", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    for (const at of [5 * MINUTE, CLOCK - 1]) {
      clock = after(at);
      const early = await anna("POST", submit, CODE);
      expect(early.statusCode).toBe(409);
      expect(early.json().code).toBe("practice_approach_needed");
    }
    expect(fake.seen).toEqual([]);
    expect((await anna("GET", base)).json()).toMatchObject({
      approach: null,
      code: null,
      lockedAt: null,
      runs: [],
    });
    // The approach can still come, and then the code counts
    const saved = await anna("POST", `${base}/approach`, APPROACH);
    expect(saved.statusCode).toBe(200);
    const done = await anna("POST", submit, CODE);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({
      lockedAt: clock.toISOString(),
      code: { text: CODE.code },
      run: { total: 5 },
    });
    expect(fake.seen.map((request) => request.code)).toEqual([CODE.code]);
  });

  it("locks with no code from the deadline on, when the approach never came", async () => {
    // At the deadline, and inside the grace
    for (const late of [0, 1000]) {
      const { anna, base, submit, fake } = await rehearsing();
      clock = after(CLOCK + late);
      const done = await anna("POST", submit, CODE);
      expect(done.statusCode).toBe(200);
      expect(done.json()).toMatchObject({
        lockedAt: after(CLOCK).toISOString(),
        code: { text: "" },
        run: { total: 5 },
      });
      expect(fake.seen.map((request) => request.code)).toEqual([""]);
      expect((await anna("GET", base)).json().approach).toBeNull();
    }
  });

  it("says when the tests couldn't run, and runs the locked code on a retry", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    await anna("POST", `${base}/approach`, APPROACH);
    clock = after(20 * MINUTE);
    for (const [answer, reason] of [
      [{ kind: "offline" }, "runner_offline"],
      [{ kind: "busy" }, "runner_busy"],
      [{ kind: "failed" }, "runner_failed"],
    ] as const) {
      fake.state.answer = answer;
      const res = await anna("POST", submit, CODE);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        lockedAt: after(20 * MINUTE).toISOString(),
        run: null,
        result: null,
        notRun: reason,
      });
    }
    const unfinished = await anna("POST", `${base}/finish`, {
      ...DEBRIEF,
      cause: "froze",
    });
    expect(unfinished.statusCode).toBe(409);
    expect(unfinished.json().code).toBe("practice_no_run");

    fake.state.answer = { kind: "ok", result: MISSED };
    clock = after(25 * MINUTE);
    const retried = await anna("POST", submit, { ...CODE, code: "changed" });
    expect(retried.json()).toMatchObject({
      lockedAt: after(20 * MINUTE).toISOString(),
      code: { text: CODE.code },
      run: { total: 5 },
      notRun: null,
    });
    expect(fake.seen.map((request) => request.code)).toEqual(
      new Array(4).fill(CODE.code),
    );
  });

  it("won't start without a runner, since the hidden tests could never run", async () => {
    const { anna, annaId } = await twoLearners(null);
    const check = `/v1/practice/coding-rehearsal?${new URLSearchParams(UNSEEN)}`;
    // The learner's own reasons come first
    expect((await anna("GET", check)).json().blocked).toBe(
      "chapter-not-practised",
    );
    await finished(annaId, PRACTISED, false);
    expect((await anna("GET", check)).json()).toEqual({
      minutes: 30,
      blocked: "runner-offline",
    });
    const refused = await anna("POST", "/v1/practice/sessions", startBody());
    expect(refused.statusCode).toBe(503);
    expect(refused.json().code).toBe("runner_offline");
    const { trackId, exerciseId } = UNSEEN;
    const listed = await anna(
      "GET",
      `/v1/practice/sessions?${new URLSearchParams({ trackId, exerciseId })}`,
    );
    expect(listed.json()).toEqual({ open: [], finished: [] });

    await finished(annaId, UNSEEN, true);
    expect((await anna("GET", check)).json().blocked).toBe("solved");
    const solved = await anna("POST", "/v1/practice/sessions", startBody());
    expect(solved.statusCode).toBe(409);
    expect(solved.json().code).toBe("practice_rehearsal_not_open");
  });

  it("picks up an open rehearsal with no runner, and says the tests couldn't run", async () => {
    const { anna, annaId } = await twoLearners(null);
    await finished(annaId, PRACTISED, false);
    // Started while a runner was set up, which this server no longer has
    const id = randomUUID();
    const made = await store.start({
      id,
      userId: annaId,
      ...UNSEEN,
      exerciseVersion: 1,
      kind: "coding",
      rubricId: "coding-practice",
      rubricVersion: 1,
      mode: "rehearsal",
      startedAt: NOW,
      endsAt: after(CLOCK),
    });
    expect(made.kind).toBe("started");
    const check = `/v1/practice/coding-rehearsal?${new URLSearchParams(UNSEEN)}`;
    expect((await anna("GET", check)).json().blocked).toBeNull();
    const again = await anna("POST", "/v1/practice/sessions", startBody());
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(id);

    const base = `/v1/practice/sessions/${id}`;
    await anna("POST", `${base}/approach`, APPROACH);
    const res = await anna("POST", `/v1/code/rehearsals/${id}/submit`, CODE);
    expect(res.json()).toMatchObject({ run: null, notRun: "runner_offline" });
    expect((await anna("GET", base)).json().lockedAt).not.toBeNull();
  });

  it("never runs the tests twice at once", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const { anna, base, submit } = await rehearsing({
      async run() {
        calls += 1;
        await held;
        return { kind: "ok", result: MISSED };
      },
    });
    await anna("POST", `${base}/approach`, APPROACH);
    const first = anna("POST", submit, CODE);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = await anna("POST", submit, CODE);
    expect(second.json()).toMatchObject({
      run: null,
      notRun: "run_in_progress",
    });
    release();
    expect((await first).json().run).toMatchObject({ total: 5 });
    expect((await anna("POST", submit, CODE)).json().result).toBeNull();
    expect(calls).toBe(1);
    expect((await anna("GET", base)).json().runs).toHaveLength(1);
  });

  it("refuses code and an approach too long to keep together", async () => {
    const { anna, base, submit, fake } = await rehearsing();
    // Quotes double when kept, so both fit their own limits and not the answer's
    const plan = '"'.repeat(MAX_PLAN);
    await anna("POST", `${base}/approach`, { ...APPROACH, plan });
    const code = { ...CODE, code: '"'.repeat(MAX_REHEARSAL_CODE) };
    for (const url of [`${base}/code`, submit]) {
      const res = await anna("POST", url, code);
      expect(res.statusCode, url).toBe(413);
      expect(res.json().code).toBe("code_too_large");
    }
    expect(fake.seen).toEqual([]);
    expect((await anna("GET", base)).json().lockedAt).toBeNull();
  });

  it("keeps written and coding rehearsals on their own routes", async () => {
    const { anna, base, submit } = await rehearsing();
    for (const path of ["lock", "draft"]) {
      const res = await anna("POST", `${base}/${path}`, { answer: "x" });
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("practice_coding_rehearsal");
    }
    expect(submit).toContain("/v1/code/rehearsals/");
    const written = (
      await anna(
        "POST",
        "/v1/practice/sessions",
        startBody({ ...DESIGN, minutes: 45 }),
      )
    ).json().id;
    const practice = (
      await anna(
        "POST",
        "/v1/practice/sessions",
        startBody({ ...PRACTISED, mode: "practice" }),
      )
    ).json().id;
    for (const id of [written, practice]) {
      for (const [url, payload] of [
        [`/v1/practice/sessions/${id}/approach`, APPROACH],
        [`/v1/practice/sessions/${id}/code`, CODE],
        [`/v1/code/rehearsals/${id}/submit`, CODE],
      ] as const) {
        const res = await anna("POST", url, payload);
        expect(res.statusCode, url).toBe(409);
        expect(res.json().code).toBe("practice_not_coding_rehearsal");
      }
    }
  });

  it("earns nothing for its run, and the usual marks for its first Debrief", async () => {
    const { anna, annaId, base, submit } = await rehearsing();
    // The practice Debrief that opened the chapter
    const before = await total(annaId);
    await anna("POST", `${base}/approach`, APPROACH);
    await anna("POST", submit, CODE);
    expect(await total(annaId)).toBe(before);

    const done = await anna("POST", `${base}/finish`, {
      ...DEBRIEF,
      cause: "froze",
    });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({
      mode: "rehearsal",
      scores: { ...SELF, correctness: 1 },
      passed: false,
      cause: "froze",
      approach: APPROACH,
      answer: null,
    });
    expect(await total(annaId)).toBe((before ?? 0) + 5);

    // A second rehearsal on the exercise is another Debrief on it, which earns nothing
    const next = (
      await anna("POST", "/v1/practice/sessions", startBody())
    ).json().id;
    await anna("POST", `/v1/practice/sessions/${next}/approach`, APPROACH);
    await anna("POST", `/v1/code/rehearsals/${next}/submit`, CODE);
    const second = await anna("POST", `/v1/practice/sessions/${next}/finish`, {
      ...DEBRIEF,
      cause: "froze",
    });
    expect(second.statusCode).toBe(200);
    expect(await total(annaId)).toBe((before ?? 0) + 5);
  });

  it("makes a mistake of not knowing it, and none of freezing", async () => {
    const froze = await rehearsing();
    await froze.anna("POST", `${froze.base}/approach`, APPROACH);
    await froze.anna("POST", froze.submit, CODE);
    const calm = await froze.anna("POST", `${froze.base}/finish`, {
      ...DEBRIEF,
      cause: "froze",
    });
    expect(calm.statusCode).toBe(200);
    expect(await mistakes.open(froze.annaId)).toEqual([]);

    const gap = await rehearsing();
    await gap.anna("POST", `${gap.base}/approach`, APPROACH);
    await gap.anna("POST", gap.submit, CODE);
    const noLine = await gap.anna("POST", `${gap.base}/finish`, {
      ...DEBRIEF,
      cause: "unknown-approach",
    });
    expect(noLine.json().code).toBe("practice_line_needed");
    const known = await gap.anna("POST", `${gap.base}/finish`, {
      ...DEBRIEF,
      cause: "unknown-approach",
      lesson: "Hand out the leftover cents one at a time",
    });
    expect(known.statusCode).toBe(200);
    expect(await mistakes.open(gap.annaId)).toEqual([
      expect.objectContaining({
        ...UNSEEN,
        cause: "unknown-approach",
        line: "Hand out the leftover cents one at a time",
        step: "recall-1",
      }),
    ]);
  });

  it("needs a cause only on a miss, and a pass leaves no mistake", async () => {
    const { anna, annaId, base, submit, fake } = await rehearsing();
    fake.state.answer = ALL_PASS;
    await anna("POST", `${base}/approach`, APPROACH);
    await anna("POST", submit, CODE);
    const scores = { approach: 3, "code-quality": 3, communication: 3 };
    const passed = await anna("POST", `${base}/finish`, { ...DEBRIEF, scores });
    expect(passed.json()).toMatchObject({
      passed: true,
      scores: { ...scores, correctness: 4 },
    });
    expect(await mistakes.open(annaId)).toEqual([]);
  });

  it("leaves a transfer check on its exercise due for a practice session", async () => {
    const { anna, annaId } = await twoLearners();
    // A Debrief on the sibling set this check, and its day has come
    const dueOn = "2026-11-30";
    await finished(annaId, PRACTISED, false, { next: { ...UNSEEN, dueOn } });
    const checks = "/v1/practice/transfer-checks";
    const due = [expect.objectContaining({ ...UNSEEN, dueOn })];
    expect((await anna("GET", checks)).json().checks).toEqual(due);

    const started = await anna("POST", "/v1/practice/sessions", startBody());
    expect(started.statusCode).toBe(201);
    expect(started.json().checkFor).toBeNull();
    const id: string = started.json().id;
    const base = `/v1/practice/sessions/${id}`;
    // Picked up again, it still isn't the check
    const again = await anna("POST", "/v1/practice/sessions", startBody());
    expect(again.json()).toMatchObject({ id, checkFor: null });
    await anna("POST", `${base}/approach`, APPROACH);
    await anna("POST", `/v1/code/rehearsals/${id}/submit`, CODE);
    const done = await anna("POST", `${base}/finish`, {
      ...DEBRIEF,
      cause: "froze",
    });
    expect(done.statusCode).toBe(200);
    expect(done.json().checkFor).toBeNull();
    expect((await anna("GET", checks)).json().checks).toEqual(due);

    // The next practice session on the exercise is the check
    const practice = await anna(
      "POST",
      "/v1/practice/sessions",
      startBody({ mode: "practice" }),
    );
    expect(practice.statusCode).toBe(201);
    expect(practice.json().checkFor).toMatchObject(PRACTISED);
  });

  it("leaves a mistake open when it passes on the mistake's check, with no mark for it", async () => {
    const { anna, annaId, fake } = await twoLearners();
    // Missed in practice and recalled twice, so its check is due on the sibling
    await finished(annaId, PRACTISED, false, {
      cause: "unknown-approach",
      today: "2026-11-20",
    });
    const mistakeId = (await mistakes.open(annaId))[0]?.id as string;
    for (const [step, today] of [
      ["recall-1", "2026-11-21"],
      ["recall-2", "2026-11-23"],
    ] as const) {
      const recalled = await mistakes.recall(
        annaId,
        mistakeId,
        { id: randomUUID(), step, recalled: true },
        today,
        NOW,
        true,
      );
      expect(recalled.kind).toBe("saved");
    }
    const waiting = { id: mistakeId, step: "check", dueOn: "2026-11-27" };
    expect(await mistakes.open(annaId)).toMatchObject([waiting]);
    const checks = "/v1/practice/transfer-checks";
    expect((await anna("GET", checks)).json().checks).toEqual([
      expect.objectContaining({ id: mistakeId, ...UNSEEN }),
    ]);
    const before = await total(annaId);

    fake.state.answer = ALL_PASS;
    const started = await anna("POST", "/v1/practice/sessions", startBody());
    expect(started.statusCode).toBe(201);
    expect(started.json().checkFor).toBeNull();
    const id: string = started.json().id;
    const base = `/v1/practice/sessions/${id}`;
    await anna("POST", `${base}/approach`, APPROACH);
    await anna("POST", `/v1/code/rehearsals/${id}/submit`, CODE);
    const passed = await anna("POST", `${base}/finish`, {
      ...DEBRIEF,
      scores: { approach: 3, "code-quality": 3, communication: 3 },
    });
    expect(passed.statusCode).toBe(200);
    expect(passed.json()).toMatchObject({ passed: true, checkFor: null });

    expect(await mistakes.open(annaId)).toMatchObject([waiting]);
    // 5 for the first Debrief on the exercise, and none for correcting the mistake
    expect(await total(annaId)).toBe((before ?? 0) + 5);
    expect((await anna("GET", checks)).json().checks).toEqual([
      expect.objectContaining({ id: mistakeId }),
    ]);
  });
});
