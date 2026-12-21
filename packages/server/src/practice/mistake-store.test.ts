import { randomUUID } from "node:crypto";
import { HTML_ATTACKS, SQL_ATTACKS } from "@meritory/security-testing";
import { count, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  mistakeRecalls,
  mistakes,
  practiceSessions,
  users as usersTable,
} from "../db/schema.ts";
import { testUsers } from "../testing.ts";
import { createMistakeStore, type StoredMistake } from "./mistake-store.ts";
import { createPracticeStore } from "./practice-store.ts";

const url = process.env.TEST_DATABASE_URL;

const NOW = new Date("2026-12-02T14:00:00Z");
const MISSED = "share-the-bill";
const SIBLING = "council-seats";

describe.skipIf(!url)("mistake store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const practice = createPracticeStore(db, {
    maxRuns: 3,
    deadlineGraceMs: 30_000,
    listed: 20,
  });
  const store = createMistakeStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const key = { trackId: "dsa", chapterId: "splitting-amounts" };

  interface Attempt {
    today: string;
    passed?: boolean | null;
    cause?: string;
    lesson?: string;
    /** The mistake this session checks, when it's the one due */
    checks?: string;
    uncheckable?: string[];
  }

  /** Starts and finishes a session, which would set a check 3 days out by itself */
  async function attempt(userId: string, exerciseId: string, on: Attempt) {
    const passed = on.passed === undefined ? false : on.passed;
    const started = await practice.start(
      {
        id: randomUUID(),
        userId,
        ...key,
        exerciseId,
        exerciseVersion: 1,
        kind: "design",
        rubricId: "design-review",
        rubricVersion: 1,
        mode: "practice",
        startedAt: NOW,
        endsAt: null,
      },
      on.today,
      on.checks,
    );
    if (started.kind === "id_reused") throw new Error("The id was taken");
    const finished = await practice.finish(
      userId,
      started.session.id,
      {
        scores: {},
        total: 0,
        max: 0,
        passed,
        cause: passed === false ? (on.cause ?? "code-bug") : undefined,
        lesson: on.lesson,
      },
      NOW,
      { ...key, exerciseId: `${exerciseId}-next`, dueOn: "2027-01-01" },
      { today: on.today, uncheckable: on.uncheckable ?? [] },
    );
    if (finished.kind !== "finished") throw new Error(finished.kind);
    return finished.session;
  }

  async function onlyMistake(userId: string): Promise<StoredMistake> {
    const open = await store.open(userId);
    expect(open).toHaveLength(1);
    return open[0] as StoredMistake;
  }

  const recall = (
    userId: string,
    mistakeId: string,
    step: "recall-1" | "recall-2",
    today: string,
    over: { id?: string; recalled?: boolean; canCheck?: boolean } = {},
  ) =>
    store.recall(
      userId,
      mistakeId,
      { id: over.id ?? randomUUID(), step, recalled: over.recalled ?? true },
      today,
      NOW,
      over.canCheck ?? true,
    );

  /** A mistake whose transfer check is due on December 9 */
  async function atCheck(userId: string) {
    await attempt(userId, MISSED, { today: "2026-12-02", lesson: "Old line" });
    const { id } = await onlyMistake(userId);
    await recall(userId, id, "recall-1", "2026-12-03");
    await recall(userId, id, "recall-2", "2026-12-05");
    return id;
  }

  it("keeps a miss with its cause and line, and sets no transfer check", async () => {
    const userId = await users.create();
    const session = await attempt(userId, MISSED, {
      today: "2026-12-02",
      cause: "missed-edge-case",
      lesson: "Test the empty list first",
    });
    expect(session.setCheck).toBeNull();
    expect(await onlyMistake(userId)).toEqual({
      id: expect.any(String),
      ...key,
      exerciseId: MISSED,
      cardId: null,
      step: "recall-1",
      dueOn: "2026-12-03",
      missedOn: "2026-12-02",
      recall1On: null,
      recall2On: null,
      cause: "missed-edge-case",
      line: "Test the empty list first",
      lineExerciseId: MISSED,
      cardDueAt: null,
    });
  });

  it("leaves passes, time, and nerves to the transfer check 3 days later", async () => {
    const userId = await users.create();
    for (const [exerciseId, on] of [
      ["a", { passed: true }],
      ["b", { cause: "out-of-time" }],
      ["c", { cause: "froze" }],
      ["d", { passed: null }],
    ] as const) {
      const session = await attempt(userId, exerciseId, {
        today: "2026-12-02",
        ...on,
      });
      expect(session.setCheck?.exerciseId, exerciseId).toBe(
        `${exerciseId}-next`,
      );
    }
    expect(await store.open(userId)).toEqual([]);
  });

  it("goes through both recalls to a check, each dated from the one before", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02" });
    const { id } = await onlyMistake(userId);
    // A day late, so everything after it moves too
    expect(await recall(userId, id, "recall-1", "2026-12-04")).toEqual({
      kind: "saved",
      next: { step: "recall-2", dueOn: "2026-12-06" },
    });
    expect(await recall(userId, id, "recall-2", "2026-12-06")).toEqual({
      kind: "saved",
      next: { step: "check", dueOn: "2026-12-10" },
    });
    expect(await onlyMistake(userId)).toMatchObject({
      recall1On: "2026-12-04",
      recall2On: "2026-12-06",
      step: "check",
    });
  });

  it("keeps a missed recall due until it's right", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02" });
    const { id } = await onlyMistake(userId);
    const missed = { recalled: false };
    for (let tries = 0; tries < 2; tries++) {
      expect(
        await recall(userId, id, "recall-1", "2026-12-03", missed),
      ).toEqual({
        kind: "saved",
        next: { step: "recall-1", dueOn: "2026-12-03" },
      });
    }
    expect((await onlyMistake(userId)).recall1On).toBeNull();
    await recall(userId, id, "recall-1", "2026-12-03");
    expect(await onlyMistake(userId)).toMatchObject({
      step: "recall-2",
      recall1On: "2026-12-03",
    });
  });

  it("refuses a recall that's early, out of turn, or for the check", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02" });
    const { id } = await onlyMistake(userId);
    const notDue = { kind: "not_due" };
    expect(await recall(userId, id, "recall-1", "2026-12-02")).toEqual(notDue);
    expect(await recall(userId, id, "recall-2", "2026-12-03")).toEqual(notDue);
    await recall(userId, id, "recall-1", "2026-12-03");
    // The second tab still shows Recall 1
    expect(await recall(userId, id, "recall-1", "2026-12-03")).toEqual(notDue);
    await recall(userId, id, "recall-2", "2026-12-05");
    expect(await recall(userId, id, "recall-2", "2026-12-09")).toEqual(notDue);
  });

  it("counts a retried save once, and refuses its id for anything else", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02" });
    const { id: mistakeId } = await onlyMistake(userId);
    const id = randomUUID();
    const saved = {
      kind: "saved",
      next: { step: "recall-2", dueOn: "2026-12-05" },
    };
    // Both are sent in the same moment, then once more a day later
    const both = await Promise.all([
      recall(userId, mistakeId, "recall-1", "2026-12-03", { id }),
      recall(userId, mistakeId, "recall-1", "2026-12-03", { id }),
    ]);
    expect(both).toEqual([saved, saved]);
    expect(
      await recall(userId, mistakeId, "recall-1", "2026-12-04", { id }),
    ).toEqual(saved);
    const [rows] = await db
      .select({ saved: count() })
      .from(mistakeRecalls)
      .where(eq(mistakeRecalls.mistakeId, mistakeId));
    expect(rows?.saved).toBe(1);

    const reused = { kind: "id_reused" };
    expect(
      await recall(userId, mistakeId, "recall-1", "2026-12-03", {
        id,
        recalled: false,
      }),
    ).toEqual(reused);
    const other = await users.create();
    await attempt(other, MISSED, { today: "2026-12-02" });
    expect(
      await recall(
        other,
        (await onlyMistake(other)).id,
        "recall-1",
        "2026-12-03",
        { id },
      ),
    ).toEqual(reused);
  });

  it("gives nothing to anyone but the owner", async () => {
    const [owner, other] = [await users.create(), await users.create()];
    const id = await atCheck(owner);
    expect(await store.open(other)).toEqual([]);
    expect(await store.solved(other)).toEqual(new Map());
    expect(await recall(other, id, "recall-2", "2026-12-05")).toEqual({
      kind: "not_found",
    });
    // Someone else's mistake can't be checked or closed either
    const session = await attempt(other, SIBLING, {
      today: "2026-12-09",
      passed: true,
      checks: id,
      uncheckable: [id],
    });
    expect(session.checkFor).toBeNull();
    expect((await onlyMistake(owner)).step).toBe("check");
  });

  it("starts the same mistake over when its exercise is missed again", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02", lesson: "Old line" });
    const { id } = await onlyMistake(userId);
    await recall(userId, id, "recall-1", "2026-12-03");
    await attempt(userId, MISSED, {
      today: "2026-12-04",
      cause: "wrong-invariant",
      lesson: "New line",
    });
    expect(await onlyMistake(userId)).toMatchObject({
      id,
      step: "recall-1",
      missedOn: "2026-12-04",
      dueOn: "2026-12-05",
      recall1On: null,
      cause: "wrong-invariant",
      line: "New line",
    });
  });

  it("isn't changed by passing its exercise again, or by time or nerves", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02", lesson: "My line" });
    const before = await onlyMistake(userId);
    for (const on of [
      { passed: true },
      { cause: "froze" },
      { cause: "out-of-time" },
    ]) {
      const session = await attempt(userId, MISSED, {
        today: "2026-12-04",
        ...on,
      });
      expect(session.setCheck).toBeNull();
      expect(await onlyMistake(userId)).toEqual(before);
    }
  });

  it("closes when its transfer check passes, which counts as one", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    const session = await attempt(userId, SIBLING, {
      today: "2026-12-09",
      passed: true,
      checks: id,
    });
    expect(session).toMatchObject({ checkFor: MISSED, setCheck: null });
    expect(await store.open(userId)).toEqual([]);
    expect(
      (await practice.finished(userId)).map((done) => [
        done.exerciseId,
        done.transferCheck,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [SIBLING, true],
        [MISSED, false],
      ]),
    );
    // A later miss is a new mistake
    await attempt(userId, MISSED, { today: "2026-12-20" });
    expect((await onlyMistake(userId)).id).not.toBe(id);
  });

  it("goes back to Recall 1 with the new line when its check is missed", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    await attempt(userId, SIBLING, {
      today: "2026-12-10",
      cause: "wrong-invariant",
      lesson: "Line from the check",
      checks: id,
    });
    // Only this one, so the sibling isn't a mistake of its own
    expect(await onlyMistake(userId)).toMatchObject({
      id,
      exerciseId: MISSED,
      step: "recall-1",
      dueOn: "2026-12-11",
      missedOn: "2026-12-10",
      recall1On: null,
      recall2On: null,
      cause: "wrong-invariant",
      line: "Line from the check",
      lineExerciseId: SIBLING,
    });
  });

  it("asks the check again in 3 days when time or nerves got in the way", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    for (const [cause, today, dueOn] of [
      ["froze", "2026-12-09", "2026-12-12"],
      ["out-of-time", "2026-12-12", "2026-12-15"],
    ] as const) {
      await attempt(userId, SIBLING, { today, cause, checks: id });
      expect(await onlyMistake(userId)).toMatchObject({
        step: "check",
        dueOn,
        line: "Old line",
        recall1On: "2026-12-03",
        recall2On: "2026-12-05",
      });
    }
  });

  it("stays due when the rubric changed during its check", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    await attempt(userId, SIBLING, {
      today: "2026-12-10",
      passed: null,
      checks: id,
    });
    expect(await onlyMistake(userId)).toMatchObject({
      step: "check",
      dueOn: "2026-12-09",
    });
  });

  it("leaves the checked exercise's own mistake alone", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    await attempt(userId, SIBLING, { today: "2026-12-08" });
    const own = (await store.open(userId)).find((m) => m.id !== id);
    await attempt(userId, SIBLING, { today: "2026-12-09", checks: id });
    const after = await store.open(userId);
    expect(after.find((m) => m.id === own?.id)).toEqual(own);
    expect(after.find((m) => m.id === id)?.step).toBe("recall-1");
  });

  it("makes a session the check only once the check is due", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    const open = {
      userId,
      ...key,
      exerciseId: SIBLING,
      exerciseVersion: 1,
      kind: "design" as const,
      rubricId: "design-review",
      rubricVersion: 1,
      mode: "practice" as const,
      startedAt: NOW,
      endsAt: null,
    };
    const early = await practice.start(
      { ...open, id: randomUUID() },
      "2026-12-08",
      id,
    );
    expect(early).toMatchObject({
      kind: "started",
      session: { checkFor: null },
    });
    // Picked up again on the day, so now it's the check
    expect(
      await practice.start({ ...open, id: randomUUID() }, "2026-12-09", id),
    ).toMatchObject({ kind: "resumed", session: { checkFor: MISSED } });
  });

  it("does one session for a check it owes twice", async () => {
    const userId = await users.create();
    // A pass set a check on this exercise, and a mistake wants the same one
    await attempt(userId, "council", { today: "2026-12-01", passed: true });
    const id = await atCheck(userId);
    const session = await attempt(userId, "council-next", {
      today: "2027-01-02",
      passed: true,
      checks: id,
    });
    expect(session.checkFor).toBe(MISSED);
    expect(await store.open(userId)).toEqual([]);
    expect(await practice.dueChecks(userId, "2027-01-02")).toEqual([]);
  });

  it("closes after Recall 2 when nothing unsolved is left to check it", async () => {
    const userId = await users.create();
    await attempt(userId, MISSED, { today: "2026-12-02" });
    const { id } = await onlyMistake(userId);
    const none = { canCheck: false };
    // Recall 2 still comes first
    expect(await recall(userId, id, "recall-1", "2026-12-03", none)).toEqual({
      kind: "saved",
      next: { step: "recall-2", dueOn: "2026-12-05" },
    });
    const last = randomUUID();
    const closed = { kind: "saved", next: null };
    const second = { ...none, id: last };
    expect(await recall(userId, id, "recall-2", "2026-12-05", second)).toEqual(
      closed,
    );
    expect(await store.open(userId)).toEqual([]);
    // The answer was lost on the way back, so the app sends it again
    expect(await recall(userId, id, "recall-2", "2026-12-05", second)).toEqual(
      closed,
    );
  });

  it("closes one waiting on a check when its last exercise is solved", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    await attempt(userId, "early", { today: "2026-12-06" });
    const early = (await store.open(userId)).find((m) => m.id !== id);
    await attempt(userId, SIBLING, {
      today: "2026-12-07",
      passed: true,
      uncheckable: [id, early?.id ?? ""],
    });
    // The one still in its recalls stays
    expect((await store.open(userId)).map((m) => m.id)).toEqual([early?.id]);
  });

  it("starts one mistake when two sessions miss at once", async () => {
    const userId = await users.create();
    const sessions = ["practice", "rehearsal"] as const;
    const ids = await Promise.all(
      sessions.map(async (mode) => {
        const id = randomUUID();
        const timed = mode === "rehearsal";
        await practice.start({
          id,
          userId,
          ...key,
          exerciseId: MISSED,
          exerciseVersion: 1,
          kind: "design",
          rubricId: "design-review",
          rubricVersion: 1,
          mode,
          startedAt: NOW,
          endsAt: timed ? new Date(NOW.getTime() + 60_000) : null,
        });
        if (timed) await practice.lock(userId, id, "x", NOW);
        return id;
      }),
    );
    await Promise.all(
      ids.map((id) =>
        practice.finish(
          userId,
          id,
          { scores: {}, total: 0, max: 0, passed: false, cause: "code-bug" },
          NOW,
          null,
          { today: "2026-12-02", uncheckable: [] },
        ),
      ),
    );
    expect(await onlyMistake(userId)).toMatchObject({ step: "recall-1" });
  });

  it("lists what's solved by track, looked up or not", async () => {
    const userId = await users.create();
    await attempt(userId, "a", { today: "2026-12-02", passed: true });
    await attempt(userId, "a", { today: "2026-12-03", passed: true });
    await attempt(userId, "b", { today: "2026-12-02" });
    await attempt(userId, "c", { today: "2026-12-02", passed: null });
    await db
      .update(practiceSessions)
      .set({ lookedUp: true })
      .where(eq(practiceSessions.userId, userId));
    expect(await store.solved(userId)).toEqual(
      new Map([["dsa", new Set(["a"])]]),
    );
  });

  it("keeps attack strings as plain text", async () => {
    const userId = await users.create();
    for (const attack of [...SQL_ATTACKS, ...HTML_ATTACKS]) {
      const line = attack.replace(/\s+/g, " ").trim().slice(0, 140);
      await attempt(userId, MISSED, { today: "2026-12-02", lesson: line });
      expect((await onlyMistake(userId)).line).toBe(line.trim());
    }
  });

  it("goes with the account, even with a check started", async () => {
    const userId = await users.create();
    const id = await atCheck(userId);
    await attempt(userId, SIBLING, {
      today: "2026-12-09",
      cause: "froze",
      checks: id,
    });
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    const [left] = await db
      .select({ rows: count() })
      .from(mistakes)
      .where(eq(mistakes.userId, userId));
    const [recalls] = await db
      .select({ rows: count() })
      .from(mistakeRecalls)
      .where(inArray(mistakeRecalls.mistakeId, [id]));
    expect([left?.rows, recalls?.rows]).toEqual([0, 0]);
  });
});
