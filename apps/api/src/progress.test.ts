import { randomUUID } from "node:crypto";
import {
  newRecallCard,
  type RecallRating,
  SUGGESTED_SETTINGS,
} from "@meritory/learning";
import {
  createDatabase,
  createPracticeStore,
  createRankStore,
  createRecallStore,
  type FinishedPractice,
  type PracticeStore,
  type RankStore,
  type RecallStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import type {
  ServedChapter,
  ServedContent,
  ServedExercise,
} from "./content.ts";
import { PROGRESS_READS } from "./progress.ts";
import type { CurrentSession } from "./session.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const at = (iso: string) => new Date(iso);
// Saturday 2026-12-19 at 3 p.m. in Toronto
const NOW = at("2026-12-19T20:00:00Z");

const exercise = (
  id: string,
  over: Partial<ServedExercise> = {},
): ServedExercise => ({
  id,
  title: id,
  kind: "coding",
  difficulty: "medium",
  sibling: id,
  version: 1,
  requires: [],
  rubric: {
    id: "coding-practice",
    version: 1,
    criteria: [],
    pass: { total: 0, lowest: 0 },
  },
  ...over,
});

const MEDIUM = Array.from({ length: 9 }, (_, i) => `medium-${i + 1}`);

const CHAPTERS: ServedChapter[] = [
  {
    trackId: "dsa",
    chapterId: "arrays",
    cards: ["card-a", "card-b", "card-c"].map((id) => ({
      id,
      version: 1,
      title: id,
    })),
    exercises: [
      ...MEDIUM.map((id) => exercise(id)),
      exercise("easy-1", { difficulty: "easy" }),
    ],
  },
  {
    trackId: "system-design",
    chapterId: "webhooks",
    cards: [],
    exercises: [exercise("webhook-service", { kind: "design" })],
  },
];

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

async function start(
  sessions: Record<string, CurrentSession> = {},
  stores: { practice: PracticeStore; recall: RecallStore; ranks: RankStore } = {
    practice: UNREACHABLE as PracticeStore,
    recall: UNREACHABLE as RecallStore,
    ranks: UNREACHABLE as RankStore,
  },
) {
  app = await buildApp({
    pingDatabase: async () => true,
    handleAuth: async () => new Response(null),
    publicApiUrl: `${ORIGIN}/api`,
    webOrigin: ORIGIN,
    currentSession: async (headers) =>
      sessions[headers.get("cookie") ?? ""] ?? null,
    accountSessions: UNREACHABLE as never,
    signInMethods: UNREACHABLE as never,
    mistakes: UNREACHABLE as never,
    marks: UNREACHABLE as never,
    record: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: { chapters: CHAPTERS } as ServedContent,
    ...stores,
    now: () => NOW,
  });
  return app;
}

const get = (api: typeof app, cookie = "session=anna", path = "/v1/progress") =>
  api?.inject({ method: "GET", url: path, headers: { cookie } });

const finished = (
  exerciseId: string,
  over: Partial<FinishedPractice> = {},
): FinishedPractice => ({
  trackId: "dsa",
  chapterId: "arrays",
  exerciseId,
  kind: "coding",
  mixed: false,
  mode: "practice",
  rubricId: "coding-practice",
  finishedAt: at("2026-12-15T15:00:00Z"),
  passed: true,
  lookedUp: false,
  testsPassed: true,
  transferCheck: false,
  ...over,
});

/** Stores that answer from memory, for the parts Postgres has no say in */
function memory(
  sessions: FinishedPractice[],
  change: { interviewDate?: string } = {},
) {
  const addedAt = at("2026-12-01T15:00:00Z");
  return {
    practice: {
      finished: async () => sessions,
      finishedStamp: async () => "",
      finishedIn: async () => [],
    } as unknown as PracticeStore,
    // No track here has skills, so every rank stays at Draft
    ranks: { highest: async () => new Map() } as unknown as RankStore,
    recall: {
      answersStamp: async () => "",
      answers: async () => [],
      settings: async () => ({
        learner: SUGGESTED_SETTINGS,
        timeZone: "America/Toronto",
        interviewDate: change.interviewDate ?? null,
      }),
      newSeenSince: async () => ({ total: 0, byTrack: new Map() }),
      reviewsSince: async () => 0,
      answersSince: async () => [],
      // A new card can be answered right away, and still isn't due today
      cards: async () => [
        {
          trackId: "dsa",
          chapterId: "arrays",
          cardId: "card-a",
          position: 0,
          cardVersion: 1,
          addedAt,
          card: newRecallCard("card-a", addedAt),
          lastMissed: false,
        },
      ],
    } as unknown as RecallStore,
  };
}

const session = () => ({ "session=anna": signedIn(randomUUID()) });

describe("progress", () => {
  it("answers 401 without a session", async () => {
    expect((await get(await start()))?.statusCode).toBe(401);
  });

  it("starts with nothing counted", async () => {
    const res = await get(await start(session(), memory([])));
    expect(res?.statusCode).toBe(200);
    expect(res?.headers["cache-control"]).toBe("no-store");
    expect(res?.json()).toEqual({
      recall: {
        answered: 0,
        recalled: 0,
        missedThisWeek: 0,
        dueToday: 0,
        target: 90,
      },
      tracks: [],
      ranks: [
        { trackId: "dsa", rank: "draft", recheckDue: false },
        { trackId: "system-design", rank: "draft", recheckDue: false },
      ],
      gates: {
        firstTries: { passed: 0, goal: 8 },
        rehearsals: { passed: 0, goal: 3 },
      },
    });
  });

  it("lists tracks in the content's order, without ones it no longer has", async () => {
    const res = await get(
      await start(
        session(),
        memory([
          finished("webhook-service", {
            trackId: "system-design",
            kind: "design",
          }),
          finished("old", { trackId: "retired" }),
          finished("medium-1"),
        ]),
      ),
    );
    expect(
      res?.json().tracks.map((t: { trackId: string }) => t.trackId),
    ).toEqual(["dsa", "system-design"]);
  });

  it("counts only medium exercises toward the first goal", async () => {
    const res = await get(
      await start(
        session(),
        memory([finished("medium-1"), finished("easy-1"), finished("gone")]),
      ),
    );
    expect(res?.json().gates.firstTries).toEqual({ passed: 1, goal: 8 });
  });

  it("stops counting at the goal", async () => {
    const res = await get(
      await start(session(), memory(MEDIUM.map((id) => finished(id)))),
    );
    expect(res?.json().gates.firstTries).toEqual({ passed: 8, goal: 8 });
  });

  it("uses the interview target in the weeks before an interview", async () => {
    const res = await get(
      await start(session(), memory([], { interviewDate: "2027-01-04" })),
    );
    expect(res?.json().recall.target).toBe(95);
  });

  it("limits how often one learner can read", async () => {
    const api = await start(
      { ...session(), "session=other": signedIn(randomUUID()) },
      memory([]),
    );
    for (let i = 0; i < PROGRESS_READS; i += 1) {
      expect((await get(api))?.statusCode).toBe(200);
    }
    expect((await get(api))?.statusCode).toBe(429);
    expect((await get(api, "session=other"))?.statusCode).toBe(200);
  });
});

describe.skipIf(!url)("progress against Postgres", () => {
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

  async function answer(
    userId: string,
    cardId: string,
    time: string,
    rating: RecallRating,
  ) {
    const id = randomUUID();
    const result = await recall.review(
      userId,
      {
        id,
        trackId: "dsa",
        chapterId: "arrays",
        cardId,
        cardVersion: 1,
        rating,
        answeredAt: at(time),
        durationMs: 4000,
      },
      at(time),
    );
    expect(result.kind).toBe("saved");
    return id;
  }

  async function practised(userId: string, exerciseId: string, time: string) {
    const id = randomUUID();
    await practice.start({
      id,
      userId,
      trackId: "dsa",
      chapterId: "arrays",
      exerciseId,
      exerciseVersion: 1,
      kind: "coding",
      rubricId: "coding-practice",
      rubricVersion: 1,
      mode: "practice",
      startedAt: at(time),
      endsAt: null,
    });
    await practice.addRun(userId, id, {
      language: "python",
      status: "pass",
      tests: [{ name: "case 1", status: "pass" }],
      code: "pass",
      durationMs: 10,
      ranAt: at(time),
    });
    const done = await practice.finish(
      userId,
      id,
      { scores: {}, total: 12, max: 16, passed: true, lookedUp: false },
      at(time),
      null,
      { today: time.slice(0, 10), uncheckable: [] },
    );
    expect(done.kind).toBe("finished");
  }

  async function learner() {
    const id = await users.create();
    await recall.saveSettings(id, { timeZone: "America/Toronto" });
    await recall.start(
      id,
      CHAPTERS[0] as ServedChapter,
      at("2026-10-01T12:00:00Z"),
    );
    return id;
  }

  it("counts only the learner's own saved recall and practice", async () => {
    const [anna, other] = [await learner(), await learner()];
    // Easy sends each card straight to review, before the 30 days
    for (const cardId of ["card-a", "card-b"]) {
      await answer(anna, cardId, "2026-10-01T15:00:00Z", "easy");
      await answer(other, cardId, "2026-10-01T15:00:00Z", "easy");
    }
    await answer(anna, "card-a", "2026-11-25T15:00:00Z", "good");
    await answer(anna, "card-b", "2026-12-16T15:00:00Z", "again");
    // A relearning step the same day, and an answer that was undone
    await answer(anna, "card-b", "2026-12-16T15:15:00Z", "good");
    const undone = await answer(anna, "card-c", "2026-12-17T15:00:00Z", "good");
    await recall.undo(anna, undone, at("2026-12-17T15:01:00Z"));
    await practised(anna, "medium-1", "2026-12-10T15:00:00Z");
    // 3:59 a.m. in Toronto on November 20, so the day before the 30 days
    await practised(anna, "medium-2", "2026-11-20T08:59:00Z");

    const api = await start(
      { "session=anna": signedIn(anna), "session=other": signedIn(other) },
      { practice, recall, ranks: createRankStore(database.db) },
    );
    const due = (await get(api, "session=anna", "/v1/recall/due"))?.json();
    expect((await get(api))?.json()).toEqual({
      recall: {
        answered: 2,
        recalled: 1,
        missedThisWeek: 1,
        dueToday: due.chapters[0].due,
        target: 90,
      },
      tracks: [
        {
          trackId: "dsa",
          exercises: { finished: 1, passed: 1 },
          transferChecks: { finished: 0, passed: 0 },
          scoredBy: "tests",
        },
      ],
      ranks: [
        { trackId: "dsa", rank: "draft", recheckDue: false },
        { trackId: "system-design", rank: "draft", recheckDue: false },
      ],
      gates: {
        firstTries: { passed: 2, goal: 8 },
        rehearsals: { passed: 0, goal: 3 },
      },
    });
    expect((await get(api, "session=other"))?.json()).toMatchObject({
      recall: { answered: 0, recalled: 0, dueToday: 2 },
      tracks: [],
      gates: { firstTries: { passed: 0 } },
    });
  });
});
