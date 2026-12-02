import { randomUUID } from "node:crypto";
import { SQL_ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { practiceRuns, practiceSessions, practiceTime } from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import {
  createPracticeStore,
  type NewPracticeSession,
  type NewRun,
} from "./practice-store.ts";

const url = process.env.TEST_DATABASE_URL;

const MINUTE = 60 * 1000;
const start = new Date("2026-12-02T14:00:00Z");
const later = (ms: number) => new Date(start.getTime() + ms);

const LIMITS = { maxRuns: 3, deadlineGraceMs: 30_000, listed: 20 };

describe.skipIf(!url)("practice store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createPracticeStore(db, LIMITS);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const coding = (
    userId: string,
    over: Partial<NewPracticeSession> = {},
  ): NewPracticeSession => ({
    id: randomUUID(),
    userId,
    trackId: "dsa",
    chapterId: "arrays-and-hashing",
    exerciseId: "price-pair",
    exerciseVersion: 2,
    kind: "coding",
    rubricId: "coding-practice",
    rubricVersion: 3,
    mode: "practice",
    startedAt: start,
    endsAt: null,
    ...over,
  });

  const rehearsal = (userId: string) =>
    coding(userId, {
      exerciseId: "unified-data-api",
      kind: "design",
      rubricId: "design-review",
      mode: "rehearsal",
      endsAt: later(45 * MINUTE),
    });

  const run = (over: Partial<NewRun> = {}): NewRun => ({
    language: "typescript",
    status: "fail",
    tests: [
      { name: "finds the pair", status: "pass" },
      { name: "no pair", status: "fail" },
    ],
    code: "export function pricePair() {}",
    durationMs: 900,
    ranAt: later(MINUTE),
    ...over,
  });

  const finish = { scores: { approach: 3 }, total: 3, max: 4, passed: false };

  it("starts a session with the versions it began on", async () => {
    const userId = await users.create();
    const result = await store.start(coding(userId));
    expect(result.kind).toBe("started");
    if (result.kind === "id_reused") return;
    expect(result.session).toMatchObject({
      exerciseVersion: 2,
      rubricVersion: 3,
      startedAt: start,
      finishedAt: null,
      runs: [],
      scores: {},
    });
  });

  it("resumes the open session for the same exercise and mode", async () => {
    const userId = await users.create();
    const first = await store.start(coding(userId));
    const again = await store.start(coding(userId));
    expect(again.kind).toBe("resumed");
    if (first.kind === "id_reused" || again.kind === "id_reused") return;
    expect(again.session.id).toBe(first.session.id);
  });

  it("makes one session when the same start is retried", async () => {
    const userId = await users.create();
    const input = coding(userId);
    const [a, b] = await Promise.all([store.start(input), store.start(input)]);
    expect([a.kind, b.kind].sort()).toEqual(["resumed", "started"]);
    const rows = await db
      .select()
      .from(practiceSessions)
      .where(eq(practiceSessions.userId, userId));
    expect(rows).toHaveLength(1);
  });

  it("won't reuse an id that belongs to a finished or someone else's session", async () => {
    const owner = await users.create();
    const other = await users.create();
    const input = coding(owner);
    await store.start(input);
    await store.finish(owner, input.id, finish, later(MINUTE));
    expect((await store.start({ ...input, userId: owner })).kind).toBe(
      "id_reused",
    );
    expect((await store.start({ ...input, userId: other })).kind).toBe(
      "id_reused",
    );
  });

  it("gives nothing to anyone but the owner", async () => {
    const owner = await users.create();
    const other = await users.create();
    const input = coding(owner);
    await store.start(input);
    expect(await store.session(other, input.id)).toBeNull();
    expect((await store.addRun(other, input.id, run())).kind).toBe("not_found");
    expect((await store.lock(other, input.id, "x", start)).kind).toBe(
      "not_found",
    );
    expect((await store.finish(other, input.id, finish, start)).kind).toBe(
      "not_found",
    );
    const listed = await store.list(other, "dsa", "price-pair");
    expect(listed.open).toEqual([]);
    expect(await store.session(owner, input.id)).not.toBeNull();
  });

  it("saves runs with their counts and code, and stops at the cap", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    const saved = await store.addRun(userId, input.id, run());
    expect(saved).toMatchObject({
      kind: "saved",
      run: { passed: 1, total: 2 },
    });
    await store.addRun(userId, input.id, run());
    await store.addRun(userId, input.id, run());
    expect((await store.addRun(userId, input.id, run())).kind).toBe("full");
    const [stored] = await db
      .select({ code: practiceRuns.code })
      .from(practiceRuns)
      .where(eq(practiceRuns.sessionId, input.id));
    expect(stored?.code).toBe("export function pricePair() {}");
    const session = await store.session(userId, input.id);
    expect(session?.runs).toHaveLength(3);
    expect(session?.runs[0]).not.toHaveProperty("code");
  });

  it("refuses code over 64 KB in the database too", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await expect(
      store.addRun(userId, input.id, run({ code: "é".repeat(32769) })),
    ).rejects.toThrow();
  });

  it("only saves runs to an open coding session", async () => {
    const userId = await users.create();
    const design = rehearsal(userId);
    await store.start(design);
    expect((await store.addRun(userId, design.id, run())).kind).toBe(
      "not_coding",
    );
    const input = coding(userId);
    await store.start(input);
    await store.finish(userId, input.id, finish, later(MINUTE));
    expect((await store.addRun(userId, input.id, run())).kind).toBe(
      "already_finished",
    );
  });

  it("locks a rehearsal answer before the deadline and its grace", async () => {
    const userId = await users.create();
    const input = rehearsal(userId);
    await store.start(input);
    const locked = await store.lock(
      userId,
      input.id,
      "My answer",
      later(45 * MINUTE + 20_000),
    );
    expect(locked).toMatchObject({
      kind: "locked",
      session: { answer: "My answer", lockedAt: later(45 * MINUTE) },
    });
    // A retry leaves the first lock as it was
    const again = await store.lock(
      userId,
      input.id,
      "Changed",
      later(50 * MINUTE),
    );
    expect(again).toMatchObject({
      kind: "locked",
      session: { answer: "My answer" },
    });
  });

  it("drops a rehearsal answer that comes after the grace", async () => {
    const userId = await users.create();
    const input = rehearsal(userId);
    await store.start(input);
    const late = await store.lock(
      userId,
      input.id,
      "Too late",
      later(45 * MINUTE + 31_000),
    );
    expect(late).toMatchObject({
      kind: "too_late",
      session: { answer: null, lockedAt: later(45 * MINUTE) },
    });
  });

  it("finishes a rehearsal only once it's locked", async () => {
    const userId = await users.create();
    const input = rehearsal(userId);
    await store.start(input);
    expect((await store.finish(userId, input.id, finish, start)).kind).toBe(
      "not_locked",
    );
    await store.lock(userId, input.id, "Answer", later(MINUTE));
    const done = await store.finish(
      userId,
      input.id,
      finish,
      later(2 * MINUTE),
    );
    expect(done).toMatchObject({
      kind: "finished",
      session: { answer: "Answer", scores: { approach: 3 }, passed: false },
    });
  });

  it("can't change a finished session", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await store.finish(
      userId,
      input.id,
      { ...finish, cause: "code-bug", lesson: "  Check empty input first  " },
      later(MINUTE),
    );
    expect(
      (await store.finish(userId, input.id, finish, later(2 * MINUTE))).kind,
    ).toBe("already_finished");
    const session = await store.session(userId, input.id);
    expect(session).toMatchObject({
      cause: "code-bug",
      lesson: "Check empty input first",
      finishedAt: later(MINUTE),
    });
  });

  it("lists finished sessions newest first, without answers or runs", async () => {
    const userId = await users.create();
    for (const minutes of [1, 2]) {
      const input = { ...coding(userId), startedAt: later(minutes * MINUTE) };
      await store.start(input);
      await store.finish(userId, input.id, finish, later(10 * MINUTE));
    }
    const open = coding(userId);
    await store.start(open);
    const listed = await store.list(userId, "dsa", "price-pair");
    expect(listed.open.map((s) => s.id)).toEqual([open.id]);
    expect(listed.finished.map((s) => s.startedAt)).toEqual([
      later(2 * MINUTE),
      later(MINUTE),
    ]);
    expect(listed.finished[0]).not.toHaveProperty("answer");
  });

  it("keeps attack strings as plain text", async () => {
    const userId = await users.create();
    for (const attack of SQL_ATTACKS) {
      const input = coding(userId, { kind: "design" });
      await store.start(input);
      await store.finish(
        userId,
        input.id,
        { ...finish, answer: attack, lesson: attack.slice(0, 200) },
        later(MINUTE),
      );
      const session = await store.session(userId, input.id);
      expect(session?.answer).toBe(attack);
    }
  });

  it("saves time in parts, once for each part, up to a day", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    const part = { id: randomUUID(), seconds: 600 };
    expect(await store.addTime(userId, input.id, part, later(MINUTE))).toEqual({
      kind: "saved",
      activeSeconds: 600,
    });
    // A retry of the same part counts once
    expect(await store.addTime(userId, input.id, part, later(MINUTE))).toEqual({
      kind: "saved",
      activeSeconds: 600,
    });
    expect(
      await store.addTime(
        userId,
        input.id,
        { id: randomUUID(), seconds: 86_400 },
        later(2 * MINUTE),
      ),
    ).toEqual({ kind: "saved", activeSeconds: 86_400 });
    expect(
      await store.addTime(
        userId,
        input.id,
        { id: randomUUID(), seconds: 5 },
        later(3 * MINUTE),
      ),
    ).toEqual({ kind: "saved", activeSeconds: 86_400 });
  });

  it("adds time only to the owner's open session", async () => {
    const owner = await users.create();
    const other = await users.create();
    const input = coding(owner);
    await store.start(input);
    const part = () => ({ id: randomUUID(), seconds: 60 });
    expect(await store.addTime(other, input.id, part(), later(MINUTE))).toEqual(
      { kind: "not_found" },
    );
    await store.finish(owner, input.id, finish, later(MINUTE));
    expect(await store.addTime(owner, input.id, part(), later(MINUTE))).toEqual(
      { kind: "already_finished" },
    );
  });

  it("tops up the saved parts when the session finishes", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await store.addTime(
      userId,
      input.id,
      { id: randomUUID(), seconds: 600 },
      later(MINUTE),
    );
    const done = await store.finish(
      userId,
      input.id,
      { ...finish, activeSeconds: 900 },
      later(20 * MINUTE),
    );
    expect(done.kind === "finished" && done.session.activeSeconds).toBe(900);
    const parts = await db
      .select({ seconds: practiceTime.seconds, savedAt: practiceTime.savedAt })
      .from(practiceTime)
      .where(eq(practiceTime.sessionId, input.id))
      .orderBy(practiceTime.savedAt);
    expect(parts).toEqual([
      { seconds: 600, savedAt: later(MINUTE) },
      { seconds: 300, savedAt: later(20 * MINUTE) },
    ]);
  });

  it("keeps the saved time when a finish counts less", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await store.addTime(
      userId,
      input.id,
      { id: randomUUID(), seconds: 600 },
      later(MINUTE),
    );
    const done = await store.finish(
      userId,
      input.id,
      { ...finish, activeSeconds: 100 },
      later(20 * MINUTE),
    );
    expect(done.kind === "finished" && done.session.activeSeconds).toBe(600);
    expect(await store.timeSince(userId, start)).toBe(600);
  });

  it("sums only the learner's own time since a moment", async () => {
    const userId = await users.create();
    const other = await users.create();
    const mine = coding(userId);
    const theirs = coding(other);
    await store.start(mine);
    await store.start(theirs);
    const add = (who: string, id: string, seconds: number, at: Date) =>
      store.addTime(who, id, { id: randomUUID(), seconds }, at);
    await add(userId, mine.id, 300, later(MINUTE));
    await add(userId, mine.id, 120, later(60 * MINUTE));
    await add(other, theirs.id, 999, later(60 * MINUTE));
    expect(await store.timeSince(userId, start)).toBe(420);
    expect(await store.timeSince(userId, later(30 * MINUTE))).toBe(120);
    expect(await store.timeSince(userId, later(61 * MINUTE))).toBe(0);
  });

  const check = (exerciseId: string, dueOn: string) => ({
    trackId: "dsa",
    chapterId: "arrays-and-hashing",
    exerciseId,
    dueOn,
  });

  it("sets a transfer check when a session finishes, and not twice", async () => {
    const userId = await users.create();
    const first = coding(userId);
    await store.start(first);
    const done = await store.finish(
      userId,
      first.id,
      finish,
      later(MINUTE),
      check("pairs-with-gap", "2026-12-05"),
    );
    expect(done.kind === "finished" && done.session.setCheck).toEqual(
      check("pairs-with-gap", "2026-12-05"),
    );
    const again = coding(userId);
    await store.start(again);
    const second = await store.finish(
      userId,
      again.id,
      finish,
      later(2 * MINUTE),
      check("pairs-with-gap", "2026-12-08"),
    );
    expect(second.kind === "finished" && second.session.setCheck).toBeNull();
    expect(await store.openCheck(userId, "dsa", "pairs-with-gap")).toEqual(
      check("pairs-with-gap", "2026-12-05"),
    );
  });

  it("makes a session on or after the day the check, and finishing completes it", async () => {
    const userId = await users.create();
    const first = coding(userId);
    await store.start(first);
    await store.finish(
      userId,
      first.id,
      finish,
      later(MINUTE),
      check("pairs-with-gap", "2026-12-05"),
    );
    const sibling = (over: Partial<NewPracticeSession> = {}) =>
      coding(userId, { exerciseId: "pairs-with-gap", ...over });

    // A day early it's ordinary practice, which sets its own sibling's check
    const early = sibling();
    const started = await store.start(early, "2026-12-04");
    expect(started.kind !== "id_reused" && started.session.checkFor).toBeNull();
    await store.finish(
      userId,
      early.id,
      finish,
      later(2 * MINUTE),
      check("price-pair", "2026-12-07"),
    );
    expect(
      await store.openCheck(userId, "dsa", "pairs-with-gap"),
    ).not.toBeNull();

    const onTheDay = sibling();
    const checking = await store.start(onTheDay, "2026-12-05");
    expect(checking.kind !== "id_reused" && checking.session.checkFor).toBe(
      "price-pair",
    );
    const done = await store.finish(
      userId,
      onTheDay.id,
      finish,
      later(3 * MINUTE),
      check("price-pair", "2026-12-08"),
    );
    // The check is done, and it sets nothing new
    expect(done.kind === "finished" && done.session.checkFor).toBe(
      "price-pair",
    );
    expect(done.kind === "finished" && done.session.setCheck).toBeNull();
    expect(await store.openCheck(userId, "dsa", "pairs-with-gap")).toBeNull();
    expect(await store.openCheck(userId, "dsa", "price-pair")).toEqual(
      check("price-pair", "2026-12-07"),
    );
  });

  it("lists checks once they're due, for the owner only", async () => {
    const userId = await users.create();
    const other = await users.create();
    const first = coding(userId);
    await store.start(first);
    await store.finish(
      userId,
      first.id,
      finish,
      later(MINUTE),
      check("pairs-with-gap", "2026-12-05"),
    );
    expect(await store.dueChecks(userId, "2026-12-04")).toEqual([]);
    const due = await store.dueChecks(userId, "2026-12-05");
    expect(due).toEqual([
      {
        id: expect.any(String),
        ...check("pairs-with-gap", "2026-12-05"),
        forExerciseId: "price-pair",
      },
    ]);
    expect(await store.dueChecks(userId, "2026-12-20")).toHaveLength(1);
    expect(await store.dueChecks(other, "2026-12-20")).toEqual([]);
    expect(await store.openCheck(other, "dsa", "pairs-with-gap")).toBeNull();
  });

  it("goes with the account", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await store.addRun(userId, input.id, run());
    await store.addTime(
      userId,
      input.id,
      { id: randomUUID(), seconds: 60 },
      later(MINUTE),
    );
    await users.removeAll();
    const rows = await db
      .select()
      .from(practiceRuns)
      .where(eq(practiceRuns.sessionId, input.id));
    expect(rows).toEqual([]);
    const time = await db
      .select()
      .from(practiceTime)
      .where(eq(practiceTime.sessionId, input.id));
    expect(time).toEqual([]);
  });
});
