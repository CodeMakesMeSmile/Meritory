import { randomUUID } from "node:crypto";
import { rankStamps, retainedStamp } from "@meritory/learning";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import { marks, stamps } from "../db/schema.ts";
import { createRecallStore } from "../recall/recall-store.ts";
import { testUsers } from "../testing.ts";
import { createStampStore } from "./stamp-store.ts";

const url = process.env.TEST_DATABASE_URL;

const at = (iso: string) => new Date(iso);
const FIRST = at("2026-12-01T12:00:00Z");
const LATER = at("2026-12-08T12:00:00Z");

const CHAPTER = {
  trackId: "dsa",
  chapterId: "splitting-amounts",
  cards: [{ id: "card-a", version: 1 }],
};

describe.skipIf(!url)("stamps against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createStampStore(db);
  const recall = createRecallStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  const rows = (userId: string) =>
    db
      .select({ kind: stamps.kind, key: stamps.key, earnedAt: stamps.earnedAt })
      .from(stamps)
      .where(eq(stamps.userId, userId));

  // A mock loop mark needs no evidence row, so it's the simplest to add
  const markAt = (userId: string, earnedAt: Date) =>
    db.insert(marks).values({
      userId,
      reason: "mock-loop",
      key: randomUUID(),
      points: 20,
      earnedAt,
    });

  describe("First entry", () => {
    it("waits for the first mark", async () => {
      const me = await users.create();
      expect(await store.addFirstEntry(me)).toBe(false);
      expect(await rows(me)).toEqual([]);
    });

    it("is dated by the first mark and stamped once", async () => {
      const me = await users.create();
      await markAt(me, LATER);
      await markAt(me, FIRST);
      expect(await store.addFirstEntry(me)).toBe(true);
      expect(await store.addFirstEntry(me)).toBe(false);
      expect(await rows(me)).toEqual([
        { kind: "first-entry", key: "first", earnedAt: FIRST },
      ]);
    });

    it("stays when the review that earned it is undone", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, FIRST);
      const id = randomUUID();
      await recall.review(
        me,
        {
          id,
          ...CHAPTER,
          cardId: "card-a",
          cardVersion: 1,
          rating: "good",
          answeredAt: FIRST,
          durationMs: 3000,
        },
        FIRST,
      );
      await store.addFirstEntry(me);
      expect((await recall.undo(me, id, FIRST)).kind).toBe("undone");
      expect(await db.select().from(marks).where(eq(marks.userId, me))).toEqual(
        [],
      );
      expect(await store.addFirstEntry(me)).toBe(false);
      expect(await rows(me)).toEqual([
        { kind: "first-entry", key: "first", earnedAt: FIRST },
      ]);
    });
  });

  describe("adding", () => {
    it("adds each event once, however often it's retried", async () => {
      const me = await users.create();
      const earned = [retainedStamp("dsa", "arrays", FIRST)];
      expect(await store.add(me, earned)).toBe(1);
      expect(await store.add(me, earned)).toBe(0);
      // A later time for the same event changes nothing
      expect(await store.add(me, [retainedStamp("dsa", "arrays", LATER)])).toBe(
        0,
      );
      expect(await rows(me)).toEqual([
        { kind: "retained", key: "dsa/arrays", earnedAt: FIRST },
      ]);
    });

    it("keeps repeat events of a kind apart by their keys", async () => {
      const me = await users.create();
      const back = (key: string, earnedAt: Date) => ({
        kind: "back-on-record" as const,
        key,
        earnedAt,
      });
      await store.add(me, [back("2026-11-23", FIRST)]);
      await store.add(me, [
        back("2026-11-23", FIRST),
        back("2026-11-30", LATER),
      ]);
      expect(await rows(me)).toHaveLength(2);
    });

    it("adds nothing for no stamps", async () => {
      const me = await users.create();
      expect(await store.add(me, [])).toBe(0);
    });
  });

  describe("listing", () => {
    it("gives only the learner's own stamps, newest first", async () => {
      const me = await users.create();
      const other = await users.create();
      await store.add(me, [
        retainedStamp("dsa", "arrays", FIRST),
        ...rankStamps("dsa", "approved", LATER),
        {
          kind: "on-record",
          key: "12",
          weeks: 12,
          earnedAt: at("2026-12-07T09:00:00Z"),
        },
      ]);
      await store.add(other, [retainedStamp("dsa", "hashing", LATER)]);
      expect(await store.list(me)).toEqual([
        {
          kind: "rank",
          trackId: "dsa",
          skillId: null,
          rank: "approved",
          weeks: null,
          earnedAt: LATER,
        },
        {
          kind: "rank",
          trackId: "dsa",
          skillId: null,
          rank: "checked",
          weeks: null,
          earnedAt: LATER,
        },
        {
          kind: "on-record",
          trackId: null,
          skillId: null,
          rank: null,
          weeks: 12,
          earnedAt: at("2026-12-07T09:00:00Z"),
        },
        {
          kind: "retained",
          trackId: "dsa",
          skillId: "arrays",
          rank: null,
          weeks: null,
          earnedAt: FIRST,
        },
      ]);
    });
  });

  describe("the table", () => {
    const row = (userId: string, over: Record<string, unknown>) =>
      db.insert(stamps).values({
        userId,
        kind: "first-entry",
        key: randomUUID(),
        earnedAt: FIRST,
        ...over,
      });

    it("refuses a kind that isn't one", async () => {
      const me = await users.create();
      await expect(row(me, { kind: "gold-star" })).rejects.toThrow();
    });

    it("refuses details that don't fit the kind", async () => {
      const me = await users.create();
      await expect(row(me, { kind: "rank", trackId: "dsa" })).rejects.toThrow();
      await expect(
        row(me, { kind: "rank", trackId: "dsa", rank: "draft" }),
      ).rejects.toThrow();
      await expect(
        row(me, { kind: "retained", trackId: "dsa" }),
      ).rejects.toThrow();
      await expect(row(me, { kind: "on-record" })).rejects.toThrow();
      await expect(row(me, { weeks: 12 })).rejects.toThrow();
    });

    it("goes with the account", async () => {
      const me = await users.create();
      await markAt(me, FIRST);
      await store.addFirstEntry(me);
      await users.removeAll();
      expect(await rows(me)).toEqual([]);
    });
  });
});
