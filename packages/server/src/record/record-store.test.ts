import { randomUUID } from "node:crypto";
import { SUGGESTED_SETTINGS } from "@meritory/learning";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  awayWeeks,
  practiceGoals,
  recordSettingsHistory,
} from "../db/schema.ts";
import { createRecallStore } from "../recall/recall-store.ts";
import { testUsers } from "../testing.ts";
import { createRecordStore } from "./record-store.ts";

const url = process.env.TEST_DATABASE_URL;

const at = (iso: string) => new Date(iso);
const TORONTO = "America/Toronto";
const ADDED = at("2026-12-01T12:00:00Z");
const CARDS = ["a", "b", "c"].map((id) => ({ id: `card-${id}`, version: 1 }));
const CHAPTER = {
  trackId: "dsa",
  chapterId: "splitting-amounts",
  cards: CARDS,
};

describe.skipIf(!url)("days on record against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const recall = createRecallStore(db);
  const store = createRecordStore(db);
  const users = testUsers(db);

  afterAll(async () => {
    await users.removeAll();
    await database.close();
  });

  /** A first review of a new card, answered at one time and accepted at another */
  async function review(
    userId: string,
    card: number,
    answeredAt: Date,
    acceptedAt = answeredAt,
  ) {
    const result = await recall.review(
      userId,
      {
        id: randomUUID(),
        trackId: CHAPTER.trackId,
        chapterId: CHAPTER.chapterId,
        cardId: CARDS[card]?.id ?? "",
        cardVersion: 1,
        rating: "good",
        answeredAt,
        addedAt: ADDED,
        durationMs: 3000,
      },
      acceptedAt,
    );
    expect(result.kind).toBe("saved");
  }

  const history = (userId: string) =>
    store.inputs(userId).then((inputs) => inputs.past);

  describe("practice times", () => {
    it("gives each learner's own mark times, binned to 15 minutes and oldest first", async () => {
      const me = await users.create();
      const other = await users.create();
      await recall.start(me, CHAPTER, ADDED);
      await recall.start(other, CHAPTER, ADDED);
      await review(me, 1, at("2026-12-03T14:20:00Z"));
      await review(me, 0, at("2026-12-02T09:07:00Z"));
      await review(me, 2, at("2026-12-02T09:14:59Z"));
      await review(other, 0, at("2026-12-04T10:00:00Z"));
      expect((await store.inputs(me)).practiceTimes).toEqual([
        at("2026-12-02T09:00:00Z"),
        at("2026-12-03T14:15:00Z"),
      ]);
    });

    it("counts an offline review at the time the phone claims, clamped by the sync rule", async () => {
      const me = await users.create();
      await recall.start(me, CHAPTER, ADDED);
      // Answered offline on Thursday, synced on Saturday
      await review(
        me,
        0,
        at("2026-12-03T15:00:00Z"),
        at("2026-12-05T15:00:00Z"),
      );
      // A clock set before the card was added counts from when it was
      await review(
        me,
        1,
        at("2026-11-01T15:00:00Z"),
        at("2026-12-05T16:00:00Z"),
      );
      // A clock in the future counts from when the server took it
      await review(
        me,
        2,
        at("2027-01-01T15:00:00Z"),
        at("2026-12-05T17:00:00Z"),
      );
      expect((await store.inputs(me)).practiceTimes).toEqual([
        ADDED,
        at("2026-12-03T15:00:00Z"),
        at("2026-12-05T17:00:00Z"),
      ]);
    });
  });

  describe("settings history", () => {
    it("starts with the suggested settings and no history", async () => {
      const me = await users.create();
      expect(await store.inputs(me)).toEqual({
        practiceTimes: [],
        past: [],
        current: { timeZone: "UTC", startHour: 4, goal: 3 },
        awayWeeks: [],
      });
    });

    it("keeps the old goal until the moment it changed", async () => {
      const me = await users.create();
      await store.setGoal(me, 5, at("2026-12-09T12:00:00Z"));
      // The same goal again changes nothing
      await store.setGoal(me, 5, at("2026-12-10T12:00:00Z"));
      await store.setGoal(me, 2, at("2026-12-16T12:00:00Z"));
      const inputs = await store.inputs(me);
      expect(inputs.past).toEqual([
        {
          until: at("2026-12-09T12:00:00Z"),
          timeZone: "UTC",
          startHour: 4,
          goal: 3,
        },
        {
          until: at("2026-12-16T12:00:00Z"),
          timeZone: "UTC",
          startHour: 4,
          goal: 5,
        },
      ]);
      expect(inputs.current.goal).toBe(2);
    });

    it("refuses a goal outside 1 to 7", async () => {
      const me = await users.create();
      for (const goal of [0, 8]) {
        await expect(
          db.insert(practiceGoals).values({ userId: me, goal }),
        ).rejects.toThrow();
      }
    });

    it("keeps the old zone and day start when Settings change them", async () => {
      const me = await users.create();
      await recall.saveSettings(
        me,
        { timeZone: TORONTO },
        at("2026-12-02T12:00:00Z"),
      );
      // A change that days on record don't use keeps nothing
      await recall.saveSettings(
        me,
        { learner: { ...SUGGESTED_SETTINGS, newCardsPerDay: 5 } },
        at("2026-12-03T12:00:00Z"),
      );
      await recall.saveSettings(
        me,
        { learner: { ...SUGGESTED_SETTINGS, dayStartsAt: 6 } },
        at("2026-12-04T12:00:00Z"),
      );
      await recall.resetSettings(me, at("2026-12-05T12:00:00Z"));
      expect(await history(me)).toEqual([
        {
          until: at("2026-12-02T12:00:00Z"),
          timeZone: "UTC",
          startHour: 4,
          goal: 3,
        },
        {
          until: at("2026-12-04T12:00:00Z"),
          timeZone: TORONTO,
          startHour: 4,
          goal: 3,
        },
        {
          until: at("2026-12-05T12:00:00Z"),
          timeZone: TORONTO,
          startHour: 6,
          goal: 3,
        },
      ]);
    });

    it("keeps the old zone when the device moves, but not when it's ignored", async () => {
      const me = await users.create();
      await recall.setDeviceTimeZone(me, TORONTO, at("2026-12-02T12:00:00Z"));
      await recall.setDeviceTimeZone(me, TORONTO, at("2026-12-03T12:00:00Z"));
      await recall.saveSettings(
        me,
        { learner: { ...SUGGESTED_SETTINGS, followDeviceTimeZone: false } },
        at("2026-12-04T12:00:00Z"),
      );
      await recall.setDeviceTimeZone(
        me,
        "Asia/Tokyo",
        at("2026-12-05T12:00:00Z"),
      );
      expect(await history(me)).toEqual([
        {
          until: at("2026-12-02T12:00:00Z"),
          timeZone: "UTC",
          startHour: 4,
          goal: 3,
        },
      ]);
      expect((await store.inputs(me)).current.timeZone).toBe(TORONTO);
    });

    it("goes with the account", async () => {
      const me = await users.create();
      await store.setGoal(me, 4, at("2026-12-02T12:00:00Z"));
      await store.addAwayWeek(me, "2026-12-28");
      await users.removeAll();
      for (const table of [practiceGoals, recordSettingsHistory, awayWeeks]) {
        expect(
          await db.select().from(table).where(eq(table.userId, me)),
        ).toEqual([]);
      }
    });
  });

  describe("Away weeks", () => {
    it("takes up to 2 a quarter, and taking one twice changes nothing", async () => {
      const me = await users.create();
      expect(await store.addAwayWeek(me, "2026-12-21")).toBe("added");
      expect(await store.addAwayWeek(me, "2026-12-21")).toBe("added");
      expect(await store.addAwayWeek(me, "2026-10-05")).toBe("added");
      expect(await store.addAwayWeek(me, "2026-12-28")).toBe("quarter_full");
      // A new quarter has its own 2
      expect(await store.addAwayWeek(me, "2027-01-04")).toBe("added");
      expect((await store.inputs(me)).awayWeeks).toEqual([
        "2026-10-05",
        "2026-12-21",
        "2027-01-04",
      ]);
    });

    it("never goes past the limit when asked at once", async () => {
      const me = await users.create();
      const results = await Promise.all(
        ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"].map((week) =>
          store.addAwayWeek(me, week),
        ),
      );
      expect(results.filter((result) => result === "added")).toHaveLength(2);
      expect((await store.inputs(me)).awayWeeks).toHaveLength(2);
    });

    it("keeps each learner's Away weeks apart", async () => {
      const me = await users.create();
      const other = await users.create();
      await store.addAwayWeek(other, "2027-01-04");
      await store.addAwayWeek(other, "2027-01-11");
      expect(await store.addAwayWeek(me, "2027-01-04")).toBe("added");
      expect((await store.inputs(me)).awayWeeks).toEqual(["2027-01-04"]);
    });

    it("refuses a day that isn't a Monday", async () => {
      const me = await users.create();
      await expect(
        db.insert(awayWeeks).values({ userId: me, week: "2026-12-22" }),
      ).rejects.toThrow();
    });
  });
});
