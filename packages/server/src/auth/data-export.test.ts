import { randomUUID } from "node:crypto";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import { ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  accounts,
  learnerSettings,
  mistakeRecalls,
  mistakes,
  practiceRuns,
  practiceScores,
  practiceSessions,
  recallReviews,
  sessions,
  users,
} from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import { createDataExport, EXPORT_FORMAT } from "./data-export.ts";

const url = process.env.TEST_DATABASE_URL;

const at = (iso: string) => new Date(iso);
const NOW = at("2026-12-23T15:00:00Z");

describe.skipIf(!url)("data export against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createDataExport(db);
  const people = testUsers(db);

  afterAll(async () => {
    await people.removeAll();
    await database.close();
  });

  /** One of everything a learner can make, marked so it's easy to find */
  async function fill(userId: string, mark: string) {
    const design = randomUUID();
    const coding = randomUUID();
    const open = randomUUID();
    const mistake = randomUUID();
    const review = randomUUID();
    const undo = randomUUID();
    const kept = randomUUID();
    await db.insert(practiceSessions).values([
      {
        id: design,
        userId,
        trackId: "design",
        chapterId: "caching",
        exerciseId: `cache-${mark}`,
        exerciseVersion: 2,
        kind: "design",
        rubricId: "design-review",
        rubricVersion: 3,
        mode: "rehearsal",
        startedAt: at("2026-12-01T14:00:00Z"),
        endsAt: at("2026-12-01T14:45:00Z"),
        lockedAt: at("2026-12-01T14:40:00Z"),
        finishedAt: at("2026-12-01T14:50:00Z"),
        activeSeconds: 2400,
        answer: `Answer ${mark}`,
        total: 6,
        max: 8,
        passed: false,
        cause: "out-of-time",
        lesson: `Lesson ${mark}`,
        lookedUp: false,
        explained: true,
      },
      {
        id: coding,
        userId,
        trackId: "dsa",
        chapterId: "arrays",
        exerciseId: `pair-${mark}`,
        exerciseVersion: 1,
        kind: "coding",
        rubricId: "coding-practice",
        rubricVersion: 1,
        mode: "practice",
        startedAt: at("2026-12-02T14:00:00Z"),
        finishedAt: at("2026-12-02T14:20:00Z"),
        firstPassSeconds: 600,
        total: 8,
        max: 8,
        passed: true,
      },
      {
        id: open,
        userId,
        trackId: "dsa",
        chapterId: "arrays",
        exerciseId: `open-${mark}`,
        exerciseVersion: 1,
        kind: "coding",
        rubricId: "coding-practice",
        rubricVersion: 1,
        mode: "practice",
        startedAt: at("2026-12-03T14:00:00Z"),
      },
    ]);
    await db.insert(practiceScores).values([
      { sessionId: design, criterionId: "requirements", level: 3 },
      { sessionId: design, criterionId: "trade-offs", level: 2 },
    ]);
    await db.insert(practiceRuns).values({
      sessionId: coding,
      language: "python",
      status: "pass",
      passed: 2,
      total: 2,
      tests: [
        { name: "finds the pair", status: "pass" },
        { name: "no pair", status: "pass" },
      ],
      code: `def pair(): return "${mark}"`,
      durationMs: 800,
      ranAt: at("2026-12-02T14:10:00Z"),
    });
    await db.insert(mistakes).values({
      id: mistake,
      userId,
      trackId: "design",
      chapterId: "caching",
      exerciseId: `cache-${mark}`,
      fromSessionId: design,
      step: "recall-2",
      missedOn: "2026-12-01",
      dueOn: "2026-12-04",
      createdAt: at("2026-12-01T14:50:00Z"),
    });
    await db.insert(mistakeRecalls).values({
      id: randomUUID(),
      mistakeId: mistake,
      round: 1,
      step: "recall-1",
      recalled: true,
      answeredOn: "2026-12-02",
    });
    const card = {
      userId,
      trackId: "dsa",
      chapterId: "arrays",
      cardVersion: 4,
      schedulerVersion: "fsrs-6",
    };
    await db.insert(recallReviews).values([
      {
        ...card,
        id: review,
        cardId: `card-${mark}`,
        rating: 1,
        state: 2,
        answeredAt: at("2026-12-05T13:00:00Z"),
        reviewTime: at("2026-12-05T13:00:00Z"),
        durationMs: 4000,
        revlog: { secret: mark },
        acceptedAt: at("2026-12-05T13:00:01Z"),
      },
      {
        ...card,
        id: undo,
        cardId: `card-${mark}`,
        undoes: review,
        acceptedAt: at("2026-12-05T13:00:05Z"),
      },
      {
        ...card,
        id: kept,
        cardId: `card-${mark}`,
        rating: 3,
        answeredAt: at("2026-12-05T13:00:10Z"),
        acceptedAt: at("2026-12-05T13:00:11Z"),
      },
    ]);
    return { ids: [design, coding, open, mistake, review, undo, kept] };
  }

  it("holds only the learner's own work, with no ids or sign-in secrets", async () => {
    const anna = await people.create();
    const other = await people.create();
    const mine = await fill(anna, "anna");
    const theirs = await fill(other, "bryn");
    await db.insert(sessions).values({
      userId: anna,
      token: "session-token-anna",
      expiresAt: at("2027-01-01T00:00:00Z"),
    });
    await db.insert(accounts).values({
      userId: anna,
      accountId: anna,
      providerId: "credential",
      password: "scrypt-hash-anna",
    });

    const data = await store.export(anna, NOW);
    const text = JSON.stringify(data);

    expect(data?.exportedAt).toBe(NOW.toISOString());
    expect(data?.format).toBe(EXPORT_FORMAT);
    expect(data?.account).toEqual({
      name: "Test",
      email: `test-${anna}@meritory.test`,
    });
    expect(text).not.toContain("bryn");
    expect(text).not.toContain(other);
    for (const id of [...mine.ids, ...theirs.ids]) {
      expect(text).not.toContain(id);
    }
    expect(text).not.toContain("session-token-anna");
    expect(text).not.toContain("scrypt-hash-anna");
    expect(text).not.toContain("revlog");
    expect(text).not.toMatch(/"(id|userId|sessionId|mistakeId)":/);
  });

  it("has each session with its answer or code and its Debrief", async () => {
    const anna = await people.create();
    await fill(anna, "anna");

    const data = await store.export(anna, NOW);

    expect(data?.practiceSessions).toEqual([
      {
        trackId: "design",
        chapterId: "caching",
        exerciseId: "cache-anna",
        exerciseVersion: 2,
        kind: "design",
        mode: "rehearsal",
        mixed: false,
        rubricId: "design-review",
        rubricVersion: 3,
        startedAt: "2026-12-01T14:00:00.000Z",
        endsAt: "2026-12-01T14:45:00.000Z",
        lockedAt: "2026-12-01T14:40:00.000Z",
        finishedAt: "2026-12-01T14:50:00.000Z",
        activeSeconds: 2400,
        firstPassSeconds: null,
        answer: "Answer anna",
        runs: [],
        debrief: {
          total: 6,
          max: 8,
          passed: false,
          scores: { requirements: 3, "trade-offs": 2 },
          cause: "out-of-time",
          lesson: "Lesson anna",
          lookedUp: false,
          explained: true,
        },
      },
      expect.objectContaining({
        exerciseId: "pair-anna",
        answer: null,
        runs: [
          {
            language: "python",
            status: "pass",
            passed: 2,
            total: 2,
            tests: [
              { name: "finds the pair", status: "pass" },
              { name: "no pair", status: "pass" },
            ],
            code: 'def pair(): return "anna"',
            durationMs: 800,
            ranAt: "2026-12-02T14:10:00.000Z",
          },
        ],
        debrief: expect.objectContaining({ passed: true, scores: {} }),
      }),
      expect.objectContaining({ exerciseId: "open-anna", debrief: null }),
    ]);
  });

  it("has mistakes with their recalls, and reviews with undos marked", async () => {
    const anna = await people.create();
    await fill(anna, "anna");

    const data = await store.export(anna, NOW);

    expect(data?.mistakes).toEqual([
      {
        trackId: "design",
        chapterId: "caching",
        exerciseId: "cache-anna",
        cardId: null,
        round: 1,
        step: "recall-2",
        missedOn: "2026-12-01",
        dueOn: "2026-12-04",
        closedAt: null,
        createdAt: "2026-12-01T14:50:00.000Z",
        recalls: [
          {
            round: 1,
            step: "recall-1",
            recalled: true,
            answeredOn: "2026-12-02",
          },
        ],
      },
    ]);
    expect(data?.recallReviews).toEqual([
      {
        trackId: "dsa",
        chapterId: "arrays",
        cardId: "card-anna",
        cardVersion: 4,
        rating: 1,
        answeredAt: "2026-12-05T13:00:00.000Z",
        durationMs: 4000,
        undone: true,
      },
      {
        trackId: "dsa",
        chapterId: "arrays",
        cardId: "card-anna",
        cardVersion: 4,
        rating: 3,
        answeredAt: "2026-12-05T13:00:10.000Z",
        durationMs: null,
        undone: false,
      },
    ]);
  });

  it("fills settings the learner left alone with the suggested values", async () => {
    const anna = await people.create();
    const empty = await store.export(anna, NOW);
    expect(empty).toMatchObject({
      settings: { ...SUGGESTED_SETTINGS, timeZone: "UTC", interviewDate: null },
      practiceSessions: [],
      mistakes: [],
      recallReviews: [],
    });

    await db.insert(learnerSettings).values({
      userId: anna,
      newCardsPerDay: 20,
      codeLanguage: "python",
    });
    await db
      .update(users)
      .set({ timeZone: "America/Toronto", interviewDate: "2027-01-15" })
      .where(eq(users.id, anna));
    const changed = await store.export(anna, NOW);
    expect(changed?.settings).toEqual({
      ...SUGGESTED_SETTINGS,
      newCardsPerDay: 20,
      codeLanguage: "python",
      timeZone: "America/Toronto",
      interviewDate: "2027-01-15",
    });
  });

  it("gives back stored text exactly", async () => {
    const anna = await people.create();
    for (const [index, attack] of ATTACKS.entries()) {
      await db.insert(practiceSessions).values({
        id: randomUUID(),
        userId: anna,
        trackId: "design",
        chapterId: "caching",
        exerciseId: "cache",
        exerciseVersion: 1,
        kind: "design",
        rubricId: "design-review",
        rubricVersion: 1,
        mode: "practice",
        startedAt: new Date(NOW.getTime() + index),
        finishedAt: NOW,
        answer: attack,
        lesson: attack.slice(0, 200),
      });
    }
    const data = await store.export(anna, NOW);
    expect(data?.practiceSessions.map(({ answer }) => answer)).toEqual(ATTACKS);
    expect(
      data?.practiceSessions.map(({ debrief }) => debrief?.lesson),
    ).toEqual(ATTACKS.map((attack) => attack.slice(0, 200)));
  });

  it("answers null for an account that's gone", async () => {
    expect(await store.export(randomUUID(), NOW)).toBeNull();
  });
});
