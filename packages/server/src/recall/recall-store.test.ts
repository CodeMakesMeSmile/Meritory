import { randomUUID } from "node:crypto";
import { type LearnerSettings, SUGGESTED_SETTINGS } from "@meritory/learning";
import { SQL_ATTACKS } from "@meritory/security-testing";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../db/client.ts";
import {
  learnerSettings,
  recallCards,
  recallReviews,
  users,
} from "../db/schema.ts";
import {
  type ChapterCards,
  createRecallStore,
  MAX_DURATION_MS,
  type ReviewInput,
  UNDO_WINDOW_MS,
} from "./recall-store.ts";

const url = process.env.TEST_DATABASE_URL;

const MINUTE = 60 * 1000;
const start = new Date("2026-11-19T14:00:00Z");
const later = (ms: number) => new Date(start.getTime() + ms);

const CHAPTER: ChapterCards = {
  trackId: "dsa",
  chapterId: "splitting-amounts",
  cards: [
    { id: "card-a", version: 1 },
    { id: "card-b", version: 2 },
    { id: "card-c", version: 1 },
  ],
};

describe.skipIf(!url)("recall store against Postgres", () => {
  const database = createDatabase(url ?? "");
  const { db } = database;
  const store = createRecallStore(db);
  const made: string[] = [];

  async function user() {
    const id = randomUUID();
    await db.insert(users).values({
      id,
      name: "Recall test",
      email: `recall-${id}@meritory.test`,
    });
    made.push(id);
    return id;
  }

  const input = (over: Partial<ReviewInput> = {}): ReviewInput => ({
    id: randomUUID(),
    trackId: "dsa",
    chapterId: "splitting-amounts",
    cardId: "card-a",
    cardVersion: 1,
    rating: "good",
    answeredAt: start,
    durationMs: 4000,
    ...over,
  });

  const card = async (userId: string, cardId = "card-a") =>
    (await store.cards(userId)).find((stored) => stored.cardId === cardId);

  const reviewsOf = (userId: string) =>
    db.select().from(recallReviews).where(eq(recallReviews.userId, userId));

  afterAll(async () => {
    if (made.length > 0) await db.delete(users).where(inArray(users.id, made));
    await database.close();
  });

  describe("starting a chapter", () => {
    it("adds every card as new and due now", async () => {
      const me = await user();
      expect(await store.start(me, CHAPTER, start)).toBe(3);
      const cards = await store.cards(me);
      expect(cards.map((stored) => stored.cardId).sort()).toEqual([
        "card-a",
        "card-b",
        "card-c",
      ]);
      const b = cards.find((stored) => stored.cardId === "card-b");
      expect(b?.cardVersion).toBe(2);
      expect(b?.position).toBe(1);
      expect(b?.card.scheduleStatus).toBe("new");
      expect(b?.card.dueAt).toEqual(start);
    });

    it("changes nothing when started again, and adds cards written since", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      await store.review(me, input(), start);
      const reviewed = await card(me);
      expect(await store.start(me, CHAPTER, later(MINUTE))).toBe(0);
      expect(await card(me)).toEqual(reviewed);
      const grown = {
        ...CHAPTER,
        cards: [...CHAPTER.cards, { id: "card-d", version: 1 }],
      };
      expect(await store.start(me, grown, later(MINUTE))).toBe(1);
    });
  });

  describe("cards a chapter gains", () => {
    const HOUR = 60 * MINUTE;
    // A chapter name of its own, so a gain reaches no other test's learner
    const own = (): ChapterCards => ({
      ...CHAPTER,
      chapterId: `gains-${randomUUID()}`,
    });
    const grow = (chapter: ChapterCards): ChapterCards => ({
      ...chapter,
      cards: [...chapter.cards, { id: "card-d", version: 1 }],
    });

    it("adds them as new to everyone who started the chapter, and nobody else", async () => {
      const [me, you, them] = [await user(), await user(), await user()];
      const chapter = own();
      await store.start(me, chapter, start);
      await store.start(you, chapter, start);
      await store.review(
        me,
        input({ chapterId: chapter.chapterId }),
        later(MINUTE),
      );
      const before = await store.cards(me);

      expect(await store.addGainedCards([grow(chapter)], later(HOUR))).toBe(2);
      const after = await store.cards(me);
      expect(after).toHaveLength(4);
      for (const row of before) expect(after).toContainEqual(row);
      expect(after.find((row) => row.cardId === "card-d")).toMatchObject({
        position: 3,
        addedAt: later(HOUR),
        card: { scheduleStatus: "new", dueAt: later(HOUR) },
      });
      expect(await store.cards(you)).toHaveLength(4);
      expect(await store.cards(them)).toEqual([]);
    });

    it("finds a gained card even when another was removed", async () => {
      const me = await user();
      const chapter = own();
      await store.start(me, chapter, start);
      const swapped = {
        ...chapter,
        cards: [...chapter.cards.slice(0, 2), { id: "card-d", version: 1 }],
      };
      expect(await store.addGainedCards([swapped], later(HOUR))).toBe(1);
      expect((await store.cards(me)).map((row) => row.cardId).sort()).toEqual([
        "card-a",
        "card-b",
        "card-c",
        "card-d",
      ]);
    });

    it("adds nothing when nothing was gained or nobody started", async () => {
      const me = await user();
      const chapter = own();
      await store.start(me, chapter, start);
      expect(
        await store.addGainedCards([chapter, grow(own())], later(HOUR)),
      ).toBe(0);
      expect(await store.cards(me)).toHaveLength(3);
    });

    it("adds each card once when two starts run at the same time", async () => {
      const me = await user();
      const chapter = own();
      await store.start(me, chapter, start);
      const counts = await Promise.all([
        store.addGainedCards([grow(chapter)], later(HOUR)),
        store.addGainedCards([grow(chapter)], later(HOUR)),
      ]);
      expect(counts[0] + counts[1]).toBe(1);
      expect(await store.cards(me)).toHaveLength(4);
    });

    it("treats attack strings in card ids as plain text", async () => {
      const me = await user();
      const chapter = {
        ...own(),
        cards: SQL_ATTACKS.map((id) => ({ id, version: 1 })),
      };
      await store.start(
        me,
        { ...chapter, cards: chapter.cards.slice(0, 1) },
        start,
      );
      expect(await store.addGainedCards([chapter], later(HOUR))).toBe(
        SQL_ATTACKS.length - 1,
      );
      expect((await store.cards(me)).map((row) => row.cardId).sort()).toEqual(
        [...SQL_ATTACKS].sort(),
      );
    });
  });

  describe("recording a review", () => {
    it("schedules the card and logs the review", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      const result = await store.review(me, review, start);
      expect(result).toEqual({
        kind: "saved",
        review: {
          id: review.id,
          dueAt: later(10 * MINUTE),
          undoUntil: later(UNDO_WINDOW_MS),
        },
      });
      const stored = await card(me);
      expect(stored?.card.reps).toBe(1);
      expect(stored?.card.dueAt).toEqual(later(10 * MINUTE));
      const [row] = await reviewsOf(me);
      expect(row).toMatchObject({
        rating: 3,
        state: 0,
        durationMs: 4000,
        schedulerVersion: "fsrs7-v2",
        recallTarget: 0.9,
      });
    });

    it("schedules with the target it's given and saves it", async () => {
      const me = await user();
      const other = await user();
      await store.start(me, CHAPTER, start);
      await store.start(other, CHAPTER, start);
      // Two good ratings take a new card past its learning steps
      const grow = async (who: string, target: number) => {
        await store.review(who, input(), start, target);
        const first = await card(who);
        await store.review(
          who,
          input({ answeredAt: first?.card.dueAt }),
          first?.card.dueAt ?? start,
          target,
        );
        return card(who);
      };
      const usual = await grow(other, 0.9);
      const higher = await grow(me, 0.95);
      expect(higher?.card.dueAt.getTime()).toBeLessThan(
        usual?.card.dueAt.getTime() ?? 0,
      );
      expect((await reviewsOf(me)).map((row) => row.recallTarget)).toEqual([
        0.95, 0.95,
      ]);
    });

    it("stores a retry once and answers it the same way", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      const first = await store.review(me, review, start);
      const again = await store.review(me, review, later(MINUTE));
      expect(again).toEqual(first);
      expect(await reviewsOf(me)).toHaveLength(1);
      expect((await card(me))?.card.reps).toBe(1);
    });

    it("answers a retry of an undone review as undone, and changes nothing", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      await store.review(me, review, start);
      await store.undo(me, review.id, later(MINUTE));
      const before = await card(me);
      expect(await store.review(me, review, later(2 * MINUTE))).toEqual({
        kind: "undone",
      });
      expect(await card(me)).toEqual(before);
      expect(await reviewsOf(me)).toHaveLength(2);
    });

    it("refuses the same id with a different answer", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      await store.review(me, review, start);
      const before = await card(me);
      expect(
        await store.review(me, { ...review, rating: "easy" }, start),
      ).toEqual({ kind: "id_reused" });
      expect(await card(me)).toEqual(before);
    });

    it("refuses another user's review id without touching it", async () => {
      const me = await user();
      const other = await user();
      await store.start(me, CHAPTER, start);
      await store.start(other, CHAPTER, start);
      const review = input();
      await store.review(other, review, start);
      expect(await store.review(me, review, start)).toEqual({
        kind: "id_reused",
      });
      expect((await card(me))?.card.reps).toBe(0);
      expect(await reviewsOf(me)).toHaveLength(0);
    });

    it("answers as if another user's card doesn't exist", async () => {
      const me = await user();
      const other = await user();
      await store.start(other, CHAPTER, start);
      expect(await store.review(me, input(), start)).toEqual({
        kind: "not_found",
      });
      expect((await card(other))?.card.reps).toBe(0);
    });

    it("applies two reviews of one card one after the other", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const results = await Promise.all([
        store.review(me, input(), start),
        store.review(me, input(), start),
      ]);
      expect(results.every((result) => result.kind === "saved")).toBe(true);
      expect((await card(me))?.card.reps).toBe(2);
      const states = (await reviewsOf(me)).map((row) => row.state).sort();
      expect(states).toEqual([0, 1]);
    });

    it("keeps both when a phone's older rating arrives after the website's, and schedules from it", async () => {
      const me = await user();
      const web = await user();
      await store.start(me, CHAPTER, start);
      await store.start(web, CHAPTER, start);
      const website = () =>
        input({ rating: "easy", answeredAt: later(10 * MINUTE) });
      await store.review(web, website(), later(10 * MINUTE));
      await store.review(me, website(), later(10 * MINUTE));
      const phone = input({ rating: "again", answeredAt: later(MINUTE) });
      const arrived = later(60 * MINUTE);
      expect((await store.review(me, phone, arrived)).kind).toBe("saved");
      await store.review(me, phone, arrived);

      const rows = await reviewsOf(me);
      // Missed is 1 and Easy is 4
      expect(rows.map((row) => row.rating).sort()).toEqual([1, 4]);
      const both = await card(me);
      expect(both?.card.reps).toBe(2);
      // Missed on the phone brings it back sooner than Easy alone would
      expect(both?.card.dueAt.getTime()).toBeLessThan(
        (await card(web))?.card.dueAt.getTime() ?? 0,
      );
    });

    it("stores a retry sent at the same moment once", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      const [a, b] = await Promise.all([
        store.review(me, review, start),
        store.review(me, review, start),
      ]);
      expect(a).toEqual(b);
      expect(await reviewsOf(me)).toHaveLength(1);
    });

    it("keeps a card's schedule when its content version changes", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      await store.review(me, input(), start);
      const before = await card(me);
      await store.review(
        me,
        input({ cardVersion: 2, answeredAt: later(10 * MINUTE) }),
        later(10 * MINUTE),
      );
      const after = await card(me);
      expect(after?.cardVersion).toBe(2);
      expect(after?.card.reps).toBe(2);
      expect(after?.card.stability).not.toBe(before?.card.stability);
    });

    it("caps a long answer time", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      await store.review(me, input({ durationMs: 3 * 60 * 60 * 1000 }), start);
      const [row] = await reviewsOf(me);
      expect(row?.durationMs).toBe(MAX_DURATION_MS);
    });

    it("doesn't trust a clock ahead of the server", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      await store.review(me, input({ answeredAt: later(60 * MINUTE) }), start);
      const [row] = await reviewsOf(me);
      expect(row?.reviewTime).toEqual(start);
    });

    it("doesn't start a schedule before the card was added", async () => {
      for (const answeredAt of [
        new Date("2000-01-01T00:00:00Z"),
        new Date(0),
      ]) {
        const me = await user();
        await store.start(me, CHAPTER, start);
        const saved = await store.review(
          me,
          input({ answeredAt, addedAt: start }),
          later(MINUTE),
        );
        expect(saved.kind).toBe("saved");
        const [row] = await reviewsOf(me);
        expect(row?.reviewTime).toEqual(start);
        expect((await card(me))?.card.dueAt.getTime()).toBeGreaterThan(
          start.getTime(),
        );
      }
    });
  });

  describe("undo", () => {
    it("puts the card back exactly and keeps both rows", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const before = await card(me);
      const review = input();
      await store.review(me, review, start);
      const result = await store.undo(me, review.id, later(MINUTE));
      expect(result).toEqual({
        kind: "undone",
        card: {
          trackId: "dsa",
          chapterId: "splitting-amounts",
          cardId: "card-a",
          dueAt: start,
        },
      });
      expect((await card(me))?.card).toEqual(before?.card);
      const rows = await reviewsOf(me);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.undoes === review.id)?.rating).toBeNull();
    });

    it("answers a retried undo the same way and undoes once", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      await store.review(me, review, start);
      const first = await store.undo(me, review.id, later(MINUTE));
      expect(await store.undo(me, review.id, later(MINUTE))).toEqual(first);
      expect(await reviewsOf(me)).toHaveLength(2);
    });

    it("only undoes the card's latest review", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const older = input();
      await store.review(me, older, start);
      await store.review(
        me,
        input({ answeredAt: later(MINUTE) }),
        later(MINUTE),
      );
      expect(await store.undo(me, older.id, later(MINUTE))).toEqual({
        kind: "not_latest",
      });
    });

    it("stops after a day", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      await store.review(me, review, start);
      expect(
        await store.undo(me, review.id, later(UNDO_WINDOW_MS + 1)),
      ).toEqual({ kind: "too_late" });
    });

    it("still works the next morning", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const review = input();
      await store.review(me, review, start);
      expect(UNDO_WINDOW_MS).toBeGreaterThan(20 * 60 * MINUTE);
      expect(
        (await store.undo(me, review.id, later(UNDO_WINDOW_MS))).kind,
      ).toBe("undone");
    });

    it("answers as if another user's review doesn't exist", async () => {
      const me = await user();
      const other = await user();
      await store.start(other, CHAPTER, start);
      const review = input();
      await store.review(other, review, start);
      expect(await store.undo(me, review.id, start)).toEqual({
        kind: "not_found",
      });
      expect((await card(other))?.card.reps).toBe(1);
    });
  });

  describe("new cards seen today", () => {
    it("counts first reviews since the day began, minus undone ones", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      const a = input();
      await store.review(me, a, start);
      await store.review(me, input({ cardId: "card-b" }), start);
      // A second look at a learning card isn't a new card
      await store.review(
        me,
        input({ answeredAt: later(10 * MINUTE) }),
        later(10 * MINUTE),
      );
      expect((await store.newSeenSince(me, start)).total).toBe(2);
      expect((await store.newSeenSince(me, later(MINUTE))).total).toBe(0);

      const c = input({ cardId: "card-c" });
      await store.review(me, c, start);
      await store.undo(me, c.id, start);
      expect((await store.newSeenSince(me, start)).total).toBe(2);
    });

    it("counts each track on its own", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      await store.start(
        me,
        { ...CHAPTER, trackId: "design", chapterId: "basics" },
        start,
      );
      await store.review(me, input(), start);
      await store.review(me, input({ cardId: "card-b" }), start);
      await store.review(
        me,
        input({ trackId: "design", chapterId: "basics" }),
        start,
      );
      const seen = await store.newSeenSince(me, start);
      expect(seen.total).toBe(3);
      expect([...seen.byTrack].sort()).toEqual([
        ["design", 1],
        ["dsa", 2],
      ]);
    });
  });

  describe("reviews toward a cap", () => {
    it("counts only cards last seen on an earlier day, minus undone ones", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      // A new card and its same-day repeat don't count
      await store.review(me, input(), start);
      await store.review(
        me,
        input({ answeredAt: later(10 * MINUTE) }),
        later(10 * MINUTE),
      );
      expect(await store.reviewsSince(me, start)).toBe(0);

      const day = 24 * 60 * MINUTE;
      const next = input({ answeredAt: later(2 * day) });
      await store.review(me, next, later(2 * day));
      expect(await store.reviewsSince(me, later(day))).toBe(1);
      await store.undo(me, next.id, later(2 * day));
      expect(await store.reviewsSince(me, later(day))).toBe(0);
    });
  });

  describe("time on reviews", () => {
    it("sums the learner's review time since a moment, minus undone ones", async () => {
      const me = await user();
      const other = await user();
      await store.start(me, CHAPTER, start);
      await store.start(other, CHAPTER, start);
      await store.review(me, input({ durationMs: 40_000 }), start);
      const day = 24 * 60 * MINUTE;
      await store.review(
        me,
        input({ answeredAt: later(2 * day), durationMs: 25_000 }),
        later(2 * day),
      );
      const undone = input({
        cardId: "card-b",
        answeredAt: later(2 * day),
        durationMs: 90_000,
      });
      await store.review(me, undone, later(2 * day));
      await store.undo(me, undone.id, later(2 * day));
      await store.review(other, input({ durationMs: 70_000 }), start);
      expect(await store.reviewMsSince(me, start)).toBe(65_000);
      expect(await store.reviewMsSince(me, later(day))).toBe(25_000);
      expect(await store.reviewMsSince(me, later(3 * day))).toBe(0);
    });
  });

  describe("last missed", () => {
    it("follows the latest rating that still counts", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      expect((await card(me))?.lastMissed).toBe(false);

      await store.review(me, input({ rating: "again" }), start);
      expect((await card(me))?.lastMissed).toBe(true);
      expect((await card(me, "card-b"))?.lastMissed).toBe(false);

      await store.review(
        me,
        input({ rating: "good", answeredAt: later(MINUTE) }),
        later(MINUTE),
      );
      expect((await card(me))?.lastMissed).toBe(false);

      const miss = input({ cardId: "card-c", rating: "again" });
      await store.review(me, miss, start);
      await store.undo(me, miss.id, start);
      expect((await card(me, "card-c"))?.lastMissed).toBe(false);
    });

    it("counts an earlier miss again once a later rating is undone", async () => {
      const me = await user();
      await store.start(me, CHAPTER, start);
      await store.review(me, input({ rating: "again" }), start);
      const good = input({ rating: "good", answeredAt: later(MINUTE) });
      await store.review(me, good, later(MINUTE));
      expect((await card(me))?.lastMissed).toBe(false);
      await store.undo(me, good.id, later(2 * MINUTE));
      expect((await card(me))?.lastMissed).toBe(true);
    });
  });

  describe("time zone", () => {
    it("falls back to UTC and keeps what the device sends", async () => {
      const me = await user();
      expect(await store.timeZone(me)).toBe("UTC");
      await store.setDeviceTimeZone(me, "America/Toronto");
      expect(await store.timeZone(me)).toBe("America/Toronto");
    });

    it("keeps a picked zone when the device sends another", async () => {
      const me = await user();
      await store.saveSettings(me, {
        timeZone: "Asia/Kolkata",
        learner: { ...SUGGESTED_SETTINGS, followDeviceTimeZone: false },
      });
      await store.setDeviceTimeZone(me, "America/Toronto");
      expect(await store.timeZone(me)).toBe("Asia/Kolkata");
    });
  });

  describe("settings", () => {
    const own: LearnerSettings = {
      newCardsPerDay: 20,
      trackNewLimits: { dsa: 5 },
      reviewsPerDay: 150,
      recallTarget: 85,
      interviewTarget: 92,
      interviewWeeks: 2,
      dayStartsAt: 6,
      followDeviceTimeZone: false,
      rehearsalMinutes: { designReview: 30, classDesign: 60, storyAnswer: 3 },
      codeLanguage: "python",
    };

    it("starts at the suggested values", async () => {
      const me = await user();
      expect(await store.settings(me)).toEqual({
        learner: SUGGESTED_SETTINGS,
        timeZone: "UTC",
        interviewDate: null,
      });
    });

    it("saves every setting with the date and zone, then resets", async () => {
      const me = await user();
      await store.saveSettings(me, {
        learner: own,
        timeZone: "America/Toronto",
        interviewDate: "2026-12-14",
      });
      expect(await store.settings(me)).toEqual({
        learner: own,
        timeZone: "America/Toronto",
        interviewDate: "2026-12-14",
      });
      await store.saveSettings(me, { interviewDate: null });
      expect((await store.settings(me)).interviewDate).toBeNull();
      await store.resetSettings(me);
      expect((await store.settings(me)).learner).toEqual(SUGGESTED_SETTINGS);
    });

    it("stores a suggested value as empty", async () => {
      const me = await user();
      await store.saveSettings(me, {
        learner: { ...SUGGESTED_SETTINGS, newCardsPerDay: 20 },
      });
      const [row] = await db
        .select()
        .from(learnerSettings)
        .where(eq(learnerSettings.userId, me));
      expect(row?.newCardsPerDay).toBe(20);
      expect(row?.recallTarget).toBeNull();
      expect(row?.trackNewLimits).toBeNull();
    });

    it("refuses values out of range even past the app", async () => {
      const me = await user();
      await expect(
        store.saveSettings(me, { learner: { ...own, newCardsPerDay: 51 } }),
      ).rejects.toThrow();
      expect((await store.settings(me)).learner).toEqual(SUGGESTED_SETTINGS);
    });

    it("keeps attack strings in track names as plain text", async () => {
      const me = await user();
      const limits = Object.fromEntries(SQL_ATTACKS.map((a) => [a, 1]));
      await store.saveSettings(me, {
        learner: { ...own, trackNewLimits: limits },
      });
      expect((await store.settings(me)).learner.trackNewLimits).toEqual(limits);
    });
  });

  it("stores attack strings exactly and matches nothing else", async () => {
    const me = await user();
    const other = await user();
    await store.start(other, CHAPTER, start);
    for (const attack of SQL_ATTACKS) {
      const chapter = {
        trackId: attack,
        chapterId: attack,
        cards: [{ id: attack, version: 1 }],
      };
      expect(await store.start(me, chapter, start)).toBe(1);
      const review = input({
        trackId: attack,
        chapterId: attack,
        cardId: attack,
      });
      expect((await store.review(me, review, start)).kind).toBe("saved");
      expect((await store.undo(me, review.id, start)).kind).toBe("undone");
      await store.setDeviceTimeZone(me, attack);
      expect(await store.timeZone(me)).toBe(attack);
    }
    const mine = await db
      .select({ cardId: recallCards.cardId })
      .from(recallCards)
      .where(eq(recallCards.userId, me));
    expect(mine.map((row) => row.cardId).sort()).toEqual(
      [...SQL_ATTACKS].sort(),
    );
    expect((await store.cards(other)).every((c) => c.card.reps === 0)).toBe(
      true,
    );
    expect(await store.timeZone(other)).toBe("UTC");
  });

  it("lists a track's answers oldest first, without undone ones", async () => {
    const me = await user();
    const other = await user();
    const elsewhere = { ...CHAPTER, trackId: "system-design" };
    await store.start(me, CHAPTER, start);
    await store.start(me, elsewhere, start);
    await store.start(other, CHAPTER, start);
    const answer = (
      who: string,
      minutes: number,
      over: Partial<ReviewInput>,
    ) => {
      const review = input({ answeredAt: later(minutes * MINUTE), ...over });
      return store
        .review(who, review, later(minutes * MINUTE))
        .then(() => review.id);
    };
    await answer(me, 1, { cardId: "card-b", rating: "again" });
    await answer(me, 2, { rating: "hard" });
    const undone = await answer(me, 3, { cardId: "card-c" });
    await store.undo(me, undone, later(4 * MINUTE));
    await answer(me, 5, { trackId: "system-design" });
    await answer(other, 1, {});

    const chapterId = CHAPTER.chapterId;
    const dueAt = expect.any(Date);
    expect(await store.answers(me, "dsa")).toEqual([
      {
        chapterId,
        cardId: "card-b",
        at: later(MINUTE),
        recalled: false,
        dueAt,
      },
      {
        chapterId,
        cardId: "card-a",
        at: later(2 * MINUTE),
        recalled: true,
        dueAt,
      },
    ]);
    for (const attack of SQL_ATTACKS) {
      expect(await store.answers(me, attack)).toEqual([]);
    }
  });

  it("lists every track's answers since a moment, with which were reviews", async () => {
    const me = await user();
    const other = await user();
    const elsewhere = { ...CHAPTER, trackId: "system-design" };
    for (const chapter of [CHAPTER, elsewhere]) {
      await store.start(me, chapter, start);
      await store.start(other, chapter, start);
    }
    const answer = async (
      who: string,
      minutes: number,
      over: Partial<ReviewInput> = {},
    ) => {
      const at = later(minutes * MINUTE);
      const review = input({ answeredAt: at, ...over });
      expect((await store.review(who, review, at)).kind).toBe("saved");
      return review.id;
    };
    const DAY = 24 * 60;
    // Easy sends a new card straight to review, and a miss there to its steps
    await answer(me, 1, { rating: "easy" });
    await answer(me, 30 * DAY, { rating: "again" });
    await answer(me, 30 * DAY + 10);
    await answer(me, 30 * DAY + 11, { trackId: "system-design" });
    const undone = await answer(me, 30 * DAY + 12, { cardId: "card-c" });
    await store.undo(me, undone, later((30 * DAY + 13) * MINUTE));
    await answer(other, 30 * DAY);

    const { chapterId } = CHAPTER;
    const since = later(30 * DAY * MINUTE);
    expect(await store.answersSince(me, since)).toEqual([
      {
        trackId: "dsa",
        chapterId,
        cardId: "card-a",
        at: since,
        recalled: false,
        review: true,
      },
      {
        trackId: "dsa",
        chapterId,
        cardId: "card-a",
        at: later((30 * DAY + 10) * MINUTE),
        recalled: true,
        review: false,
      },
      {
        trackId: "system-design",
        chapterId,
        cardId: "card-a",
        at: later((30 * DAY + 11) * MINUTE),
        recalled: true,
        review: false,
      },
    ]);
    expect(await store.answersSince(me, start)).toHaveLength(4);
  });

  it("goes with the account when it's deleted", async () => {
    const me = await user();
    await store.start(me, CHAPTER, start);
    const review = input();
    await store.review(me, review, start);
    await store.undo(me, review.id, start);
    await db.delete(users).where(eq(users.id, me));
    const left = await db
      .select()
      .from(recallReviews)
      .where(and(eq(recallReviews.userId, me)));
    expect(left).toHaveLength(0);
    expect(await store.cards(me)).toEqual([]);
  });
});
