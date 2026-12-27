import { randomUUID } from "node:crypto";
import { addDays, SUGGESTED_SETTINGS } from "@meritory/learning";
import { SQL_ATTACKS } from "@meritory/security-testing";
import {
  createDatabase,
  createPracticeStore,
  createRecallStore,
  type PracticeStore,
  type RecallStore,
} from "@meritory/server";
import { testUsers } from "@meritory/server/testing";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.ts";
import type { ServedChapter, ServedContent } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import { SKILLS_READS } from "./skills.ts";

const url = process.env.TEST_DATABASE_URL;

const ORIGIN = "https://meritory.test";
const at = (iso: string) => new Date(iso);
// Thursday 2026-12-03 at 3 p.m. in Toronto
const NOW = at("2026-12-03T20:00:00Z");

const CHAPTERS: ServedChapter[] = [
  {
    trackId: "dsa",
    chapterId: "arrays",
    cards: ["pair-a", "pair-b", "cost-a"].map((id) => ({
      id,
      version: 1,
      title: id,
    })),
    skills: [
      {
        id: "find-pairs",
        cards: ["pair-a", "pair-b"],
        exercises: ["share-the-bill", "council-seats"],
      },
      { id: "know-costs", cards: ["cost-a"], exercises: [] },
    ],
  },
  {
    trackId: "system-design",
    chapterId: "webhooks",
    cards: [{ id: "queue-a", version: 1, title: "queue-a" }],
    skills: [
      { id: "fan-out", cards: ["queue-a"], exercises: ["webhook-service"] },
    ],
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
  stores: { practice: PracticeStore; recall: RecallStore } = {
    practice: UNREACHABLE as PracticeStore,
    recall: UNREACHABLE as RecallStore,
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
    ranks: UNREACHABLE as never,
    stamps: UNREACHABLE as never,
    accountDeletion: UNREACHABLE as never,
    dataExport: UNREACHABLE as never,
    content: { chapters: CHAPTERS } as ServedContent,
    ...stores,
    now: () => NOW,
  });
  return app;
}

const get = (api: typeof app, trackId: string, cookie = "session=anna") =>
  api?.inject({
    method: "GET",
    url: `/v1/tracks/${encodeURIComponent(trackId)}/skills`,
    headers: { cookie },
  });

describe("skills", () => {
  it("answers 401 without a session", async () => {
    const res = await get(await start(), "dsa");
    expect(res?.statusCode).toBe(401);
  });

  it("refuses a track that doesn't exist before reading anything", async () => {
    const api = await start({ "session=anna": signedIn(randomUUID()) });
    expect((await get(api, "cooking"))?.json()).toEqual({
      code: "not_found",
      message: "That track doesn't exist.",
    });
    for (const attack of SQL_ATTACKS) {
      expect([400, 404]).toContain((await get(api, attack))?.statusCode);
    }
  });

  it("limits how often one learner can read", async () => {
    const api = await start({
      "session=anna": signedIn(randomUUID()),
      "session=other": signedIn(randomUUID()),
    });
    for (let i = 0; i < SKILLS_READS; i += 1) {
      expect((await get(api, "cooking"))?.statusCode).toBe(404);
    }
    expect((await get(api, "cooking"))?.statusCode).toBe(429);
    expect((await get(api, "cooking", "session=other"))?.statusCode).toBe(404);
  });
});

describe.skipIf(!url)("skills against Postgres", () => {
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

  async function learner() {
    const id = await users.create();
    const api = await start(
      { "session=anna": signedIn(id) },
      { practice, recall },
    );
    for (const chapter of CHAPTERS) {
      await recall.start(id, chapter, at("2026-10-01T12:00:00Z"));
    }
    const skill = async (skillId: string, trackId = "dsa") => {
      const res = await get(api, trackId);
      expect(res?.statusCode).toBe(200);
      return res
        ?.json()
        .skills.find((s: { skillId: string }) => s.skillId === skillId);
    };
    return { id, api, skill };
  }

  async function answer(
    userId: string,
    cardId: string,
    time: string,
    rating: "good" | "again" = "good",
  ) {
    const chapter = CHAPTERS.find((c) => c.cards.some((k) => k.id === cardId));
    const id = randomUUID();
    const result = await recall.review(
      userId,
      {
        id,
        trackId: chapter?.trackId ?? "",
        chapterId: chapter?.chapterId ?? "",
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

  async function practised(
    userId: string,
    exerciseId: string,
    over: {
      tests?: ("pass" | "fail")[];
      passed?: boolean;
      lookedUp?: boolean;
      mode?: "practice" | "rehearsal";
      on?: string;
      /** The transfer check the finish sets */
      next?: string;
    } = {},
  ) {
    const design = exerciseId === "webhook-service";
    const { tests = ["pass"], passed = true, lookedUp = false } = over;
    const mode = over.mode ?? "practice";
    const id = randomUUID();
    const day = over.on ?? "2026-11-20";
    const time = at(`${day}T15:00:00Z`);
    await practice.start(
      {
        id,
        userId,
        trackId: design ? "system-design" : "dsa",
        chapterId: design ? "webhooks" : "arrays",
        exerciseId,
        exerciseVersion: 1,
        kind: design ? "design" : "coding",
        rubricId: "rubric",
        rubricVersion: 1,
        mode,
        startedAt: time,
        endsAt: mode === "rehearsal" ? at(`${day}T15:45:00Z`) : null,
      },
      day,
    );
    const run = {
      language: "python" as const,
      status: tests.every((test) => test === "pass")
        ? ("pass" as const)
        : ("fail" as const),
      tests: tests.map((status, i) => ({ name: `case ${i}`, status })),
      code: "pass",
      durationMs: 10,
      ranAt: time,
    };
    if (design) {
      if (mode === "rehearsal") await practice.lock(userId, id, "Answer", time);
    } else if (mode === "rehearsal") {
      // A coding rehearsal's one run comes from its lock, which needs the approach
      await practice.saveApproach(
        userId,
        id,
        { plan: "One pass", cost: "O(n)" },
        time,
      );
      await practice.lockCode(
        userId,
        id,
        { language: run.language, code: run.code },
        time,
      );
      await practice.addHiddenRun(userId, id, run);
    } else {
      await practice.addRun(userId, id, run);
    }
    const done = await practice.finish(
      userId,
      id,
      { scores: {}, total: 12, max: 16, passed, lookedUp },
      time,
      over.next
        ? {
            trackId: "dsa",
            chapterId: "arrays",
            exerciseId: over.next,
            dueOn: addDays(day, 3),
          }
        : null,
      { today: day, uncheckable: [] },
    );
    expect(done.kind).toBe("finished");
  }

  const DAYS = ["2026-11-10", "2026-11-13", "2026-11-20"];

  async function recalledOn(userId: string, cardIds: string[], days = DAYS) {
    for (const cardId of cardIds) {
      for (const day of days) {
        await answer(userId, cardId, `${day}T15:00:00Z`);
      }
    }
  }

  it("reads a learner's history again only once it has changed", async () => {
    const { id, skill } = await learner();
    const reads = vi.spyOn(recall, "answers");
    try {
      await recalledOn(id, ["cost-a"], DAYS.slice(0, 2));
      expect((await skill("know-costs")).recall.days).toBe(2);
      expect((await skill("know-costs")).recall.days).toBe(2);
      expect(reads).toHaveBeenCalledTimes(1);
      // A new answer, an undo, and a finished session each count as a change
      const third = await answer(id, "cost-a", `${DAYS[2]}T15:00:00Z`);
      expect((await skill("know-costs")).recall.days).toBe(3);
      await recall.undo(id, third, at(`${DAYS[2]}T15:01:00Z`));
      expect((await skill("know-costs")).recall.days).toBe(2);
      expect(reads).toHaveBeenCalledTimes(3);
      await practised(id, "share-the-bill", { on: "2026-11-21" });
      await skill("know-costs");
      expect(reads).toHaveBeenCalledTimes(4);
      // Another track has its own answer
      await skill("fan-out", "system-design");
      await skill("fan-out", "system-design");
      expect(reads).toHaveBeenCalledTimes(5);
    } finally {
      reads.mockRestore();
    }
  });

  it("starts every skill at Unseen, for the signed-in learner only", async () => {
    const other = await users.create();
    await recall.start(
      other,
      CHAPTERS[0] as ServedChapter,
      at("2026-10-01T12:00:00Z"),
    );
    await recalledOn(other, ["pair-a", "pair-b", "cost-a"]);
    await practised(other, "share-the-bill");
    const { api } = await learner();
    const res = await get(api, "dsa");
    expect(res?.headers["cache-control"]).toBe("no-store");
    const untouched = (cards: number) => ({
      level: "unseen",
      downFrom: null,
      recall: {
        cards,
        unanswered: cards,
        steady: 0,
        days: 0,
        missed: 0,
        missedOn: null,
        retainedFrom: null,
      },
      passes: [],
    });
    expect(res?.json()).toEqual({
      skills: [
        {
          chapterId: "arrays",
          skillId: "find-pairs",
          recallOnly: false,
          ...untouched(2),
        },
        {
          chapterId: "arrays",
          skillId: "know-costs",
          recallOnly: true,
          ...untouched(1),
        },
      ],
    });
  });

  it("reaches Independent with every card and a passed exercise", async () => {
    const { id, skill } = await learner();
    await recalledOn(id, ["pair-a", "pair-b"]);
    expect((await skill("find-pairs")).level).toBe("learning");
    await practised(id, "share-the-bill");
    expect(await skill("find-pairs")).toMatchObject({
      level: "independent",
      recall: { steady: 2, days: 3, unanswered: 0 },
      passes: [
        {
          exerciseId: "share-the-bill",
          as: "practice",
          scoredBy: "tests",
          passedOn: "2026-11-20",
        },
      ],
    });
  });

  it.each([
    ["a test failed", { tests: ["pass", "fail"] as ("pass" | "fail")[] }],
    ["the Debrief didn't pass", { passed: false }],
    ["something was looked up", { lookedUp: true }],
  ])("doesn't count a coding exercise when %s", async (_why, over) => {
    const { id, skill } = await learner();
    await practised(id, "share-the-bill", over);
    // Finishing it still starts the skill
    expect(await skill("find-pairs")).toMatchObject({
      level: "learning",
      passes: [],
    });
    await recalledOn(id, ["pair-a", "pair-b"]);
    expect((await skill("find-pairs")).level).toBe("learning");
  });

  it("counts a passed transfer check", async () => {
    const { id, skill } = await learner();
    await recalledOn(id, ["pair-a", "pair-b"]);
    await practised(id, "share-the-bill", {
      passed: false,
      on: "2026-11-15",
      next: "council-seats",
    });
    await practised(id, "council-seats");
    expect(await skill("find-pairs")).toMatchObject({
      level: "independent",
      passes: [{ exerciseId: "council-seats", as: "transfer-check" }],
    });
  });

  it("lists a passed coding rehearsal without raising the level", async () => {
    const { id, skill } = await learner();
    await recalledOn(id, ["pair-a", "pair-b"]);
    expect((await skill("find-pairs")).level).toBe("learning");
    await practised(id, "share-the-bill", { mode: "rehearsal" });
    expect(await skill("find-pairs")).toMatchObject({
      level: "learning",
      passes: [
        { exerciseId: "share-the-bill", as: "rehearsal", scoredBy: "tests" },
      ],
    });
    // The same pass in practice is what counts
    await practised(id, "share-the-bill");
    expect((await skill("find-pairs")).level).toBe("independent");
  });

  it("labels a design pass as self-scored, and lists rehearsals without counting them", async () => {
    const { id, skill } = await learner();
    await practised(id, "webhook-service", {
      mode: "rehearsal",
      on: "2026-11-18",
    });
    expect(await skill("fan-out", "system-design")).toMatchObject({
      level: "unseen",
      passes: [{ as: "rehearsal", scoredBy: "self" }],
    });
    await recalledOn(id, ["queue-a"]);
    expect((await skill("fan-out", "system-design")).level).toBe("learning");
    await practised(id, "webhook-service");
    expect(await skill("fan-out", "system-design")).toMatchObject({
      level: "independent",
      passes: [
        { as: "practice", scoredBy: "self" },
        { as: "rehearsal", scoredBy: "self" },
      ],
    });
  });

  it("drops a level for a miss, unless it's undone, and recovers on a later day", async () => {
    const { id, skill } = await learner();
    await recalledOn(id, ["cost-a"]);
    expect(await skill("know-costs")).toMatchObject({
      level: "independent",
      recallOnly: true,
    });
    const miss = await answer(id, "cost-a", "2026-12-01T15:00:00Z", "again");
    expect(await skill("know-costs")).toMatchObject({
      level: "learning",
      downFrom: "independent",
      recall: { missed: 1, missedOn: "2026-12-01" },
    });
    await recall.undo(id, miss, at("2026-12-01T15:01:00Z"));
    expect((await skill("know-costs")).downFrom).toBeNull();

    await answer(id, "cost-a", "2026-12-01T15:05:00Z", "again");
    // Right later the same day doesn't recover it
    await answer(id, "cost-a", "2026-12-01T15:20:00Z");
    expect((await skill("know-costs")).level).toBe("learning");
    await answer(id, "cost-a", "2026-12-02T15:00:00Z");
    expect((await skill("know-costs")).level).toBe("independent");
  });

  it("reaches Retained 30 days after the first answer", async () => {
    const { id, skill } = await learner();
    await recalledOn(
      id,
      ["cost-a"],
      ["2026-11-01", "2026-11-04", "2026-11-10"],
    );
    expect((await skill("know-costs")).level).toBe("independent");
    await answer(id, "cost-a", "2026-12-01T15:00:00Z");
    expect(await skill("know-costs")).toMatchObject({
      level: "retained",
      recall: { retainedFrom: null },
    });
  });

  it("counts days in the learner's time zone and from their day start", async () => {
    const { id, skill } = await learner();
    await recall.saveSettings(id, { timeZone: "America/Toronto" });
    await answer(id, "cost-a", "2026-11-10T15:00:00Z");
    await answer(id, "cost-a", "2026-11-13T15:00:00Z");
    // 1 a.m. on November 14 in Toronto, so still the 13th's recall day
    await answer(id, "cost-a", "2026-11-14T06:00:00Z");
    expect((await skill("know-costs")).recall.days).toBe(2);
    await recall.saveSettings(id, {
      timeZone: "America/Toronto",
      learner: { ...SUGGESTED_SETTINGS, dayStartsAt: 0 },
    });
    expect((await skill("know-costs")).recall.days).toBe(3);
    await recall.saveSettings(id, {
      timeZone: "Asia/Tokyo",
      learner: SUGGESTED_SETTINGS,
    });
    expect((await skill("know-costs")).recall.days).toBe(3);
  });
});
