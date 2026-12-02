import { randomUUID } from "node:crypto";
import { SQL_ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { practiceRuns, practiceSessions } from "../db/schema.ts";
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

  it("goes with the account", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await store.addRun(userId, input.id, run());
    await users.removeAll();
    const rows = await db
      .select()
      .from(practiceRuns)
      .where(eq(practiceRuns.sessionId, input.id));
    expect(rows).toEqual([]);
  });
});
