import { randomUUID } from "node:crypto";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import { ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  accounts,
  awayWeeks,
  companyFacts,
  companyLookups,
  jobRequirements,
  jobs,
  learnerSettings,
  marks,
  mistakeRecalls,
  mistakes,
  passkeys,
  practiceEmails,
  practiceGoals,
  practiceRuns,
  practiceScores,
  practiceSessions,
  recallReviews,
  recordSettingsHistory,
  sessions,
  skillRequestLinks,
  skillRequests,
  stamps,
  trackRanks,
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
    const markIds = [randomUUID(), randomUUID()];
    await db.insert(marks).values([
      {
        id: markIds[0],
        userId,
        reason: "debrief",
        key: `mark-key-${mark}`,
        points: 3,
        earnedAt: at("2026-12-01T14:50:00Z"),
        sessionId: design,
      },
      {
        id: markIds[1],
        userId,
        reason: "recall-review",
        key: `mark-key-${mark}-review`,
        points: 1,
        earnedAt: at("2026-12-05T13:00:10Z"),
        reviewId: kept,
      },
    ]);
    await db.insert(practiceGoals).values({ userId, goal: 5 });
    await db.insert(recordSettingsHistory).values([
      {
        userId,
        until: at("2026-12-07T05:00:00Z"),
        timeZone: `Zone/${mark}`,
        dayStartsAt: 4,
        goal: 3,
      },
      {
        userId,
        until: at("2026-12-14T05:00:00Z"),
        timeZone: "UTC",
        dayStartsAt: 0,
        goal: 4,
      },
    ]);
    await db.insert(awayWeeks).values([
      { userId, week: "2027-01-11", createdAt: at("2026-12-20T12:00:00Z") },
      { userId, week: "2026-12-28", createdAt: at("2026-12-20T12:00:00Z") },
    ]);
    await db.insert(trackRanks).values([
      {
        userId,
        trackId: `design-${mark}`,
        rank: "approved",
        reachedAt: at("2026-12-10T09:00:00Z"),
      },
      {
        userId,
        trackId: `dsa-${mark}`,
        rank: "checked",
        reachedAt: at("2026-12-06T09:00:00Z"),
      },
    ]);
    const stampIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await db.insert(stamps).values([
      {
        id: stampIds[0],
        userId,
        kind: "on-record",
        key: `stamp-key-${mark}-run`,
        weeks: 2,
        earnedAt: at("2026-12-14T05:00:00Z"),
      },
      {
        id: stampIds[1],
        userId,
        kind: "first-entry",
        key: `stamp-key-${mark}-first`,
        earnedAt: at("2026-12-01T14:50:00Z"),
      },
      {
        id: stampIds[2],
        userId,
        kind: "rank",
        key: `stamp-key-${mark}-rank`,
        trackId: `dsa-${mark}`,
        rank: "checked",
        earnedAt: at("2026-12-06T09:00:00Z"),
      },
      {
        id: stampIds[3],
        userId,
        kind: "retained",
        key: `stamp-key-${mark}-retained`,
        trackId: `design-${mark}`,
        skillId: `caching-${mark}`,
        earnedAt: at("2026-12-08T09:00:00Z"),
      },
    ]);
    await db.insert(practiceEmails).values({
      userId,
      weeklySummary: true,
      reminderDay: "thursday",
      summarySentFor: "2026-11-30",
      reminderSentFor: "2026-11-23",
    });
    return {
      ids: [
        design,
        coding,
        open,
        mistake,
        review,
        undo,
        kept,
        ...markIds,
        ...stampIds,
      ],
    };
  }

  it("holds only the learner's own work, with no ids or sign-in secrets", async () => {
    const anna = await people.create();
    const other = await people.create();
    const mine = await fill(anna, "anna");
    const theirs = await fill(other, "bryn");
    await db.insert(sessions).values([
      {
        userId: anna,
        token: "session-token-anna",
        createdAt: at("2026-12-20T09:00:00Z"),
        updatedAt: at("2026-12-22T09:00:00Z"),
        expiresAt: at("2027-01-01T00:00:00Z"),
        ipAddress: "203.0.113.7",
        userAgent: "Anna's browser",
      },
      {
        userId: other,
        token: "session-token-bryn",
        expiresAt: at("2027-01-01T00:00:00Z"),
        ipAddress: "198.51.100.9",
        userAgent: "Bryn's browser",
      },
    ]);
    await db.insert(accounts).values([
      {
        userId: anna,
        accountId: anna,
        providerId: "credential",
        password: "scrypt-hash-anna",
        createdAt: at("2026-09-01T12:00:00Z"),
      },
      {
        userId: anna,
        accountId: "github-account-number",
        providerId: "github",
        createdAt: at("2026-10-01T12:00:00Z"),
      },
      { userId: other, accountId: "bryn-google-number", providerId: "google" },
    ]);
    const passkey = (userId: string, name: string) => ({
      userId,
      name,
      publicKey: `public-key-${name}`,
      credentialID: `credential-${name}-${userId}`,
      counter: 0,
      deviceType: "multiDevice",
      backedUp: true,
      aaguid: `device-model-${name}`,
      createdAt: at("2026-12-01T12:00:00Z"),
    });
    await db
      .insert(passkeys)
      .values([passkey(anna, "Phone"), passkey(other, "bryn-laptop")]);

    const data = await store.export(anna, NOW);
    const text = JSON.stringify(data);

    expect(data?.exportedAt).toBe(NOW.toISOString());
    expect(data?.format).toBe(EXPORT_FORMAT);
    expect(data?.account).toEqual({
      name: "Test",
      email: `test-${anna}@meritory.test`,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    // Sign-in methods and devices are the learner's own, with nothing that signs anyone in
    expect(data?.signInMethods).toEqual([
      { method: "password", addedAt: "2026-09-01T12:00:00.000Z" },
      { method: "github", addedAt: "2026-10-01T12:00:00.000Z" },
      {
        method: "passkey",
        name: "Phone",
        addedAt: "2026-12-01T12:00:00.000Z",
      },
    ]);
    expect(data?.signIns).toEqual([
      {
        startedAt: "2026-12-20T09:00:00.000Z",
        lastUsedAt: "2026-12-22T09:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        ipAddress: "203.0.113.7",
        userAgent: "Anna's browser",
      },
    ]);
    for (const secret of [
      "github-account-number",
      "198.51.100.9",
      "Bryn's browser",
      "bryn-google-number",
      "public-key-",
      "credential-",
      "device-model-",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
    expect(text).not.toContain("bryn");
    expect(text).not.toContain(other);
    for (const id of [...mine.ids, ...theirs.ids]) {
      expect(text).not.toContain(id);
    }
    expect(text).not.toContain("session-token-anna");
    expect(text).not.toContain("scrypt-hash-anna");
    expect(text).not.toContain("revlog");
    expect(text).not.toContain("mark-key");
    expect(text).not.toContain("stamp-key");
    expect(text).not.toContain("2026-11-30");
    expect(text).not.toContain("2026-11-23");
    expect(text).not.toMatch(
      /"(id|userId|sessionId|mistakeId|reviewId|runId|key|summarySentFor|reminderSentFor|updatedAt)":/,
    );
  });

  it("has marks, the goal with its history, Away weeks, ranks, stamps, and emails", async () => {
    const anna = await people.create();
    const other = await people.create();
    await fill(anna, "anna");
    await fill(other, "bryn");

    const data = await store.export(anna, NOW);

    expect(data?.marks).toEqual([
      { reason: "debrief", points: 3, earnedAt: "2026-12-01T14:50:00.000Z" },
      {
        reason: "recall-review",
        points: 1,
        earnedAt: "2026-12-05T13:00:10.000Z",
      },
    ]);
    expect(data?.practiceGoal).toEqual({
      current: 5,
      history: [
        {
          until: "2026-12-07T05:00:00.000Z",
          timeZone: "Zone/anna",
          dayStartsAt: 4,
          goal: 3,
        },
        {
          until: "2026-12-14T05:00:00.000Z",
          timeZone: "UTC",
          dayStartsAt: 0,
          goal: 4,
        },
      ],
    });
    expect(data?.awayWeeks).toEqual([
      { week: "2026-12-28", createdAt: "2026-12-20T12:00:00.000Z" },
      { week: "2027-01-11", createdAt: "2026-12-20T12:00:00.000Z" },
    ]);
    expect(data?.ranks).toEqual([
      {
        trackId: "dsa-anna",
        rank: "checked",
        reachedAt: "2026-12-06T09:00:00.000Z",
      },
      {
        trackId: "design-anna",
        rank: "approved",
        reachedAt: "2026-12-10T09:00:00.000Z",
      },
    ]);
    expect(data?.stamps).toEqual([
      {
        kind: "first-entry",
        trackId: null,
        skillId: null,
        rank: null,
        weeks: null,
        earnedAt: "2026-12-01T14:50:00.000Z",
      },
      {
        kind: "rank",
        trackId: "dsa-anna",
        skillId: null,
        rank: "checked",
        weeks: null,
        earnedAt: "2026-12-06T09:00:00.000Z",
      },
      {
        kind: "retained",
        trackId: "design-anna",
        skillId: "caching-anna",
        rank: null,
        weeks: null,
        earnedAt: "2026-12-08T09:00:00.000Z",
      },
      {
        kind: "on-record",
        trackId: null,
        skillId: null,
        rank: null,
        weeks: 2,
        earnedAt: "2026-12-14T05:00:00.000Z",
      },
    ]);
    expect(data?.practiceEmails).toEqual({
      weeklySummary: true,
      reminderDay: "thursday",
    });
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
      marks: [],
      practiceGoal: { current: null, history: [] },
      awayWeeks: [],
      ranks: [],
      stamps: [],
      practiceEmails: { weeklySummary: false, reminderDay: null },
      jobs: [],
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

  it("has each job with its posting and its match, and no one else's", async () => {
    const anna = await people.create();
    const other = await people.create();
    const job = randomUUID();
    const theirs = randomUUID();
    const base = {
      company: "Larkspur Payments",
      interviewOn: null,
      status: "confirmed",
      requestId: randomUUID(),
      readStartedAt: NOW,
    };
    await db.insert(jobs).values([
      {
        ...base,
        id: job,
        userId: anna,
        title: "Backend Developer",
        posting: "Design REST APIs",
        active: true,
        confirmedAt: NOW,
        createdAt: NOW,
      },
      {
        ...base,
        id: theirs,
        userId: other,
        title: "bryn job",
        posting: "bryn",
      },
    ]);
    await db.insert(jobRequirements).values({
      jobId: job,
      position: 0,
      quote: "Design REST APIs",
      required: true,
      trackId: "design",
      chapterId: "apis",
      skillId: "api-design",
    });
    const [asked] = await db
      .insert(skillRequests)
      .values({ name: "Kotlin", key: `kotlin ${randomUUID()}` })
      .returning({ id: skillRequests.id });
    await db.insert(skillRequestLinks).values([
      {
        requestId: asked?.id ?? "",
        jobId: job,
        userId: anna,
        quote: "Kotlin",
        createdAt: NOW,
      },
      {
        requestId: asked?.id ?? "",
        jobId: theirs,
        userId: other,
        quote: "bryn line",
      },
    ]);
    await db.insert(companyLookups).values([
      {
        jobId: job,
        website: "https://larkspur.example",
        status: "found",
        requestId: randomUUID(),
        startedAt: NOW,
      },
    ]);
    await db.insert(companyFacts).values([
      {
        jobId: job,
        position: 0,
        fact: "Founded in 2014.",
        quote: "Since 2014.",
        url: "https://larkspur.example/about",
        fromCompany: true,
        foundOn: "2026-12-23",
        kept: true,
        question: "When was it founded?",
        cardVersion: 1,
      },
      {
        jobId: job,
        position: 1,
        fact: "My recruiter is Sam.",
        mine: true,
        kept: true,
      },
      { jobId: theirs, position: 0, fact: "bryn fact", mine: true },
    ]);

    const data = await store.export(anna, NOW);
    expect(data?.jobs).toEqual([
      {
        title: "Backend Developer",
        company: "Larkspur Payments",
        interviewOn: null,
        posting: "Design REST APIs",
        status: "confirmed",
        active: true,
        createdAt: NOW.toISOString(),
        confirmedAt: NOW.toISOString(),
        requirements: [
          {
            quote: "Design REST APIs",
            required: true,
            trackId: "design",
            chapterId: "apis",
            skillId: "api-design",
            added: false,
          },
        ],
        requests: [
          {
            quote: "Kotlin",
            status: "requested",
            requestedAt: NOW.toISOString(),
          },
        ],
        companyWebsite: "https://larkspur.example",
        companyFacts: [
          {
            fact: "Founded in 2014.",
            quote: "Since 2014.",
            url: "https://larkspur.example/about",
            fromCompany: true,
            foundOn: "2026-12-23",
            kept: true,
            edited: false,
            mine: false,
            question: "When was it founded?",
            inRecall: true,
          },
          {
            fact: "My recruiter is Sam.",
            quote: null,
            url: null,
            fromCompany: false,
            foundOn: null,
            kept: true,
            edited: false,
            mine: true,
            question: null,
            inRecall: false,
          },
        ],
      },
    ]);
    expect(JSON.stringify(data)).not.toContain("bryn");
  });

  it("has a coding rehearsal's approach and code as it's stored", async () => {
    const anna = await people.create();
    const answer = JSON.stringify({
      plan: `One pass with a map ${ATTACKS[0]}`,
      cost: "O(n) time",
      language: "python",
      code: "class Solution: pass",
    });
    await db.insert(practiceSessions).values({
      id: randomUUID(),
      userId: anna,
      trackId: "dsa",
      chapterId: "arrays",
      exerciseId: "pair",
      exerciseVersion: 1,
      kind: "coding",
      rubricId: "coding-practice",
      rubricVersion: 1,
      mode: "rehearsal",
      startedAt: NOW,
      endsAt: new Date(NOW.getTime() + 30 * 60_000),
      lockedAt: new Date(NOW.getTime() + 20 * 60_000),
      answer,
    });
    const data = await store.export(anna, NOW);
    expect(data?.practiceSessions).toMatchObject([
      { kind: "coding", mode: "rehearsal", answer },
    ]);
  });

  it("answers null for an account that's gone", async () => {
    expect(await store.export(randomUUID(), NOW)).toBeNull();
  });
});
