import { randomUUID } from "node:crypto";
import { type RecallRating, recallDate } from "@meritory/learning";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { mistakes, recallCards, users as usersTable } from "../db/schema.ts";
import {
  createMistakeStore,
  type StoredMistake,
} from "../practice/mistake-store.ts";
import { createPracticeStore } from "../practice/practice-store.ts";
import { testUsers } from "../testing.ts";
import type { CardChecks } from "./card-mistakes.ts";
import { type ChapterCards, createRecallStore } from "./recall-store.ts";

const url = process.env.TEST_DATABASE_URL;

const CHAPTER: ChapterCards = {
  trackId: "dsa",
  chapterId: "splitting-amounts",
  cards: [
    { id: "card-a", version: 1 },
    { id: "card-b", version: 1 },
  ],
};

/** 2 p.m. on a day in December 2026, which is the same date in UTC */
const at = (day: number, hour = 14) => new Date(Date.UTC(2026, 11, day, hour));
const on = (day: number) => `2026-12-${String(day).padStart(2, "0")}`;

const CHECK = "share-the-bill";
const withCheck: CardChecks = () => [CHECK];
const noCheck: CardChecks = () => [];

describe.skipIf(!url)("card mistakes against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const recall = createRecallStore(db);
  const store = createMistakeStore(db);
  const practice = createPracticeStore(db, {
    maxRuns: 3,
    deadlineGraceMs: 30_000,
    listed: 20,
  });
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  /** A learner in UTC with the chapter started on December 1 */
  async function learner() {
    const me = await users.create();
    await db
      .update(usersTable)
      .set({ timeZone: "UTC" })
      .where(eq(usersTable.id, me));
    await recall.start(me, CHAPTER, at(1, 5));
    return me;
  }

  async function answer(
    me: string,
    day: number,
    rating: RecallRating,
    { checks = withCheck, hour = 14, cardId = "card-a" } = {},
  ) {
    const time = at(day, hour);
    const result = await recall.review(
      me,
      {
        id: randomUUID(),
        ...CHAPTER,
        cardId,
        cardVersion: 1,
        rating,
        answeredAt: time,
        durationMs: 3000,
      },
      time,
      0.9,
      checks,
    );
    if (result.kind !== "saved") throw new Error(result.kind);
    return result.review.id;
  }

  /** Misses the card on these days */
  async function missOn(me: string, ...days: number[]) {
    for (const day of days) await answer(me, day, "again");
  }

  const open = (me: string) => store.open(me);

  async function only(me: string): Promise<StoredMistake> {
    const list = await open(me);
    expect(list).toHaveLength(1);
    return list[0] as StoredMistake;
  }

  const rowsOf = (me: string) =>
    db.select().from(mistakes).where(eq(mistakes.userId, me));

  /** The card's own day in Recall, which a recall also waits for */
  async function cardDay(me: string, cardId = "card-a") {
    const [row] = await db
      .select({ dueAt: recallCards.dueAt })
      .from(recallCards)
      .where(and(eq(recallCards.userId, me), eq(recallCards.cardId, cardId)));
    return recallDate(row?.dueAt ?? new Date(0), "UTC");
  }

  const later = (a: string, b: string) => (a > b ? a : b);

  /** The same mistake, though the card itself has moved on in Recall */
  const unmoved = (mistake: StoredMistake) => ({
    ...mistake,
    cardDueAt: expect.any(Date),
  });

  it("makes a mistake on the third day the card's first answer is a miss", async () => {
    const me = await learner();
    await missOn(me, 2, 4);
    // Only the first answer of a day counts, so these don't
    await answer(me, 4, "again", { hour: 15 });
    await answer(me, 5, "hard");
    await answer(me, 5, "again", { hour: 16 });
    expect(await open(me)).toEqual([]);

    const third = await answer(me, 9, "again");
    const mistake = await only(me);
    // Its own id, not the answer's
    expect(mistake.id).not.toBe(third);
    expect(mistake).toMatchObject({
      trackId: "dsa",
      chapterId: "splitting-amounts",
      cardId: "card-a",
      exerciseId: null,
      missedOn: on(9),
      step: "recall-1",
      recall1On: null,
      recall2On: null,
      cause: null,
      line: null,
      lineExerciseId: null,
    });
    expect(mistake.dueOn).toBe(later(on(10), await cardDay(me)));
    expect(mistake.cardDueAt).toBeInstanceOf(Date);
  });

  it("days begin at the learner's own hour", async () => {
    const me = await learner();
    // 3 a.m. still belongs to the day before, so these are 2 days, not 3
    await answer(me, 2, "again", { hour: 14 });
    await answer(me, 3, "again", { hour: 3 });
    await answer(me, 4, "again", { hour: 3 });
    expect(await open(me)).toEqual([]);
    await answer(me, 4, "again", { hour: 5 });
    expect((await only(me)).missedOn).toBe(on(4));
  });

  it("still saves answers when the stored time zone isn't one", async () => {
    const me = await learner();
    await db
      .update(usersTable)
      .set({ timeZone: "' OR '1'='1" })
      .where(eq(usersTable.id, me));
    await missOn(me, 2, 3, 4);
    expect((await only(me)).missedOn).toBe(on(4));
  });

  it("leaves out answers from before the count began", async () => {
    const me = await learner();
    await missOn(me, 2, 3);
    await db
      .update(recallCards)
      .set({ missesFrom: at(5, 5) })
      .where(eq(recallCards.userId, me));
    await missOn(me, 5, 6);
    expect(await open(me)).toEqual([]);
    await missOn(me, 7);
    expect((await only(me)).missedOn).toBe(on(7));
  });

  it("takes the next two right days as its recalls, then waits 4 days for the check", async () => {
    const me = await learner();
    await missOn(me, 2, 3, 4);
    await answer(me, 6, "good");
    let mistake = await only(me);
    expect(mistake).toMatchObject({ step: "recall-2", recall1On: on(6) });
    expect(mistake.dueOn).toBe(later(on(7), await cardDay(me)));

    await answer(me, 12, "easy");
    mistake = await only(me);
    expect(mistake).toMatchObject({
      step: "check",
      recall1On: on(6),
      recall2On: on(12),
      dueOn: on(16),
    });

    // Answers during the check change nothing
    await missOn(me, 13, 14, 15);
    expect(await only(me)).toEqual(unmoved(mistake));
  });

  it("waits for Recall 1 again after a miss between the recalls", async () => {
    const me = await learner();
    await missOn(me, 2, 3, 4);
    await answer(me, 5, "good");
    await missOn(me, 8);
    expect(await only(me)).toMatchObject({
      missedOn: on(4),
      step: "recall-1",
      recall1On: null,
    });
    await answer(me, 9, "good");
    await answer(me, 10, "good");
    expect(await only(me)).toMatchObject({
      step: "check",
      recall1On: on(9),
      recall2On: on(10),
      dueOn: on(14),
    });
  });

  it("closes after Recall 2 when no exercise is left to check it", async () => {
    const me = await learner();
    await missOn(me, 2, 3, 4);
    await answer(me, 5, "good", { checks: noCheck });
    await answer(me, 6, "good", { checks: noCheck });
    expect(await open(me)).toEqual([]);
    const [closed] = await rowsOf(me);
    expect(closed?.closedAt).toEqual(at(6));
  });

  it("closes when every exercise on the skill is solved", async () => {
    const me = await learner();
    await solve(me, CHECK);
    await missOn(me, 2, 3, 4);
    await answer(me, 5, "good");
    await answer(me, 6, "good");
    expect(await open(me)).toEqual([]);
  });

  it("counts again from the day after it closes", async () => {
    const me = await learner();
    await missOn(me, 2, 3, 4);
    await answer(me, 5, "good", { checks: noCheck });
    await answer(me, 6, "good", { checks: noCheck });
    // A later answer that day isn't the day's first
    await answer(me, 6, "again", { hour: 20 });
    await missOn(me, 7, 8);
    expect(await open(me)).toEqual([]);
    await missOn(me, 9);
    expect(await only(me)).toMatchObject({ missedOn: on(9), step: "recall-1" });
    expect(await rowsOf(me)).toHaveLength(2);
  });

  it("keeps each card's count apart", async () => {
    const me = await learner();
    await missOn(me, 2, 3);
    await answer(me, 4, "again", { cardId: "card-b" });
    expect(await open(me)).toEqual([]);
  });

  describe("undo", () => {
    it("takes the mistake away when the third miss is undone", async () => {
      const me = await learner();
      await missOn(me, 2, 3);
      const third = await answer(me, 4, "again");
      expect(await open(me)).toHaveLength(1);
      expect((await recall.undo(me, third, at(4, 15))).kind).toBe("undone");
      expect(await rowsOf(me)).toEqual([]);
    });

    it("takes back a recall", async () => {
      const me = await learner();
      await missOn(me, 2, 3, 4);
      const first = await answer(me, 5, "good");
      await recall.undo(me, first, at(5, 15), withCheck);
      expect(await only(me)).toMatchObject({
        step: "recall-1",
        recall1On: null,
      });
    });

    it("opens a mistake again when the Recall 2 that closed it is undone", async () => {
      const me = await learner();
      await missOn(me, 2, 3, 4);
      await answer(me, 5, "good", { checks: noCheck });
      const second = await answer(me, 6, "good", { checks: noCheck });
      expect(await open(me)).toEqual([]);
      await recall.undo(me, second, at(6, 15), noCheck);
      expect(await only(me)).toMatchObject({
        step: "recall-2",
        recall1On: on(5),
        recall2On: null,
      });
    });

    it("brings back the miss a recall was undone for", async () => {
      const me = await learner();
      await missOn(me, 2, 3, 4);
      await answer(me, 5, "good");
      const miss = await answer(me, 6, "again");
      await recall.undo(me, miss, at(6, 15), withCheck);
      expect(await only(me)).toMatchObject({
        step: "recall-2",
        recall1On: on(5),
      });
    });
  });

  it("isn't recalled on the Mistakes page while its recalls are in Recall", async () => {
    const me = await learner();
    await missOn(me, 2, 3, 4);
    const mistake = await only(me);
    const result = await store.recall(
      me,
      mistake.id,
      { id: randomUUID(), step: "recall-1", recalled: true },
      on(30),
      at(30),
      true,
    );
    expect(result).toEqual({ kind: "not_due" });
  });

  describe("its transfer check", () => {
    async function dueForCheck(me: string) {
      await missOn(me, 2, 3, 4);
      await answer(me, 5, "good");
      await answer(me, 6, "good");
      return (await only(me)).id;
    }

    it("says which card a check session is for, and closes on a pass", async () => {
      const me = await learner();
      const id = await dueForCheck(me);
      const session = await check(me, id, on(10), true);
      expect(session.checkForCard).toBe("card-a");
      expect(session.checkFor).toBeNull();
      expect(await open(me)).toEqual([]);
    });

    it("takes a line after a miss, and the card's answers stop moving it", async () => {
      const me = await learner();
      const id = await dueForCheck(me);
      await check(me, id, on(10), false, "unknown-approach");
      const mistake = await only(me);
      expect(mistake).toMatchObject({
        id,
        cardId: "card-a",
        step: "recall-1",
        dueOn: on(11),
        missedOn: on(10),
        cause: "unknown-approach",
        line: "Halve the range each time",
        lineExerciseId: CHECK,
        recall1On: null,
      });
      await missOn(me, 11, 12, 13);
      expect(await only(me)).toEqual(unmoved(mistake));
    });
  });

  async function start(
    me: string,
    exerciseId: string,
    today: string,
    mistakeId?: string,
  ) {
    const started = await practice.start(
      {
        id: randomUUID(),
        userId: me,
        trackId: CHAPTER.trackId,
        chapterId: CHAPTER.chapterId,
        exerciseId,
        exerciseVersion: 1,
        kind: "design",
        rubricId: "design-review",
        rubricVersion: 1,
        mode: "practice",
        startedAt: at(10),
        endsAt: null,
      },
      today,
      mistakeId,
    );
    if (started.kind === "id_reused") throw new Error("The id was taken");
    return started.session;
  }

  async function finish(
    me: string,
    sessionId: string,
    today: string,
    passed: boolean,
    cause?: string,
  ) {
    const finished = await practice.finish(
      me,
      sessionId,
      {
        scores: {},
        total: 0,
        max: 0,
        passed,
        cause: passed ? undefined : cause,
        lesson: passed ? undefined : "Halve the range each time",
      },
      at(10),
      null,
      { today, uncheckable: [] },
    );
    if (finished.kind !== "finished") throw new Error(finished.kind);
    return finished.session;
  }

  async function solve(me: string, exerciseId: string) {
    const session = await start(me, exerciseId, on(1));
    await finish(me, session.id, on(1), true);
  }

  async function check(
    me: string,
    mistakeId: string,
    today: string,
    passed: boolean,
    cause?: string,
  ) {
    const session = await start(me, CHECK, today, mistakeId);
    expect(session.mistakeId).toBe(mistakeId);
    return finish(me, session.id, today, passed, cause);
  }
});
