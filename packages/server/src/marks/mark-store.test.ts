import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  marks,
  practiceSessions,
  recallReviews,
  users as usersTable,
} from "../db/schema.ts";
import { createMistakeStore } from "../practice/mistake-store.ts";
import {
  createPracticeStore,
  type PracticeKind,
  type RunStatus,
} from "../practice/practice-store.ts";
import { createRecallStore, type ReviewInput } from "../recall/recall-store.ts";
import { testUsers } from "../testing.ts";
import { createMarkStore, STORY_RUBRIC } from "./mark-store.ts";

const url = process.env.TEST_DATABASE_URL;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const START = new Date("2026-12-02T14:00:00Z");
const later = (ms: number) => new Date(START.getTime() + ms);

const KEY = { trackId: "dsa", chapterId: "splitting-amounts" };
const CHAPTER = {
  ...KEY,
  cards: [
    { id: "card-a", version: 1 },
    { id: "card-b", version: 1 },
  ],
};

describe.skipIf(!url)("marks against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const recall = createRecallStore(db);
  const practice = createPracticeStore(db, {
    maxRuns: 10,
    deadlineGraceMs: 30_000,
    listed: 20,
  });
  const mistakeStore = createMistakeStore(db);
  const store = createMarkStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const marksOf = (userId: string) =>
    db
      .select({ reason: marks.reason, points: marks.points, key: marks.key })
      .from(marks)
      .where(eq(marks.userId, userId))
      .orderBy(asc(marks.earnedAt), asc(marks.key));

  const total = async (userId: string) =>
    (await marksOf(userId)).reduce((sum, mark) => sum + mark.points, 0);

  const review = (
    userId: string,
    at: Date,
    over: Partial<ReviewInput> = {},
  ) => {
    const input: ReviewInput = {
      id: randomUUID(),
      ...KEY,
      cardId: "card-a",
      cardVersion: 1,
      rating: "good",
      answeredAt: at,
      durationMs: 3000,
      ...over,
    };
    return recall.review(userId, input, at).then((result) => ({
      input,
      result,
    }));
  };

  interface SessionOptions {
    trackId?: string;
    exerciseId?: string;
    kind?: PracticeKind;
    rubricId?: string;
  }

  async function startSession(userId: string, on: SessionOptions = {}) {
    const kind = on.kind ?? "coding";
    const started = await practice.start({
      id: randomUUID(),
      userId,
      ...KEY,
      ...(on.trackId ? { trackId: on.trackId } : {}),
      exerciseId: on.exerciseId ?? "share-the-bill",
      exerciseVersion: 1,
      kind,
      rubricId:
        on.rubricId ??
        (kind === "coding" ? "coding-practice" : "design-review"),
      rubricVersion: 1,
      mode: "practice",
      startedAt: START,
      endsAt: null,
    });
    if (started.kind === "id_reused") throw new Error("The id was taken");
    return started.session.id;
  }

  async function finish(
    userId: string,
    sessionId: string,
    on: {
      today?: string;
      passed?: boolean;
      now?: Date;
      total?: number;
      record?: boolean;
    } = {},
  ) {
    const passed = on.passed ?? true;
    const finished = await practice.finish(
      userId,
      sessionId,
      {
        // Top self-scores, which must never raise marks on their own
        scores: { clarity: 4 },
        total: on.total ?? 4,
        max: on.total === undefined ? 4 : 24,
        passed,
        cause: passed ? undefined : "out-of-time",
        record: on.record,
      },
      on.now ?? START,
      null,
      { today: on.today ?? "2026-12-02", uncheckable: [] },
    );
    if (finished.kind !== "finished") throw new Error(finished.kind);
    return finished.session;
  }

  /** A run with this many of three tests passing */
  const run = (passing: number, at = START) => {
    const tests = [0, 1, 2].map((i) => ({
      name: `test ${i}`,
      status: (i < passing ? "pass" : "fail") as RunStatus,
    }));
    return {
      language: "typescript" as const,
      status: (passing === 3 ? "pass" : "fail") as RunStatus,
      tests,
      code: "export function shareBill() {}",
      durationMs: 100,
      ranAt: at,
    };
  };

  describe("recall reviews", () => {
    it("gives 1 for a due card, including a new card's first review", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      await review(me, START);
      expect(await marksOf(me)).toEqual([
        { reason: "recall-review", points: 1, key: expect.any(String) },
      ]);
    });

    it("counts a retried review once", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      const { input } = await review(me, START);
      await recall.review(me, input, later(MINUTE));
      await recall.review(me, input, later(2 * MINUTE));
      expect(await total(me)).toBe(1);
    });

    it("gives nothing for reviewing ahead of schedule", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      const { result } = await review(me, START);
      if (result.kind !== "saved") throw new Error(result.kind);
      const dueAt = result.review.dueAt;
      expect(dueAt.getTime()).toBeGreaterThan(later(MINUTE).getTime());
      // Answered before the card came due again
      await review(me, later(MINUTE));
      expect(await total(me)).toBe(1);
    });

    it("gives a card 1 once a day, however often its learning steps bring it back", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      let at = START;
      for (let i = 0; i < 3; i++) {
        const { result } = await review(me, at, { rating: "again" });
        if (result.kind !== "saved") throw new Error(result.kind);
        at = new Date(result.review.dueAt.getTime() + MINUTE);
      }
      expect(await total(me)).toBe(1);
    });

    it("gives 1 for any grade when the card is due on a later day", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      await review(me, START, { rating: "good" });
      const nextWeek = new Date(START.getTime() + 7 * 24 * 60 * MINUTE);
      await review(me, nextWeek, { rating: "again" });
      expect(await total(me)).toBe(2);
    });

    it("takes the mark back when the review is undone", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      await review(me, START, { cardId: "card-b" });
      const { input } = await review(me, later(MINUTE));
      expect(await total(me)).toBe(2);
      const undone = await recall.undo(me, input.id, later(2 * MINUTE));
      expect(undone.kind).toBe("undone");
      expect(await marksOf(me)).toHaveLength(1);
      // A retry of the undone review earns nothing back
      expect((await recall.review(me, input, later(3 * MINUTE))).kind).toBe(
        "undone",
      );
      expect(await total(me)).toBe(1);
    });

    it("goes when the review row goes", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      const { input } = await review(me, START);
      await db.delete(recallReviews).where(eq(recallReviews.id, input.id));
      expect(await marksOf(me)).toEqual([]);
    });
  });

  describe("Debriefs", () => {
    it("gives 5 for an exercise's first finished Debrief, pass or not", async () => {
      const me = await users.create();
      await finish(me, await startSession(me, { kind: "design" }), {
        passed: false,
      });
      expect(await marksOf(me)).toEqual([
        { reason: "debrief", points: 5, key: "dsa/share-the-bill" },
      ]);
      await finish(me, await startSession(me, { kind: "design" }));
      expect(await total(me)).toBe(5);
      await finish(
        me,
        await startSession(me, { kind: "design", exerciseId: "council-seats" }),
      );
      expect(await total(me)).toBe(10);
    });

    it("gives nothing for a session that isn't finished", async () => {
      const me = await users.create();
      await startSession(me, { kind: "design" });
      expect(await marksOf(me)).toEqual([]);
    });

    it("goes when its session is deleted", async () => {
      const me = await users.create();
      const id = await startSession(me, { kind: "design" });
      await finish(me, id);
      await db.delete(practiceSessions).where(eq(practiceSessions.id, id));
      expect(await marksOf(me)).toEqual([]);
    });
  });

  describe("coding revisions", () => {
    it("gives 3 when a run passes more tests than any before it in the session", async () => {
      const me = await users.create();
      const id = await startSession(me);
      expect(await practice.addRun(me, id, run(1))).toMatchObject({
        marked: false,
      });
      expect(await marksOf(me)).toEqual([]);
      // Says so, so the route knows to award stamps
      expect(
        await practice.addRun(me, id, run(2, later(MINUTE))),
      ).toMatchObject({ marked: true });
      expect(await marksOf(me)).toEqual([
        { reason: "coding-revision", points: 3, key: "dsa/share-the-bill/1" },
      ]);
    });

    it("gives nothing for a run that only matches or falls below the best", async () => {
      const me = await users.create();
      const id = await startSession(me);
      await practice.addRun(me, id, run(2));
      await practice.addRun(me, id, run(1, later(MINUTE)));
      await practice.addRun(me, id, run(2, later(2 * MINUTE)));
      expect(await marksOf(me)).toEqual([]);
    });

    it("stops after two revisions for the exercise, across sessions", async () => {
      const me = await users.create();
      const first = await startSession(me);
      await practice.addRun(me, first, run(0));
      await practice.addRun(me, first, run(1, later(MINUTE)));
      await practice.addRun(me, first, run(2, later(2 * MINUTE)));
      await practice.addRun(me, first, run(3, later(3 * MINUTE)));
      await finish(me, first);
      const second = await startSession(me);
      await practice.addRun(me, second, run(0, later(4 * MINUTE)));
      await practice.addRun(me, second, run(3, later(5 * MINUTE)));
      const revisions = (await marksOf(me)).filter(
        (mark) => mark.reason === "coding-revision",
      );
      expect(revisions.map((mark) => mark.key)).toEqual([
        "dsa/share-the-bill/1",
        "dsa/share-the-bill/2",
      ]);
    });

    it("never comes from self-scores, so design work earns only its Debrief", async () => {
      const me = await users.create();
      const id = await startSession(me, { kind: "design" });
      expect((await practice.addRun(me, id, run(3))).kind).toBe("not_coding");
      await finish(me, id);
      expect((await marksOf(me)).map((mark) => mark.reason)).toEqual([
        "debrief",
      ]);
    });
  });

  describe("decision record revisions", () => {
    const SCENARIO = {
      trackId: "stack-decisions",
      exerciseId: "tool-library",
      kind: "design" as const,
      rubricId: "decision-record",
    };

    /** A finished record with this score, a minute after the one before */
    let minute = 0;
    async function record(
      userId: string,
      total: number,
      on: SessionOptions & { record?: boolean } = {},
    ) {
      const { record: asRecord = true, ...session } = on;
      const id = await startSession(userId, { ...SCENARIO, ...session });
      minute += 1;
      await finish(userId, id, {
        total,
        record: asRecord,
        now: later(minute * MINUTE),
      });
      return id;
    }

    const revisions = async (userId: string) =>
      (await marksOf(userId)).filter(
        (mark) => mark.reason === "record-revision",
      );

    it("gives the first record its Debrief marks and nothing more", async () => {
      const me = await users.create();
      await record(me, 20);
      expect(await marksOf(me)).toEqual([
        { reason: "debrief", points: 5, key: "stack-decisions/tool-library" },
      ]);
    });

    it("gives 3 for a revision that scores higher than every record before it", async () => {
      const me = await users.create();
      await record(me, 14);
      await record(me, 18);
      expect(await revisions(me)).toEqual([
        {
          reason: "record-revision",
          points: 3,
          key: "stack-decisions/tool-library/1",
        },
      ]);
      expect(await total(me)).toBe(8);
    });

    it("gives nothing for a revision that only matches or falls below the best", async () => {
      const me = await users.create();
      await record(me, 18);
      await record(me, 18);
      await record(me, 12);
      // Above the record before it, and still under the best
      await record(me, 16);
      expect(await revisions(me)).toEqual([]);
      expect(await total(me)).toBe(5);
    });

    it("stops after two revisions for the scenario", async () => {
      const me = await users.create();
      for (const score of [10, 12, 14, 16, 18]) await record(me, score);
      expect((await revisions(me)).map((mark) => mark.key)).toEqual([
        "stack-decisions/tool-library/1",
        "stack-decisions/tool-library/2",
      ]);
      expect(await total(me)).toBe(11);
    });

    it("keeps each scenario and each learner apart", async () => {
      const [me, other] = [await users.create(), await users.create()];
      await record(other, 10);
      await record(me, 10, { exerciseId: "seed-swap" });
      // A first record here, however high the others scored elsewhere
      await record(me, 22);
      expect(await revisions(me)).toEqual([]);
      await record(me, 23);
      expect((await revisions(me)).map((mark) => mark.key)).toEqual([
        "stack-decisions/tool-library/1",
      ]);
      expect(await revisions(other)).toEqual([]);
    });

    it("leaves other written exercises with their Debrief marks only", async () => {
      const me = await users.create();
      await record(me, 10, { record: false });
      await record(me, 20, { record: false });
      expect((await marksOf(me)).map((mark) => mark.reason)).toEqual([
        "debrief",
      ]);
    });

    it("goes when its session is deleted, and the Debrief marks stay", async () => {
      const me = await users.create();
      await record(me, 10);
      const revised = await record(me, 20);
      expect(await total(me)).toBe(8);
      await db.delete(practiceSessions).where(eq(practiceSessions.id, revised));
      expect(await marksOf(me)).toEqual([
        { reason: "debrief", points: 5, key: "stack-decisions/tool-library" },
      ]);
    });
  });

  describe("stories", () => {
    const story = { kind: "design" as const, rubricId: STORY_RUBRIC };

    it("gives 5 once per story on each of the learner's days", async () => {
      const me = await users.create();
      await finish(me, await startSession(me, story));
      await finish(me, await startSession(me, story), { now: later(MINUTE) });
      expect(await marksOf(me)).toEqual([
        { reason: "story", points: 5, key: "dsa/share-the-bill/2026-12-02" },
      ]);
      await finish(me, await startSession(me, story), {
        today: "2026-12-03",
        now: later(DAY),
      });
      await finish(
        me,
        await startSession(me, { ...story, exerciseId: "a-hard-bug" }),
        { today: "2026-12-03", now: later(DAY) },
      );
      expect(await total(me)).toBe(15);
    });
  });

  describe("corrected mistakes", () => {
    async function attempt(
      userId: string,
      exerciseId: string,
      today: string,
      passed: boolean,
      checks?: string,
    ) {
      const started = await practice.start(
        {
          id: randomUUID(),
          userId,
          ...KEY,
          exerciseId,
          exerciseVersion: 1,
          kind: "design",
          rubricId: "design-review",
          rubricVersion: 1,
          mode: "practice",
          startedAt: START,
          endsAt: null,
        },
        today,
        checks,
      );
      if (started.kind === "id_reused") throw new Error("The id was taken");
      await practice.finish(
        userId,
        started.session.id,
        {
          scores: {},
          total: 0,
          max: 0,
          passed,
          cause: passed ? undefined : "code-bug",
          lesson: passed ? undefined : "Check the remainder",
        },
        START,
        null,
        { today, uncheckable: [] },
      );
    }

    /** A missed exercise whose transfer check is due on December 9 */
    async function atCheck(userId: string, canCheck = true) {
      await attempt(userId, "share-the-bill", "2026-12-02", false);
      const [open] = await mistakeStore.open(userId);
      if (!open) throw new Error("No mistake");
      for (const [step, today] of [
        ["recall-1", "2026-12-03"],
        ["recall-2", "2026-12-05"],
      ] as const) {
        await mistakeStore.recall(
          userId,
          open.id,
          { id: randomUUID(), step, recalled: true },
          today,
          START,
          canCheck,
        );
      }
      return open.id;
    }

    const corrected = async (userId: string) =>
      (await marksOf(userId)).filter(
        (mark) => mark.reason === "mistake-corrected",
      );

    it("gives 2 when the transfer check passes", async () => {
      const me = await users.create();
      const id = await atCheck(me);
      await attempt(me, "council-seats", "2026-12-09", true, id);
      expect(await corrected(me)).toEqual([
        { reason: "mistake-corrected", points: 2, key: id },
      ]);
      expect(await mistakeStore.open(me)).toEqual([]);
    });

    it("gives nothing for a missed check, or a close with no check", async () => {
      const me = await users.create();
      const id = await atCheck(me);
      await attempt(me, "council-seats", "2026-12-09", false, id);
      expect(await corrected(me)).toEqual([]);
      const other = await users.create();
      await atCheck(other, false);
      expect(await mistakeStore.open(other)).toEqual([]);
      expect(await corrected(other)).toEqual([]);
    });
  });

  describe("the database", () => {
    it("refuses a second entry for the same reason and key", async () => {
      const me = await users.create();
      const id = await startSession(me, { kind: "design" });
      const entry = {
        userId: me,
        reason: "debrief",
        key: "dsa/share-the-bill",
        points: 5,
        earnedAt: START,
        sessionId: id,
      };
      await db.insert(marks).values(entry);
      await expect(db.insert(marks).values(entry)).rejects.toMatchObject({
        cause: { code: "23505" },
      });
    });

    it("refuses an entry without the evidence its reason needs", async () => {
      const me = await users.create();
      await expect(
        db.insert(marks).values({
          userId: me,
          reason: "recall-review",
          key: randomUUID(),
          points: 1,
          earnedAt: START,
        }),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
    });
  });

  describe("ownership", () => {
    it("adds up only the learner's own marks", async () => {
      const me = await users.create();
      const other = await users.create();
      await recall.start(me, CHAPTER, START);
      await recall.start(other, CHAPTER, START);
      await review(me, START);
      await review(other, START);
      await review(other, START, { cardId: "card-b" });
      expect(await store.weekTotals(me, [later(-DAY)])).toEqual([1]);
      expect(await store.weekTotals(other, [later(-DAY)])).toEqual([2]);
    });

    it("removes every mark with the account", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, START);
      await review(me, START);
      await finish(me, await startSession(me, { kind: "design" }));
      expect(await total(me)).toBe(6);
      await db.delete(usersTable).where(eq(usersTable.id, me));
      expect(await marksOf(me)).toEqual([]);
    });
  });

  describe("week totals", () => {
    it("puts each mark in the week it was earned, with the last week open-ended", async () => {
      const me = await users.create();
      const weeks = [
        new Date("2026-11-16T09:00:00Z"),
        new Date("2026-11-23T09:00:00Z"),
        new Date("2026-11-30T09:00:00Z"),
      ];
      const earned = [
        // Before the first week, so it's left out
        "2026-11-16T08:59:59Z",
        "2026-11-16T09:00:00Z",
        "2026-11-23T08:59:59Z",
        "2026-11-23T09:00:00Z",
        "2026-12-02T14:00:00Z",
        "2026-12-05T14:00:00Z",
      ];
      await db.insert(marks).values(
        earned.map((at, i) => ({
          userId: me,
          reason: "mock-loop",
          key: `loop-${i}`,
          points: 20,
          earnedAt: new Date(at),
        })),
      );
      expect(await store.weekTotals(me, weeks)).toEqual([40, 20, 40]);
      expect(await store.weekTotals(me, [])).toEqual([]);
    });
  });
});
