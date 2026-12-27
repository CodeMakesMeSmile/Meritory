import { randomUUID } from "node:crypto";
import { HTML_ATTACKS, SQL_ATTACKS } from "@meritory/security-testing";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { practiceRuns, practiceSessions, practiceTime } from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import {
  createPracticeStore,
  type FinishInput,
  type NewPracticeSession,
  type NewRun,
  rehearsalWork,
  type ScheduledCheck,
} from "./practice-store.ts";

const url = process.env.TEST_DATABASE_URL;

const MINUTE = 60 * 1000;
const start = new Date("2026-12-02T14:00:00Z");
const later = (ms: number) => new Date(start.getTime() + ms);

const LIMITS = { maxRuns: 3, deadlineGraceMs: 30_000, listed: 20 };

describe.skipIf(!url)("practice store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const made = createPracticeStore(db, LIMITS);
  /** Finishes with no mistakes to move on, which have their own tests */
  const store = {
    ...made,
    finish: (
      userId: string,
      id: string,
      input: FinishInput,
      now: Date,
      next: ScheduledCheck | null = null,
    ) =>
      made.finish(userId, id, input, now, next, {
        today: "2026-12-02",
        uncheckable: [],
      }),
  };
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
    chapterId: "splitting-amounts",
    exerciseId: "share-the-bill",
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
      exerciseId: "group-trip-costs",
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
    code: "export function shareBill() {}",
    durationMs: 900,
    ranAt: later(MINUTE),
    ...over,
  });

  const finish = { scores: { approach: 3 }, total: 3, max: 4, passed: false };

  async function startedPractice(userId: string) {
    const input = coding(userId, { exerciseId: "council-seats" });
    await store.start(input);
    return input;
  }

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

  it("keeps a mixed practice session apart from the chapter page's", async () => {
    const userId = await users.create();
    const other = await users.create();
    const plain = await store.start(coding(userId));
    const mixed = await store.start(coding(userId, { mixed: true }));
    const again = await store.start(coding(userId, { mixed: true }));
    if (
      plain.kind === "id_reused" ||
      mixed.kind === "id_reused" ||
      again.kind === "id_reused"
    )
      throw new Error("A start was refused");
    expect(mixed.kind).toBe("started");
    expect(mixed.session.id).not.toBe(plain.session.id);
    expect([plain.session.mixed, mixed.session.mixed]).toEqual([false, true]);
    expect(again.kind).toBe("resumed");
    expect(again.session.id).toBe(mixed.session.id);
    await store.start(coding(other, { mixed: true }));

    expect((await store.openMixed(userId)).map(({ id }) => id)).toEqual([
      mixed.session.id,
    ]);
    await store.finish(userId, mixed.session.id, finish, later(MINUTE));
    expect(await store.openMixed(userId)).toEqual([]);
    expect((await store.finished(userId)).map(({ mixed }) => mixed)).toEqual([
      true,
    ]);
  });

  it("refuses a mixed rehearsal in the database", async () => {
    const userId = await users.create();
    await expect(
      db.insert(practiceSessions).values({
        ...rehearsal(userId),
        mixed: true,
      }),
    ).rejects.toThrow();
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
    const listed = await store.list(other, "dsa", "share-the-bill");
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
    expect(stored?.code).toBe("export function shareBill() {}");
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

  const timedCoding = (userId: string) =>
    coding(userId, { mode: "rehearsal", endsAt: later(30 * MINUTE) });

  const APPROACH = { plan: "One pass with a map", cost: "O(n) time" };
  const TS = { language: "typescript" as const, code: "export {}" };

  it("keeps a coding rehearsal's approach and code as JSON in its answer", async () => {
    const userId = await users.create();
    const input = timedCoding(userId);
    await store.start(input);
    expect(
      (await store.saveCodeDraft(userId, input.id, TS, later(MINUTE))).kind,
    ).toBe("no_approach");
    const padded = { plan: `  ${APPROACH.plan}\n`, cost: ` ${APPROACH.cost} ` };
    const saved = await store.saveApproach(userId, input.id, padded, start);
    expect(saved).toMatchObject({
      kind: "saved",
      session: { answer: '{"plan":"One pass with a map","cost":"O(n) time"}' },
    });
    expect(
      (await store.saveApproach(userId, input.id, APPROACH, later(MINUTE)))
        .kind,
    ).toBe("saved");
    expect(
      (
        await store.saveApproach(
          userId,
          input.id,
          { ...APPROACH, plan: "Sort first" },
          later(MINUTE),
        )
      ).kind,
    ).toBe("already_given");
    expect(
      (await store.saveCodeDraft(userId, input.id, TS, later(MINUTE))).kind,
    ).toBe("saved");
    expect((await store.session(userId, input.id))?.answer).toBe(
      '{"plan":"One pass with a map","cost":"O(n) time","language":"typescript","code":"export {}"}',
    );
  });

  it("keeps attack strings in an approach and code as plain text", async () => {
    const userId = await users.create();
    const input = timedCoding(userId);
    await store.start(input);
    const plan = [...SQL_ATTACKS, ...HTML_ATTACKS].join("\n");
    const cost = `${SQL_ATTACKS[2]} ${HTML_ATTACKS[0]}`;
    const code = { language: "python" as const, code: plan };
    await store.saveApproach(userId, input.id, { plan, cost }, start);
    await store.saveCodeDraft(userId, input.id, code, later(MINUTE));
    const session = await store.session(userId, input.id);
    expect(rehearsalWork(session?.answer ?? null)).toEqual({
      plan,
      cost,
      ...code,
    });
  });

  it("reads nothing from an answer that isn't a rehearsal's work", () => {
    for (const answer of [null, "", "A written answer", "[]", '{"plan":1}']) {
      expect(rehearsalWork(answer)).toBeNull();
    }
    expect(
      rehearsalWork('{"plan":"p","cost":"c","language":"ruby","code":7}'),
    ).toEqual({ plan: "p", cost: "c" });
  });

  it("locks rehearsal code on what came in time", async () => {
    const userId = await users.create();
    const onTime = timedCoding(userId);
    await store.start(onTime);
    await store.saveApproach(userId, onTime.id, APPROACH, start);
    const locked = await store.lockCode(
      userId,
      onTime.id,
      TS,
      later(30 * MINUTE + 20_000),
    );
    expect(locked).toMatchObject({
      kind: "locked",
      code: TS,
      session: { lockedAt: later(30 * MINUTE) },
    });
    // A retry leaves the first lock as it was
    const again = await store.lockCode(
      userId,
      onTime.id,
      { ...TS, code: "changed" },
      later(31 * MINUTE),
    );
    expect(again).toMatchObject({ kind: "locked", code: TS });
    await store.finish(userId, onTime.id, finish, later(32 * MINUTE));

    const late = timedCoding(userId);
    await store.start(late);
    await store.saveApproach(userId, late.id, APPROACH, start);
    const draft = { language: "python" as const, code: "pass" };
    await store.saveCodeDraft(userId, late.id, draft, later(29 * MINUTE));
    expect(
      (
        await store.saveCodeDraft(
          userId,
          late.id,
          TS,
          later(30 * MINUTE + 31_000),
        )
      ).kind,
    ).toBe("too_late");
    expect(
      await store.lockCode(userId, late.id, TS, later(30 * MINUTE + 31_000)),
    ).toMatchObject({
      kind: "locked",
      code: draft,
      session: { lockedAt: later(30 * MINUTE) },
    });
    expect(
      (await store.saveCodeDraft(userId, late.id, TS, later(MINUTE))).kind,
    ).toBe("locked");
  });

  it("locks with no code when the approach never came, once time is up", async () => {
    const userId = await users.create();
    const input = timedCoding(userId);
    await store.start(input);
    // With time left the approach can still come, so nothing locks
    for (const at of [later(MINUTE), later(30 * MINUTE - 1)]) {
      expect((await store.lockCode(userId, input.id, TS, at)).kind).toBe(
        "no_approach",
      );
    }
    expect(await store.session(userId, input.id)).toMatchObject({
      lockedAt: null,
      answer: null,
    });
    const locked = await store.lockCode(
      userId,
      input.id,
      TS,
      later(30 * MINUTE),
    );
    expect(locked).toMatchObject({
      kind: "locked",
      code: { language: "typescript", code: "" },
      session: {
        lockedAt: later(30 * MINUTE),
        answer: '{"plan":"","cost":"","language":"typescript","code":""}',
      },
    });
    expect(
      (await store.saveApproach(userId, input.id, APPROACH, later(MINUTE)))
        .kind,
    ).toBe("locked");
  });

  it("saves a locked rehearsal's one run, for its owner only", async () => {
    const userId = await users.create();
    const other = await users.create();
    const input = timedCoding(userId);
    await store.start(input);
    expect((await store.addHiddenRun(userId, input.id, run())).kind).toBe(
      "not_locked",
    );
    expect((await store.addRun(userId, input.id, run())).kind).toBe(
      "rehearsal",
    );
    await store.saveApproach(userId, input.id, APPROACH, start);
    await store.lockCode(userId, input.id, TS, later(MINUTE));
    expect((await store.addHiddenRun(other, input.id, run())).kind).toBe(
      "not_found",
    );
    const saved = await store.addHiddenRun(userId, input.id, run());
    expect(saved).toMatchObject({
      kind: "saved",
      run: { passed: 1, total: 2 },
    });
    const again = await store.addHiddenRun(
      userId,
      input.id,
      run({ status: "pass", ranAt: later(2 * MINUTE) }),
    );
    expect(again).toMatchObject({
      kind: "already_ran",
      run: { status: "fail", passed: 1 },
    });
    expect((await store.session(userId, input.id))?.runs).toHaveLength(1);
    const practice = coding(userId, { exerciseId: "council-seats" });
    await store.start(practice);
    expect((await store.addHiddenRun(userId, practice.id, run())).kind).toBe(
      "not_locked",
    );
  });

  it("keeps the written routes and the coding ones apart", async () => {
    const userId = await users.create();
    const written = rehearsal(userId);
    const timed = timedCoding(userId);
    await store.start(written);
    await store.start(timed);
    expect((await store.lock(userId, timed.id, "x", start)).kind).toBe(
      "coding",
    );
    expect((await store.saveDraft(userId, timed.id, "x", start)).kind).toBe(
      "coding",
    );
    for (const id of [written.id, (await startedPractice(userId)).id]) {
      expect((await store.saveApproach(userId, id, APPROACH, start)).kind).toBe(
        "not_coding_rehearsal",
      );
      expect((await store.saveCodeDraft(userId, id, TS, start)).kind).toBe(
        "not_coding_rehearsal",
      );
      expect((await store.lockCode(userId, id, TS, start)).kind).toBe(
        "not_coding_rehearsal",
      );
    }
  });

  it("says whether an exercise's rehearsal is still on the clock", async () => {
    const userId = await users.create();
    const other = await users.create();
    const key = [userId, "dsa", "share-the-bill"] as const;
    expect(await store.openRehearsal(...key, start)).toBeNull();
    const input = timedCoding(userId);
    await store.start(input);
    expect(await store.openRehearsal(...key, later(MINUTE))).toEqual({
      id: input.id,
      running: true,
    });
    expect(
      await store.openRehearsal(other, "dsa", "share-the-bill", start),
    ).toBeNull();
    expect(
      await store.openRehearsal(...key, later(30 * MINUTE + 31_000)),
    ).toEqual({ id: input.id, running: false });
    await store.saveApproach(userId, input.id, APPROACH, start);
    await store.lockCode(userId, input.id, TS, later(MINUTE));
    expect(await store.openRehearsal(...key, later(2 * MINUTE))).toEqual({
      id: input.id,
      running: false,
    });
    await store.finish(userId, input.id, finish, later(3 * MINUTE));
    expect(await store.openRehearsal(...key, later(4 * MINUTE))).toBeNull();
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
    expect(await store.finished(userId)).toMatchObject([
      {
        mode: "rehearsal",
        endsAt: later(45 * MINUTE),
        lockedAt: later(MINUTE),
        total: 3,
        max: 4,
      },
    ]);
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
    const listed = await store.list(userId, "dsa", "share-the-bill");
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
    chapterId: "splitting-amounts",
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
      check("council-seats", "2026-12-05"),
    );
    expect(done.kind === "finished" && done.session.setCheck).toEqual(
      check("council-seats", "2026-12-05"),
    );
    const again = coding(userId);
    await store.start(again);
    const second = await store.finish(
      userId,
      again.id,
      finish,
      later(2 * MINUTE),
      check("council-seats", "2026-12-08"),
    );
    expect(second.kind === "finished" && second.session.setCheck).toBeNull();
    expect(await store.openCheck(userId, "dsa", "council-seats")).toEqual(
      check("council-seats", "2026-12-05"),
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
      check("council-seats", "2026-12-05"),
    );
    const sibling = (over: Partial<NewPracticeSession> = {}) =>
      coding(userId, { exerciseId: "council-seats", ...over });

    // A day early it's ordinary practice, which sets its own sibling's check
    const early = sibling();
    const started = await store.start(early, "2026-12-04");
    expect(started.kind !== "id_reused" && started.session.checkFor).toBeNull();
    await store.finish(
      userId,
      early.id,
      finish,
      later(2 * MINUTE),
      check("share-the-bill", "2026-12-07"),
    );
    expect(
      await store.openCheck(userId, "dsa", "council-seats"),
    ).not.toBeNull();

    const onTheDay = sibling();
    const checking = await store.start(onTheDay, "2026-12-05");
    expect(checking.kind !== "id_reused" && checking.session.checkFor).toBe(
      "share-the-bill",
    );
    const done = await store.finish(
      userId,
      onTheDay.id,
      finish,
      later(3 * MINUTE),
      check("share-the-bill", "2026-12-08"),
    );
    // The check is done, and it sets nothing new
    expect(done.kind === "finished" && done.session.checkFor).toBe(
      "share-the-bill",
    );
    expect(done.kind === "finished" && done.session.setCheck).toBeNull();
    expect(await store.openCheck(userId, "dsa", "council-seats")).toBeNull();
    expect(await store.openCheck(userId, "dsa", "share-the-bill")).toEqual(
      check("share-the-bill", "2026-12-07"),
    );
  });

  it("makes a session opened early and picked up on the day the check", async () => {
    const userId = await users.create();
    const first = coding(userId);
    await store.start(first);
    await store.finish(
      userId,
      first.id,
      finish,
      later(MINUTE),
      check("council-seats", "2026-12-05"),
    );
    const early = coding(userId, { exerciseId: "council-seats" });
    const opened = await store.start(early, "2026-12-04");
    expect(opened.kind !== "id_reused" && opened.session.checkFor).toBeNull();
    const again = await store.start(
      coding(userId, { exerciseId: "council-seats" }),
      "2026-12-05",
    );
    expect(again).toMatchObject({
      kind: "resumed",
      session: { id: early.id, checkFor: "share-the-bill" },
    });
    await store.finish(userId, early.id, finish, later(2 * MINUTE));
    expect(await store.openCheck(userId, "dsa", "council-seats")).toBeNull();
  });

  it("never makes a coding rehearsal the check, which waits for practice", async () => {
    const userId = await users.create();
    const first = coding(userId);
    await store.start(first);
    await store.finish(
      userId,
      first.id,
      finish,
      later(MINUTE),
      check("council-seats", "2026-12-05"),
    );
    const timed = coding(userId, {
      exerciseId: "council-seats",
      mode: "rehearsal",
      endsAt: later(30 * MINUTE),
    });
    expect(await store.start(timed, "2026-12-05")).toMatchObject({
      kind: "started",
      session: { checkFor: null },
    });
    // Picked up again on a later day, it still isn't the check
    const again = await store.start(
      { ...timed, id: randomUUID() },
      "2026-12-06",
    );
    expect(again).toMatchObject({
      kind: "resumed",
      session: { id: timed.id, checkFor: null },
    });
    await store.saveApproach(userId, timed.id, APPROACH, start);
    await store.lockCode(userId, timed.id, TS, later(2 * MINUTE));
    const done = await store.finish(
      userId,
      timed.id,
      finish,
      later(3 * MINUTE),
    );
    expect(done).toMatchObject({
      kind: "finished",
      session: { checkFor: null },
    });
    expect(await store.dueChecks(userId, "2026-12-06")).toMatchObject([
      { exerciseId: "council-seats", dueOn: "2026-12-05" },
    ]);
    const practice = await store.start(
      coding(userId, { exerciseId: "council-seats" }),
      "2026-12-06",
    );
    expect(practice.kind !== "id_reused" && practice.session.checkFor).toBe(
      "share-the-bill",
    );
  });

  it("keeps a rehearsal draft for a lock that comes after the grace", async () => {
    const userId = await users.create();
    const other = await users.create();
    const input = rehearsal(userId);
    await store.start(input);
    const draft = (answer: string, at: Date, who = userId) =>
      store.saveDraft(who, input.id, answer, at);
    expect((await draft("x", later(MINUTE), other)).kind).toBe("not_found");
    expect((await draft("So far", later(44 * MINUTE))).kind).toBe("saved");
    expect((await draft("Late", later(45 * MINUTE + 31_000))).kind).toBe(
      "too_late",
    );
    const late = await store.lock(
      userId,
      input.id,
      "Late",
      later(45 * MINUTE + 31_000),
    );
    expect(late).toMatchObject({
      kind: "locked",
      session: { answer: "So far", lockedAt: later(45 * MINUTE) },
    });
    expect((await draft("Changed", later(46 * MINUTE))).kind).toBe("locked");
    const practice = coding(userId);
    await store.start(practice);
    expect(
      (await store.saveDraft(userId, practice.id, "x", later(MINUTE))).kind,
    ).toBe("not_rehearsal");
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
      check("council-seats", "2026-12-05"),
    );
    expect(await store.dueChecks(userId, "2026-12-04")).toEqual([]);
    const due = await store.dueChecks(userId, "2026-12-05");
    expect(due).toEqual([
      {
        id: expect.any(String),
        ...check("council-seats", "2026-12-05"),
        forExerciseId: "share-the-bill",
      },
    ]);
    expect(await store.dueChecks(userId, "2026-12-20")).toHaveLength(1);
    expect(await store.dueChecks(other, "2026-12-20")).toEqual([]);
    expect(await store.openCheck(other, "dsa", "council-seats")).toBeNull();
  });

  it("lists a track's finished sessions with their last run and check", async () => {
    const userId = await users.create();
    const other = await users.create();
    const pass = run({
      status: "pass",
      tests: [{ name: "finds the pair", status: "pass" }],
    });
    const first = coding(userId);
    await store.start(first);
    await store.addRun(userId, first.id, pass);
    await store.addRun(userId, first.id, run({ ranAt: later(2 * MINUTE) }));
    await store.finish(
      userId,
      first.id,
      { ...finish, passed: true, lookedUp: false },
      later(3 * MINUTE),
      check("council-seats", "2026-12-05"),
    );
    const second = coding(userId, { exerciseId: "council-seats" });
    await store.start(second, "2026-12-05");
    await store.addRun(userId, second.id, run());
    await store.addRun(userId, second.id, {
      ...pass,
      ranAt: later(5 * MINUTE),
    });
    await store.finish(userId, second.id, finish, later(6 * MINUTE));
    // An open session, another track, and another learner stay out
    await store.start(coding(userId));
    const elsewhere = coding(userId, { trackId: "system-design" });
    await store.start(elsewhere);
    await store.finish(userId, elsewhere.id, finish, later(MINUTE));
    const theirs = coding(other);
    await store.start(theirs);
    await store.finish(other, theirs.id, finish, later(MINUTE));

    expect(await store.finishedIn(userId, "dsa")).toEqual([
      {
        trackId: "dsa",
        chapterId: "splitting-amounts",
        exerciseId: "council-seats",
        kind: "coding",
        mode: "practice",
        mixed: false,
        rubricId: "coding-practice",
        endsAt: null,
        lockedAt: null,
        finishedAt: later(6 * MINUTE),
        total: 3,
        max: 4,
        passed: false,
        lookedUp: null,
        testsPassed: true,
        transferCheck: true,
      },
      {
        trackId: "dsa",
        chapterId: "splitting-amounts",
        exerciseId: "share-the-bill",
        kind: "coding",
        mode: "practice",
        mixed: false,
        rubricId: "coding-practice",
        endsAt: null,
        lockedAt: null,
        finishedAt: later(3 * MINUTE),
        total: 3,
        max: 4,
        passed: true,
        lookedUp: false,
        // Only the last run counts
        testsPassed: false,
        transferCheck: false,
      },
    ]);
    for (const attack of SQL_ATTACKS) {
      expect(await store.finishedIn(userId, attack)).toEqual([]);
    }
    const everywhere = await store.finished(userId);
    expect(everywhere.map((session) => session.trackId)).toEqual([
      "dsa",
      "dsa",
      "system-design",
    ]);
  });

  it("refuses a finish worked out before the last run saved", async () => {
    const userId = await users.create();
    const input = coding(userId);
    await store.start(input);
    await store.addRun(userId, input.id, run());
    const stale = await store.finish(
      userId,
      input.id,
      { ...finish, runs: 0 },
      later(MINUTE),
    );
    expect(stale.kind).toBe("run_added");
    const fresh = await store.finish(
      userId,
      input.id,
      { ...finish, runs: 1 },
      later(MINUTE),
    );
    expect(fresh.kind).toBe("finished");
  });

  it("lets an account with a finished check be removed", async () => {
    const userId = await users.create();
    const first = coding(userId);
    await store.start(first);
    await store.finish(
      userId,
      first.id,
      finish,
      later(MINUTE),
      check("council-seats", "2026-12-05"),
    );
    const checking = coding(userId, { exerciseId: "council-seats" });
    await store.start(checking, "2026-12-05");
    await store.finish(userId, checking.id, finish, later(2 * MINUTE));
    await users.removeAll();
    const rows = await db
      .select()
      .from(practiceSessions)
      .where(eq(practiceSessions.userId, userId));
    expect(rows).toEqual([]);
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
