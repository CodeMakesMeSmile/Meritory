import { randomUUID } from "node:crypto";
import {
  DEADLINE_GRACE_MS,
  LISTED_SESSIONS,
  MAX_RUNS,
  PRACTICE_ERRORS,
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
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type {
  ServedChapter,
  ServedContent,
  ServedExercise,
} from "./content.ts";
import { mixedPool, pickMixed } from "./mixed.ts";
import type { CurrentSession } from "./session.ts";
import { builtContent } from "./test-content.ts";

const exercise = (id: string): ServedExercise => ({
  id,
  title: id,
  kind: "coding",
  difficulty: "easy",
  sibling: id,
  version: 1,
  requires: [],
  rubric: {
    id: "coding-practice",
    version: 1,
    criteria: [],
    pass: { total: 0, lowest: 0 },
  },
});

const chapter = (
  chapterId: string,
  confusedWith: string[],
  exercises: string[],
): ServedChapter => ({
  trackId: "dsa",
  chapterId,
  confusedWith,
  cards: [],
  exercises: exercises.map(exercise),
});

// Hashing and pointers look alike, and so do pointers and windows
const CHAPTERS = [
  chapter("hashing", ["pointers"], ["h1", "h2"]),
  chapter("pointers", ["hashing", "windows"], ["p1", "p2"]),
  chapter("windows", ["pointers"], ["w1"]),
  chapter("graphs", [], ["g1"]),
];

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 20));

const done = (
  chapterId: string,
  exerciseId: string,
  over: { mixed?: boolean; passed?: boolean | null; on?: number } = {},
) => ({
  trackId: "dsa",
  chapterId,
  exerciseId,
  mixed: over.mixed ?? false,
  passed: over.passed === undefined ? true : over.passed,
  finishedAt: day(over.on ?? 1),
});

const chapters = (pool: ReturnType<typeof mixedPool>) =>
  pool.map(({ chapter, lookAlike }) => [
    chapter.chapterId,
    lookAlike.chapterId,
  ]);

describe("mixedPool", () => {
  it("needs a pass outside mixed practice in a chapter and in a look-alike", () => {
    expect(mixedPool(CHAPTERS, [done("hashing", "h1")])).toEqual([]);
    expect(
      chapters(
        mixedPool(CHAPTERS, [done("hashing", "h1"), done("pointers", "p1")]),
      ),
    ).toEqual([
      ["hashing", "pointers"],
      ["pointers", "hashing"],
    ]);
  });

  it("doesn't count a miss, or a pass in mixed practice, as joining", () => {
    expect(
      mixedPool(CHAPTERS, [
        done("hashing", "h1"),
        done("pointers", "p1", { passed: false }),
        done("pointers", "p2", { mixed: true }),
        done("pointers", "p2", { passed: null }),
      ]),
    ).toEqual([]);
  });

  it("leaves out a joined chapter with no look-alikes", () => {
    expect(
      chapters(
        mixedPool(CHAPTERS, [
          done("graphs", "g1"),
          done("windows", "w1"),
          done("pointers", "p1"),
        ]),
      ),
    ).toEqual([
      ["pointers", "windows"],
      ["windows", "pointers"],
    ]);
  });
});

const JOINED = [done("hashing", "h1"), done("pointers", "p1")];
const NOW = new Date("2026-12-24T12:00:00Z");

/** A decision scenario whose one fact was last checked on this day */
const scenario = (id: string, checkedOn: string): ServedExercise => ({
  ...exercise(id),
  kind: "design",
  brief: {
    patterns: [{ id: "lend-a-tool" }],
    facts: ["page-limit"],
    known: [{ id: "page-limit", checkedOn }],
  },
});

describe("pickMixed", () => {
  it("serves nothing until two look-alikes have joined", () => {
    expect(pickMixed(CHAPTERS, [done("hashing", "h1")], [], NOW)).toBeNull();
  });

  it("serves an unsolved exercise, in content order at first", () => {
    expect(pickMixed(CHAPTERS, JOINED, [], NOW)).toEqual({
      trackId: "dsa",
      chapterId: "hashing",
      exerciseId: "h2",
      lookAlike: { trackId: "dsa", chapterId: "pointers" },
    });
  });

  it("switches to the chapter mixed practice used longest ago", () => {
    const after = [...JOINED, done("hashing", "h2", { mixed: true, on: 3 })];
    expect(pickMixed(CHAPTERS, after, [], NOW)?.exerciseId).toBe("p2");
    const missed = [
      ...JOINED,
      done("pointers", "p2", { mixed: true, passed: false, on: 4 }),
      done("hashing", "h1", { mixed: true, on: 2 }),
    ];
    // A miss still counts as using the chapter, and p2 is still unsolved
    expect(pickMixed(CHAPTERS, missed, [], NOW)?.exerciseId).toBe("h2");
  });

  it("serves the exercise solved longest ago once every one is solved", () => {
    const all = [
      done("hashing", "h1", { on: 5 }),
      done("hashing", "h2", { on: 2 }),
      done("pointers", "p1", { on: 6 }),
      done("pointers", "p2", { on: 4 }),
      // Solved again since, so it isn't the oldest any more
      done("hashing", "h2", { mixed: true, on: 7 }),
    ];
    expect(pickMixed(CHAPTERS, all, [], NOW)?.exerciseId).toBe("p2");
  });

  it("resumes an open mixed session while its chapter is still served", () => {
    const open = [{ trackId: "dsa", chapterId: "pointers", exerciseId: "p2" }];
    expect(pickMixed(CHAPTERS, JOINED, open, NOW)).toEqual({
      trackId: "dsa",
      chapterId: "pointers",
      exerciseId: "p2",
      lookAlike: { trackId: "dsa", chapterId: "hashing" },
    });
    const gone = [{ trackId: "dsa", chapterId: "graphs", exerciseId: "g1" }];
    expect(pickMixed(CHAPTERS, JOINED, gone, NOW)?.exerciseId).toBe("h2");
  });
});

describe("pickMixed with decision scenarios", () => {
  const FRESH = "2026-12-01";
  const OVERDUE = "2026-05-01";
  const withScenarios = (hashing: ServedExercise[]): ServedChapter[] => [
    { ...chapter("hashing", ["pointers"], []), exercises: hashing },
    chapter("pointers", ["hashing"], ["p1"]),
  ];
  const joined = [done("hashing", "h1"), done("pointers", "p1")];

  it("serves a scenario whose facts are fresh", () => {
    const chapters = withScenarios([exercise("h1"), scenario("s1", FRESH)]);
    expect(pickMixed(chapters, joined, [], NOW)?.exerciseId).toBe("s1");
  });

  it("passes over a paused scenario for the next unsolved exercise", () => {
    const chapters = withScenarios([
      exercise("h1"),
      scenario("s1", OVERDUE),
      scenario("s2", FRESH),
    ]);
    expect(pickMixed(chapters, joined, [], NOW)?.exerciseId).toBe("s2");
  });

  it("doesn't resume an open session on a scenario that has paused since", () => {
    const chapters = withScenarios([exercise("h1"), scenario("s1", OVERDUE)]);
    const open = [{ trackId: "dsa", chapterId: "hashing", exerciseId: "s1" }];
    // Every hashing exercise left is solved, so the oldest solve is served
    expect(pickMixed(chapters, joined, open, NOW)?.exerciseId).not.toBe("s1");
  });

  it("serves nothing when the only exercises left are paused", () => {
    const chapters: ServedChapter[] = [
      {
        ...chapter("hashing", ["pointers"], []),
        exercises: [scenario("s1", OVERDUE)],
      },
      {
        ...chapter("pointers", ["hashing"], []),
        exercises: [scenario("s2", OVERDUE)],
      },
    ];
    const both = [done("hashing", "s1"), done("pointers", "s2")];
    expect(pickMixed(chapters, both, [], NOW)).toBeNull();
  });
});

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://meritory.test";
const SAMPLE = { trackId: "sample", chapterId: "splitting-amounts" };
const COPY = { trackId: "sample", chapterId: "splitting-again" };
const TRIP = "group-trip-costs";

describe.skipIf(!url)("mixed practice routes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const practice = createPracticeStore(database.db, {
    maxRuns: MAX_RUNS,
    deadlineGraceMs: DEADLINE_GRACE_MS,
    listed: LISTED_SESSIONS,
  });
  const recall = createRecallStore(database.db);
  const mistakes = createMistakeStore(database.db);
  const users = testUsers(database.db);
  let content: ServedContent;
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  beforeAll(async () => {
    const built = await builtContent();
    const sample = built.chapters.find(
      ({ chapterId }) => chapterId === SAMPLE.chapterId,
    ) as ServedChapter;
    // Two chapters that name each other, so passing one exercise in each joins both
    content = {
      ...built,
      chapters: [
        { ...sample, confusedWith: [COPY.chapterId] },
        { ...sample, ...COPY, confusedWith: [SAMPLE.chapterId] },
      ],
    };
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const signedIn = (id: string): CurrentSession => ({
    user: { id, name: "Test learner", email: "learner@example.com" },
    sessionId: randomUUID(),
    fresh: true,
  });

  async function learners() {
    const ids = [await users.create(), await users.create()] as const;
    for (const id of ids) {
      await recall.saveSettings(id, { timeZone: "America/Toronto" });
    }
    const sessions: Record<string, CurrentSession> = {
      "session=0": signedIn(ids[0]),
      "session=1": signedIn(ids[1]),
    };
    app = await buildApp({
      pingDatabase: async () => true,
      handleAuth: async () => new Response(null),
      publicApiUrl: `${ORIGIN}/api`,
      webOrigin: ORIGIN,
      currentSession: async (headers) =>
        sessions[headers.get("cookie") ?? ""] ?? null,
      accountSessions: {} as never,
      signInMethods: {} as never,
      accountDeletion: {} as never,
      dataExport: {} as never,
      content,
      recall,
      practice,
      mistakes,
      marks: {} as never,
      record: createRecordStore(database.db),
      ranks: createRankStore(database.db),
      stamps: createStampStore(database.db),
      now: () => new Date("2026-12-02T20:00:00Z"),
    });
    const api = app;
    return (
      learner: 0 | 1,
      method: "GET" | "POST",
      path: string,
      payload?: object,
    ) =>
      api.inject({
        method,
        url: path,
        headers: { cookie: `session=${learner}`, origin: ORIGIN },
        payload,
      });
  }

  type Send = Awaited<ReturnType<typeof learners>>;

  const start = (send: Send, at: typeof SAMPLE, over: object = {}) =>
    send(0, "POST", "/v1/practice/sessions", {
      id: randomUUID(),
      ...at,
      exerciseId: TRIP,
      mode: "practice",
      ...over,
    });

  /** Passes the trip exercise in a chapter, outside mixed practice */
  async function pass(send: Send, at: typeof SAMPLE, over: object = {}) {
    const session = (await start(send, at, over)).json();
    const rubric = content.chapters[0]?.exercises?.find(
      ({ id }) => id === TRIP,
    )?.rubric;
    const scores = Object.fromEntries(
      (rubric?.criteria ?? [])
        .filter((c) => c.scoredBy === "self")
        .map((c) => [c.id, 3]),
    );
    const finished = await send(
      0,
      "POST",
      `/v1/practice/sessions/${session.id}/finish`,
      { scores, lookedUp: false, explained: true },
    );
    expect(finished.statusCode, finished.body).toBe(200);
    expect(finished.json().passed).toBe(true);
  }

  it("serves nothing and refuses a mixed start before two look-alikes join", async () => {
    const send = await learners();
    const res = await send(0, "GET", "/v1/practice/mixed");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ pick: null, patterns: 0 });
    const refused = await start(send, SAMPLE, { mixed: true });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe(PRACTICE_ERRORS.notMixed);
  });

  it("serves a joined chapter, resumes its session, and keeps it apart", async () => {
    const send = await learners();
    await pass(send, SAMPLE);
    await pass(send, COPY);
    const { pick, patterns } = (
      await send(0, "GET", "/v1/practice/mixed")
    ).json();
    expect(patterns).toBe(2);
    expect(pick.lookAlike.trackId).toBe("sample");
    expect(pick.lookAlike.chapterId).not.toBe(pick.chapterId);

    const at = { trackId: pick.trackId, chapterId: pick.chapterId };
    const opened = await send(0, "POST", "/v1/practice/sessions", {
      id: randomUUID(),
      ...at,
      exerciseId: pick.exerciseId,
      mode: "practice",
      mixed: true,
    });
    expect(opened.statusCode, opened.body).toBe(201);
    expect(opened.json().mixed).toBe(true);
    expect(
      (await send(0, "GET", "/v1/practice/mixed")).json().pick.exerciseId,
    ).toBe(pick.exerciseId);

    // The chapter page's session on the same exercise is a separate one
    const plain = await send(0, "POST", "/v1/practice/sessions", {
      id: randomUUID(),
      ...at,
      exerciseId: pick.exerciseId,
      mode: "practice",
    });
    expect(plain.statusCode).toBe(201);
    expect(plain.json().id).not.toBe(opened.json().id);
    expect(plain.json().mixed).toBe(false);

    // Nobody else's practice joins anything for them
    expect((await send(1, "GET", "/v1/practice/mixed")).json()).toEqual({
      pick: null,
      patterns: 0,
    });
  });

  it("shows on Today until a mixed exercise is finished that day", async () => {
    const send = await learners();
    const mixedItems = async () =>
      (await send(0, "GET", "/v1/today"))
        .json()
        .top.concat((await send(0, "GET", "/v1/today")).json().more)
        .filter(({ kind }: { kind: string }) => kind === "mixed");
    expect(await mixedItems()).toEqual([]);
    await pass(send, SAMPLE);
    await pass(send, COPY);
    expect(await mixedItems()).toEqual([{ kind: "mixed", patterns: 2 }]);
    const { pick } = (await send(0, "GET", "/v1/practice/mixed")).json();
    await pass(
      send,
      { trackId: pick.trackId, chapterId: pick.chapterId },
      { mixed: true },
    );
    expect(await mixedItems()).toEqual([]);
  });

  it("refuses a timed mixed session", async () => {
    const send = await learners();
    const res = await start(send, SAMPLE, {
      mixed: true,
      mode: "rehearsal",
      minutes: 30,
    });
    expect(res.statusCode).toBe(400);
  });
});
