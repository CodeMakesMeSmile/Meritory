import { randomUUID } from "node:crypto";
import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { COMPANY_TRACK } from "../jobs/company-store.ts";
import { createMistakeStore } from "../practice/mistake-store.ts";
import { createRecallStore, type ReviewInput } from "../recall/recall-store.ts";
import { testUsers } from "../testing.ts";
import { createProgressStore } from "./progress-store.ts";

const {
  awayWeeks,
  jobs,
  learnerSettings,
  marks,
  mistakeRecalls,
  mistakes,
  practiceEmails,
  practiceGoals,
  practiceRuns,
  practiceScores,
  practiceSessions,
  practiceTime,
  recallReviews,
  recordSettingsHistory,
  stamps,
  trackRanks,
  transferChecks,
} = schema;

const url = process.env.TEST_DATABASE_URL;

const START = new Date("2026-12-02T14:00:00Z");
const MINUTE = 60_000;
const later = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);

/** Every table a learner's study is in, which a reset clears */
const CLEARED = [
  "marks",
  "mistake_recalls",
  "mistakes",
  "practice_runs",
  "practice_scores",
  "practice_sessions",
  "practice_time",
  "recall_cards",
  "recall_reviews",
  "transfer_checks",
];

/** Every other table, which a reset never touches */
const KEPT = [
  "accounts",
  "ai_calls",
  "approved_emails",
  "away_weeks",
  "company_facts",
  "company_lookups",
  "job_requirements",
  "jobs",
  "learner_settings",
  "passkeys",
  "practice_emails",
  "practice_goals",
  "rate_limits",
  "record_settings_history",
  "sessions",
  "skill_request_links",
  "skill_requests",
  "stamps",
  "track_ranks",
  "unlinked_providers",
  "users",
  "verifications",
];

it("says what a reset does to every table, so a new one can't be forgotten", () => {
  const tables = Object.values(schema)
    .filter((value) => is(value, PgTable))
    .map((table) => getTableName(table as PgTable));
  expect(tables.sort()).toEqual([...CLEARED, ...KEPT].sort());
});

describe.skipIf(!url)("resetting progress against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createProgressStore(db);
  const recall = createRecallStore(db);
  const people = testUsers(db);

  afterAll(async () => {
    await people.removeAll();
    await database.close();
  });

  const review = (
    userId: string,
    trackId: string,
    at: Date,
    over: Partial<ReviewInput> = {},
    now = at,
  ) =>
    recall.review(
      userId,
      {
        id: randomUUID(),
        trackId,
        chapterId: "one",
        cardId: "card-a",
        cardVersion: 1,
        rating: "good",
        answeredAt: at,
        durationMs: 1000,
        ...over,
      },
      now,
    );

  const begin = (userId: string, trackId: string, at: Date) =>
    recall.start(
      userId,
      {
        trackId,
        chapterId: "one",
        cards: [
          { id: "card-a", version: 1 },
          { id: "card-b", version: 1 },
        ],
      },
      at,
    );

  /** Two cards with one review, and three sessions, two mistakes, and four marks */
  async function study(userId: string, trackId: string) {
    await begin(userId, trackId, START);
    expect((await review(userId, trackId, later(1))).kind).toBe("saved");
    const [missed, check, open] = [randomUUID(), randomUUID(), randomUUID()];
    const session = {
      userId,
      trackId,
      chapterId: "one",
      exerciseVersion: 1,
      kind: "coding",
      rubricId: "coding-practice",
      rubricVersion: 1,
      mode: "practice",
      startedAt: START,
    };
    await db.insert(practiceSessions).values([
      { ...session, id: missed, exerciseId: "x", finishedAt: later(5) },
      { ...session, id: check, exerciseId: "y", finishedAt: later(9) },
      { ...session, id: open, exerciseId: "z" },
    ]);
    await db
      .insert(practiceScores)
      .values({ sessionId: missed, criterionId: "correct", level: 2 });
    const [run] = await db
      .insert(practiceRuns)
      .values({
        sessionId: missed,
        language: "python",
        status: "pass",
        passed: 1,
        total: 1,
        tests: [],
        code: "pass",
        durationMs: 5,
      })
      .returning({ id: practiceRuns.id });
    await db
      .insert(practiceTime)
      .values({ id: randomUUID(), sessionId: missed, userId, seconds: 60 });
    const mistake = {
      userId,
      trackId,
      chapterId: "one",
      step: "recall-2",
      missedOn: "2026-12-02",
      dueOn: "2026-12-04",
    };
    const [exercise] = await db
      .insert(mistakes)
      .values([
        { ...mistake, exerciseId: "x", fromSessionId: missed },
        { ...mistake, cardId: "card-b" },
      ])
      .returning({ id: mistakes.id });
    const mistakeId = exercise?.id ?? "";
    await db.insert(mistakeRecalls).values({
      id: randomUUID(),
      mistakeId,
      round: 1,
      step: "recall-1",
      recalled: true,
      answeredOn: "2026-12-03",
    });
    await db.insert(transferChecks).values({
      userId,
      trackId,
      chapterId: "one",
      exerciseId: "y",
      fromSessionId: missed,
      checkSessionId: check,
      dueOn: "2026-12-05",
      doneAt: later(9),
    });
    const mark = { userId, earnedAt: later(9) };
    await db.insert(marks).values([
      {
        ...mark,
        reason: "debrief",
        key: `${trackId}/x`,
        points: 5,
        sessionId: missed,
      },
      {
        ...mark,
        reason: "coding-revision",
        key: `${trackId}/x/1`,
        points: 3,
        runId: run?.id,
      },
      {
        ...mark,
        reason: "mistake-corrected",
        key: mistakeId,
        points: 2,
        sessionId: check,
        mistakeId,
      },
    ]);
    return { mistakeId };
  }

  /** What a reset leaves alone */
  async function profile(userId: string) {
    await db.insert(learnerSettings).values({ userId, newCardsPerDay: 7 });
    await db.insert(practiceGoals).values({ userId, goal: 5 });
    await db.insert(practiceEmails).values({ userId, weeklySummary: true });
    await db.insert(awayWeeks).values({ userId, week: "2026-12-28" });
    await db.insert(recordSettingsHistory).values({
      userId,
      until: START,
      timeZone: "UTC",
      dayStartsAt: 4,
      goal: 3,
    });
    await db
      .insert(trackRanks)
      .values({ userId, trackId: "dsa", rank: "checked", reachedAt: START });
    await db
      .insert(stamps)
      .values({ userId, kind: "first-entry", key: "first", earnedAt: START });
    // No evidence, so nothing else would take it
    await db.insert(marks).values({
      userId,
      reason: "mock-loop",
      key: "loop",
      points: 20,
      earnedAt: START,
    });
  }

  /** Every row of the account's in each table, as text, so any change shows */
  async function rowsOf(userId: string) {
    const sessionIds = sql`(select id from practice_sessions where user_id = ${userId})`;
    const mistakeIds = sql`(select id from mistakes where user_id = ${userId})`;
    const from: Record<string, ReturnType<typeof sql>> = {
      practice_scores: sql`practice_scores t where session_id in ${sessionIds}`,
      practice_runs: sql`practice_runs t where session_id in ${sessionIds}`,
      mistake_recalls: sql`mistake_recalls t where mistake_id in ${mistakeIds}`,
      users: sql`users t where id = ${userId}`,
    };
    const tables = [
      ...CLEARED,
      "away_weeks",
      "jobs",
      "learner_settings",
      "practice_emails",
      "practice_goals",
      "record_settings_history",
      "stamps",
      "track_ranks",
      "users",
    ];
    const rows: Record<string, string[]> = {};
    for (const table of tables) {
      const source =
        from[table] ??
        sql`${sql.identifier(table)} t where user_id = ${userId}`;
      const found = await db.execute<{ row: string }>(
        sql`select t::text as row from ${source}`,
      );
      rows[table] = [...found].map(({ row }) => row).sort();
    }
    return rows;
  }

  it("counts each track, and everything", async () => {
    const userId = await people.create();
    await study(userId, "dsa");
    await study(userId, "system-design");
    await profile(userId);
    const { tracks, everything } = await store.counts(userId);
    const each = { cards: 2, attempts: 3, mistakes: 2, marks: 11 };
    expect(Object.fromEntries(tracks)).toEqual({
      dsa: each,
      "system-design": each,
    });
    // The mock loop's marks belong to no track
    expect(everything).toEqual({
      cards: 4,
      attempts: 6,
      mistakes: 4,
      marks: 42,
    });
    const nobody = await store.counts(await people.create());
    expect(nobody.tracks.size).toBe(0);
    expect(nobody.everything).toEqual({
      cards: 0,
      attempts: 0,
      mistakes: 0,
      marks: 0,
    });
  });

  it("clears one track and nothing else, for this account alone", async () => {
    const [anna, bryn] = [await people.create(), await people.create()];
    await study(anna, "system-design");
    await profile(anna);
    const without = await rowsOf(anna);
    await study(anna, "dsa");
    await study(bryn, "dsa");
    await profile(bryn);
    const theirs = await rowsOf(bryn);

    await store.reset(anna, "dsa", later(20));
    expect(await rowsOf(anna)).toEqual(without);
    expect(await rowsOf(bryn)).toEqual(theirs);

    // Sent twice, it does nothing more
    await store.reset(anna, "dsa", later(21));
    expect(await rowsOf(anna)).toEqual(without);
  });

  it("clears every track, and keeps stamps, ranks, settings, and the goal", async () => {
    const [anna, bryn] = [await people.create(), await people.create()];
    await profile(anna);
    const before = await rowsOf(anna);
    for (const trackId of ["dsa", "system-design"]) {
      await study(anna, trackId);
      await study(bryn, trackId);
    }
    const theirs = await rowsOf(bryn);

    await store.reset(anna, null, later(20));
    const after = await rowsOf(anna);
    expect(after).toEqual({ ...before, marks: [] });
    for (const table of CLEARED) expect(after[table], table).toEqual([]);
    expect(await rowsOf(bryn)).toEqual(theirs);
  });

  it("starts a saved job's cards again as new when everything goes", async () => {
    const userId = await people.create();
    const jobId = randomUUID();
    await db.insert(jobs).values({
      id: jobId,
      userId,
      requestId: randomUUID(),
      readStartedAt: START,
      title: "Editor",
      company: "Example",
      posting: "Text",
      status: "confirmed",
    });
    const key = { trackId: COMPANY_TRACK, chapterId: jobId };
    await recall.start(
      userId,
      { ...key, cards: [{ id: "fact", version: 3 }] },
      START,
    );
    // An unanswered company card has nothing to clear
    expect((await store.counts(userId)).everything.cards).toBe(0);
    await review(userId, COMPANY_TRACK, later(1), {
      ...key,
      cardId: "fact",
      cardVersion: 3,
    });
    expect((await store.counts(userId)).everything.cards).toBe(1);

    await store.reset(userId, null, later(20));
    const [card] = await recall.cards(userId);
    expect(card).toMatchObject({ ...key, cardId: "fact", cardVersion: 3 });
    expect(card?.card.scheduleStatus).toBe("new");
    expect(card?.addedAt).toEqual(later(20));
    expect((await store.counts(userId)).everything.cards).toBe(0);
    expect((await rowsOf(userId)).jobs).toHaveLength(1);
  });

  it("never saves an answer to a card from before the reset", async () => {
    const userId = await people.create();
    await begin(userId, "dsa", START);
    const saved = {
      id: randomUUID(),
      answeredAt: later(1),
      addedAt: START,
    };
    expect((await review(userId, "dsa", later(1), saved)).kind).toBe("saved");
    await store.reset(userId, "dsa", later(20));
    expect((await review(userId, "dsa", later(21), saved)).kind).toBe(
      "not_found",
    );

    await begin(userId, "dsa", later(30));
    const late = later(40);
    // One already saved once, and one the phone held
    for (const id of [saved.id, randomUUID()]) {
      const held = { ...saved, id };
      expect((await review(userId, "dsa", later(1), held, late)).kind).toBe(
        "not_found",
      );
      // An older phone build says only when it was answered
      const older = { ...held, addedAt: null };
      expect((await review(userId, "dsa", later(1), older, late)).kind).toBe(
        "not_found",
      );
    }
    // Given after the reset by a phone that didn't know, to a card that's gone
    const unaware = { addedAt: START, answeredAt: later(35) };
    expect((await review(userId, "dsa", later(35), unaware, late)).kind).toBe(
      "not_found",
    );
    expect(await db.$count(recallReviews, sql`user_id = ${userId}`)).toBe(0);
    expect(await db.$count(marks, sql`user_id = ${userId}`)).toBe(0);

    // The new card still takes its own answer, even from a clock that runs an hour slow
    const slow = { addedAt: later(30), answeredAt: later(-29) };
    expect((await review(userId, "dsa", late, slow, late)).kind).toBe("saved");
  });

  it("refuses a recall and an undo for work a reset cleared", async () => {
    const userId = await people.create();
    const { mistakeId } = await study(userId, "dsa");
    const id = randomUUID();
    await review(userId, "dsa", later(2), { id, cardId: "card-b" });
    await store.reset(userId, "dsa", later(20));
    expect((await recall.undo(userId, id, later(21))).kind).toBe("not_found");
    const result = await createMistakeStore(db).recall(
      userId,
      mistakeId,
      { id: randomUUID(), step: "recall-2", recalled: true },
      "2026-12-04",
      later(21),
      true,
    );
    expect(result.kind).toBe("not_found");
  });

  it("leaves nothing behind when answers and resets arrive together", async () => {
    const userId = await people.create();
    for (let round = 0; round < 10; round++) {
      const at = later(round * 10);
      await begin(userId, "dsa", at);
      const results = await Promise.allSettled([
        review(userId, "dsa", at, { addedAt: at }),
        store.reset(userId, "dsa", at),
        review(userId, "dsa", at, { addedAt: at, cardId: "card-b" }),
        store.reset(userId, null, at),
        review(userId, "dsa", at, { addedAt: at, rating: "again" }),
      ]);
      expect(results.filter(({ status }) => status === "rejected")).toEqual([]);
      const rows = await rowsOf(userId);
      for (const table of CLEARED) expect(rows[table], table).toEqual([]);
    }
  });

  it("clears nothing at all when part of it fails", async () => {
    const userId = await people.create();
    await study(userId, "dsa");
    const before = await rowsOf(userId);
    // A date Postgres can't store stops the last step, after everything was deleted
    await recall.start(
      userId,
      {
        trackId: COMPANY_TRACK,
        chapterId: randomUUID(),
        cards: [{ id: "fact", version: 1 }],
      },
      START,
    );
    await expect(
      store.reset(userId, null, new Date(Number.NaN)),
    ).rejects.toThrow();
    const after = await rowsOf(userId);
    expect(after.recall_cards).toHaveLength(3);
    expect({ ...after, recall_cards: [] }).toEqual({
      ...before,
      recall_cards: [],
    });
  });
});
