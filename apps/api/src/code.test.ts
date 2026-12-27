import { randomUUID } from "node:crypto";
import { MAX_RUNS } from "@meritory/contracts";
import { SQL_ATTACKS } from "@meritory/security-testing";
import type {
  NewRun,
  PracticeStore,
  RecallStore,
  StoredPracticeSession,
} from "@meritory/server";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import {
  CODE_RUN_LIMIT,
  type CodeRunner,
  createCodeRunner,
  type RunnerAnswer,
} from "./code.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const ORIGIN = "https://meritory.test";
const URL = "/v1/code/runs";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const UNREACHABLE = new Proxy({} as RecallStore, {
  get: () => () => {
    throw new Error("A code run reached the recall store");
  },
});

const SIGNED_IN: CurrentSession = {
  user: { id: randomUUID(), name: "Anna", email: "anna@example.com" },
  sessionId: randomUUID(),
  fresh: true,
};

const PASSED = { version: 3 as const, status: "pass" as const, tests: [] };

const SESSION_ID = randomUUID();

const OPEN: StoredPracticeSession = {
  id: SESSION_ID,
  trackId: "sample",
  chapterId: "splitting-amounts",
  exerciseId: "share-the-bill",
  exerciseVersion: 1,
  kind: "coding",
  rubricId: "coding-practice",
  rubricVersion: 1,
  mode: "practice",
  mixed: false,
  startedAt: new Date(),
  endsAt: null,
  lockedAt: null,
  finishedAt: null,
  activeSeconds: null,
  firstPassSeconds: null,
  checkFor: null,
  checkForCard: null,
  setCheck: null,
  answer: null,
  total: null,
  max: null,
  passed: null,
  cause: null,
  mistakeId: null,
  lesson: null,
  lookedUp: null,
  explained: null,
  scores: {},
  runs: [],
};

/** The signed-in learner's one session, and the runs saved to it */
function practiceStore(
  session: StoredPracticeSession = OPEN,
  marked = false,
  rehearsal: { id: string; running: boolean } | null = null,
) {
  const saved: NewRun[] = [];
  const store = {
    async session(userId: string, id: string) {
      return userId === SIGNED_IN.user.id && id === session.id ? session : null;
    },
    async openRehearsal() {
      return rehearsal;
    },
    async addRun(_userId: string, _id: string, run: NewRun) {
      saved.push(run);
      return {
        kind: "saved" as const,
        run: {
          id: randomUUID(),
          language: run.language,
          status: run.status,
          passed: 0,
          total: run.tests.length,
          tests: run.tests,
          durationMs: run.durationMs,
          ranAt: run.ranAt,
        },
        marked,
      };
    },
  } as unknown as PracticeStore;
  return { store, saved };
}

async function start(
  codeRunner?: CodeRunner,
  practice: PracticeStore = practiceStore().store,
  stores: { record?: unknown; stamps?: unknown } = {},
) {
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      headers.get("cookie") === "session=good" ? SIGNED_IN : null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: await builtContent(),
    recall: UNREACHABLE,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: (stores.record ?? UNREACHABLE) as never,
    ranks: UNREACHABLE as never,
    stamps: (stores.stamps ?? UNREACHABLE) as never,
    practice,
    codeRunner,
  });
  return app;
}

const body = (over: Record<string, unknown> = {}) => ({
  sessionId: SESSION_ID,
  trackId: "sample",
  chapterId: "splitting-amounts",
  exerciseId: "share-the-bill",
  language: "python",
  code: "class Solution: pass",
  ...over,
});

const post = (
  api: NonNullable<typeof app>,
  payload: unknown,
  cookie = "session=good",
) =>
  api.inject({
    method: "POST",
    url: URL,
    headers: { cookie, origin: ORIGIN },
    payload: payload as object,
  });

function runner(answer: RunnerAnswer, seen: unknown[] = []): CodeRunner {
  return {
    async run(request) {
      seen.push(request);
      return answer;
    },
  };
}

describe("code runs", () => {
  it("sends the exercise's signature and cases to the runner", async () => {
    const seen: { signature: { function: string }; cases: unknown[] }[] = [];
    const api = await start(runner({ kind: "ok", result: PASSED }, seen));
    const res = await post(api, body());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject(PASSED);
    expect(seen[0]?.signature.function).toBe("shareBill");
    expect(seen[0]?.cases.length).toBeGreaterThan(0);
  });

  it("needs a session", async () => {
    const api = await start(runner({ kind: "ok", result: PASSED }));
    expect((await post(api, body(), "")).statusCode).toBe(401);
  });

  it("refuses an unknown exercise, a design exercise, and bad bodies", async () => {
    const api = await start(runner({ kind: "ok", result: PASSED }));
    expect((await post(api, body({ exerciseId: "nope" }))).statusCode).toBe(
      404,
    );
    const design = await post(
      api,
      body({
        trackId: "sample",
        chapterId: "splitting-amounts",
        exerciseId: "group-trip-costs",
      }),
    );
    expect(design.statusCode).toBe(404);
    expect((await post(api, body({ language: "ruby" }))).statusCode).toBe(400);
    expect(
      (await post(api, body({ code: "x".repeat(65537) }))).statusCode,
    ).toBe(400);
    expect((await post(api, { ...body(), extra: 1 })).statusCode).toBe(400);
    for (const attack of SQL_ATTACKS) {
      expect((await post(api, body({ exerciseId: attack }))).statusCode).toBe(
        400,
      );
    }
  });

  // Two bytes a letter, so it's under the length cap but over the runner's
  it("refuses code over 64 KB in bytes before it reaches the runner", async () => {
    const seen: unknown[] = [];
    const api = await start(runner({ kind: "ok", result: PASSED }, seen));
    const res = await post(api, body({ code: "é".repeat(40000) }));
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({
      code: "code_too_large",
      message: "Your code is over 64 KB. Shorten it, then run it again.",
    });
    expect(seen).toEqual([]);
  });

  it("says plainly when the runner isn't set up or isn't running", async () => {
    for (const api of [
      await start(),
      await start(runner({ kind: "offline" })),
    ]) {
      const res = await post(api, body());
      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe("runner_offline");
      await api.close();
    }
    app = undefined;
  });

  it("passes on a busy runner and a failed run", async () => {
    let api = await start(runner({ kind: "busy" }));
    expect((await post(api, body())).json().code).toBe("runner_busy");
    await api.close();
    api = await start(runner({ kind: "failed" }));
    const failed = await post(api, body());
    expect(failed.statusCode).toBe(502);
    expect(failed.json().code).toBe("runner_failed");
  });

  it("lets each user have one run going at a time", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = await start({
      async run() {
        await held;
        return { kind: "ok", result: PASSED };
      },
    });
    const first = post(api, body());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await post(api, body());
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({
      code: "run_in_progress",
      message: "A run is still going. Wait for it to finish.",
    });
    release();
    expect((await first).statusCode).toBe(200);
    expect((await post(api, body())).statusCode).toBe(200);
  });

  it("frees the user's run when the runner throws", async () => {
    let calls = 0;
    const api = await start({
      async run() {
        calls += 1;
        if (calls === 1) throw new Error("down");
        return { kind: "ok", result: PASSED };
      },
    });
    expect((await post(api, body())).statusCode).toBe(500);
    expect((await post(api, body())).statusCode).toBe(200);
  });

  it("limits how often each user can run code", async () => {
    const api = await start(runner({ kind: "ok", result: PASSED }));
    for (let i = 0; i < CODE_RUN_LIMIT; i++) {
      expect((await post(api, body())).statusCode).toBe(200);
    }
    expect((await post(api, body())).statusCode).toBe(429);
  });
});

describe("saved runs", () => {
  const RESULT = {
    version: 3 as const,
    status: "fail" as const,
    tests: [
      { name: "splits the bill", status: "pass" as const },
      { name: "no leftover", status: "fail" as const, message: "got [0, 1]" },
    ],
  };

  it("saves the run and its code to the session, without runner messages", async () => {
    const practice = practiceStore();
    const api = await start(
      runner({ kind: "ok", result: RESULT }),
      practice.store,
    );
    const res = await post(api, body());
    expect(res.statusCode).toBe(200);
    expect(res.json().run).toMatchObject({ total: 2 });
    expect(practice.saved).toEqual([
      expect.objectContaining({
        language: "python",
        status: "fail",
        code: "class Solution: pass",
        tests: [
          { name: "splits the bill", status: "pass" },
          { name: "no leftover", status: "fail" },
        ],
      }),
    ]);
  });

  it("awards stamps only after a run that earned a mark", async () => {
    const awarded: string[] = [];
    const record = {
      async inputs() {
        return {
          practiceTimes: [],
          past: [],
          current: { timeZone: "UTC", startHour: 4, goal: 3 },
          awayWeeks: [],
        };
      },
    };
    const stamps = {
      async addFirstEntry(userId: string) {
        awarded.push(userId);
        return true;
      },
      async add() {
        return 0;
      },
    };
    const api = await start(
      runner({ kind: "ok", result: RESULT }),
      practiceStore(OPEN, true).store,
      { record, stamps },
    );
    expect((await post(api, body())).statusCode).toBe(200);
    expect(awarded).toEqual([SIGNED_IN.user.id]);
  });

  it("won't run without the learner's own session for this exercise", async () => {
    const seen: unknown[] = [];
    const api = await start(runner({ kind: "ok", result: PASSED }, seen));
    expect(
      (await post(api, body({ sessionId: randomUUID() }))).statusCode,
    ).toBe(404);
    const other = await post(api, body({ exerciseId: "council-seats" }));
    expect(other.statusCode).toBe(404);
    expect((await post(api, body({ sessionId: "nope" }))).statusCode).toBe(400);
    expect(seen).toEqual([]);
  });

  it("won't run in a finished or full session", async () => {
    const seen: unknown[] = [];
    let api = await start(
      runner({ kind: "ok", result: PASSED }, seen),
      practiceStore({ ...OPEN, finishedAt: new Date() }).store,
    );
    const finished = await post(api, body());
    expect(finished.statusCode).toBe(409);
    expect(finished.json().code).toBe("practice_finished");
    await api.close();
    api = await start(
      runner({ kind: "ok", result: PASSED }, seen),
      practiceStore({
        ...OPEN,
        runs: new Array(MAX_RUNS).fill(null),
      }).store,
    );
    const full = await post(api, body());
    expect(full.statusCode).toBe(409);
    expect(full.json().code).toBe("practice_run_limit");
    expect(seen).toEqual([]);
  });

  it("keeps a rehearsal's tests hidden from every run", async () => {
    const seen: unknown[] = [];
    const timed = {
      ...OPEN,
      mode: "rehearsal" as const,
      endsAt: new Date(Date.now() + 60_000),
    };
    const running = { id: randomUUID(), running: true };
    for (const practice of [
      // The rehearsal's own session
      practiceStore(timed),
      // A practice session on the exercise while its rehearsal is on the clock
      practiceStore(OPEN, false, running),
    ]) {
      const api = await start(
        runner({ kind: "ok", result: PASSED }, seen),
        practice.store,
      );
      const res = await post(api, body());
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("practice_tests_hidden");
      expect(practice.saved).toEqual([]);
      await api.close();
    }
    expect(seen).toEqual([]);
    // Once the rehearsal has locked, practice runs again
    const api = await start(
      runner({ kind: "ok", result: PASSED }, seen),
      practiceStore(OPEN, false, { ...running, running: false }).store,
    );
    expect((await post(api, body())).statusCode).toBe(200);
  });
});

describe("createCodeRunner", () => {
  const request = {
    language: "python" as const,
    code: "",
    signature: {},
    cases: [],
  };

  it("sends the token and reads the result", async () => {
    const calls: [string, RequestInit][] = [];
    const client = createCodeRunner({
      url: "http://localhost:4100",
      token: "secret",
      fetch: (async (url: string, init: RequestInit) => {
        calls.push([url, init]);
        return new Response(JSON.stringify(PASSED), { status: 200 });
      }) as typeof fetch,
    });
    expect(await client.run(request)).toEqual({ kind: "ok", result: PASSED });
    expect(calls[0]?.[0]).toBe("http://localhost:4100/runs");
    expect(
      (calls[0]?.[1]?.headers as Record<string, string> | undefined)
        ?.authorization,
    ).toBe("Bearer secret");
  });

  it("names a refused connection offline and a 429 busy", async () => {
    const refused = createCodeRunner({
      url: "http://localhost:4100",
      token: "t",
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    });
    expect(await refused.run(request)).toEqual({ kind: "offline" });
    const busy = createCodeRunner({
      url: "http://localhost:4100",
      token: "t",
      fetch: (async () => new Response("{}", { status: 429 })) as typeof fetch,
    });
    expect(await busy.run(request)).toEqual({ kind: "busy" });
  });
});
