import type { RecordResponse } from "@meritory/contracts";
import type {
  RecallApi,
  RecallResult,
  ReviewToSave,
} from "@meritory/recall-client";
import { describe, expect, it, vi } from "vitest";
import { todayRecordLine, weekWithPending } from "./record";
import {
  createWaitingReviews,
  earnsMark,
  pendingToday,
  signOutAsk,
  type WaitingStore,
  waitingLine,
} from "./waiting-reviews";

// Today runs from 4 a.m. on 23 December to 4 a.m. on the 24th
const DAY_ENDS = new Date("2026-12-24T09:00:00Z");
const TODAY = new Date("2026-12-23T15:00:00Z");
const YESTERDAY = new Date("2026-12-22T15:00:00Z");

const memory = (): WaitingStore & { text: string | null } => {
  const store = {
    text: null as string | null,
    async read() {
      return store.text;
    },
    async write(text: string) {
      store.text = text;
    },
  };
  return store;
};

function review(
  id: string,
  answeredAt: Date,
  change: { cardId?: string; dueAt?: string } = {},
): ReviewToSave {
  return {
    id,
    rating: "good",
    answeredAt,
    durationMs: 4000,
    card: {
      trackId: "sample",
      chapterId: "splitting-amounts",
      cardId: change.cardId ?? "c1",
      version: 1,
      isNew: false,
      retry: false,
      dueAt: change.dueAt ?? "2026-12-20T09:00:00Z",
      next: {
        again: "2026-12-23T15:10:00Z",
        hard: "2026-12-24T15:00:00Z",
        good: "2026-12-26T15:00:00Z",
        easy: "2026-12-30T15:00:00Z",
      },
    },
  };
}

type Save = RecallApi["saveReview"];
type Saved = Awaited<ReturnType<Save>>;
const saved: Saved = {
  ok: true,
  data: {
    id: "x",
    dueAt: "2026-12-26T15:00:00Z",
    undoUntil: "2026-12-23T15:01:00Z",
  },
};
const offline: RecallResult<never> = { ok: false, reason: "failed" };
const refused: RecallResult<never> = {
  ok: false,
  reason: "failed",
  refused: true,
};

const week = (practiceDays: number): RecordResponse => ({
  daysOnRecord: practiceDays,
  bestRun: practiceDays,
  goal: 3,
  nextGoal: null,
  thisWeek: { start: "2026-12-21", practiceDays, goal: 3, away: false },
  awayWeeksLeft: 2,
  awayWeeks: [],
  weeklySummary: false,
  reminderDay: null,
});

describe("waiting reviews", () => {
  it("starts empty", async () => {
    const waiting = createWaitingReviews(memory());
    expect(await waiting.list()).toEqual([]);
    expect(await waiting.markedAt()).toBeNull();
  });

  it("keeps a review that didn't save, once however often it's held", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(review("r1", TODAY));
    await waiting.hold(review("r1", TODAY));
    const held = await waiting.list();
    expect(held.map((r) => r.id)).toEqual(["r1"]);
    expect(held[0]?.answeredAt).toEqual(TODAY);
    // A new copy of the store reads it back after the app restarts
    expect(await createWaitingReviews(store).list()).toHaveLength(1);
  });

  it("sends the oldest first, keeping each one's own id", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("late", TODAY, { cardId: "c2" }));
    await waiting.hold(review("early", YESTERDAY, { cardId: "c1" }));
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(save)).toBe("sent");
    expect(save.mock.calls.map(([sent]) => sent.id)).toEqual(["early", "late"]);
    expect(await waiting.list()).toEqual([]);
  });

  it("stops at the first one that can't go and keeps the rest", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(review("r2", TODAY, { cardId: "c2" }));
    const save = vi.fn<Save>(async () => offline);
    expect(await waiting.send(save)).toBe("waiting");
    expect(save).toHaveBeenCalledTimes(1);
    expect(await waiting.list()).toHaveLength(2);
  });

  it("drops one the API refused for good, and stops when signed out", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("r1", YESTERDAY, { cardId: "c1" }));
    expect(await waiting.send(async () => refused)).toBe("sent");
    expect(await waiting.list()).toEqual([]);

    await waiting.hold(review("r2", TODAY));
    const signedOut: Saved = { ok: false, reason: "signed_out" };
    expect(await waiting.send(async () => signedOut)).toBe("signed_out");
    expect(await waiting.list()).toHaveLength(1);
  });

  it("drops an older held answer once a newer one to that card saves", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("old", YESTERDAY));
    await waiting.settle(review("new", TODAY), true);
    expect(await waiting.list()).toEqual([]);
  });

  it("remembers the latest saved answer that earned a mark", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.settle(review("r1", TODAY), true);
    await waiting.settle(review("r0", YESTERDAY), true);
    expect(await waiting.markedAt()).toEqual(TODAY);
  });

  it("doesn't count an answer that was undone before it arrived", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("r1", TODAY));
    await waiting.send(async () => ({ ok: true, data: null }));
    expect(await waiting.list()).toEqual([]);
    expect(await waiting.markedAt()).toBeNull();
  });

  it("forgets everything for the next account", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("r1", TODAY));
    await waiting.settle(review("r2", TODAY, { cardId: "c2" }), true);
    await waiting.clear();
    expect(await waiting.list()).toEqual([]);
    expect(await waiting.markedAt()).toBeNull();
  });

  it("reads a damaged file as empty", async () => {
    const store = memory();
    store.text = "{not json";
    expect(await createWaitingReviews(store).list()).toEqual([]);
  });
});

describe("pending square", () => {
  it("shows when a review from today is held and nothing saved a mark today", () => {
    expect(pendingToday([review("r1", TODAY)], null, DAY_ENDS)).toBe(true);
  });

  it("doesn't show for a review held from yesterday", () => {
    expect(pendingToday([review("r1", YESTERDAY)], null, DAY_ENDS)).toBe(false);
  });

  it("doesn't show for a card that wasn't due yet, which earns no mark", () => {
    const early = review("r1", TODAY, { dueAt: "2026-12-23T16:00:00Z" });
    expect(earnsMark(early)).toBe(false);
    expect(pendingToday([early], null, DAY_ENDS)).toBe(false);
  });

  it("doesn't show when this phone already saved a mark today", () => {
    expect(pendingToday([review("r1", TODAY)], TODAY, DAY_ENDS)).toBe(false);
  });

  it("is never counted twice once the review syncs", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(review("r1", TODAY));

    // Before: the server counts Monday only, and today waits
    const before = week(1);
    const pendingBefore = pendingToday(
      await waiting.list(),
      await waiting.markedAt(),
      DAY_ENDS,
    );
    expect(weekWithPending(before.thisWeek, pendingBefore)).toEqual({
      filled: 1,
      pending: 1,
      total: 3,
    });
    expect(todayRecordLine(before)).toBe(
      "1 of 3 days this week. 1 day on record.",
    );

    // After: the server counts today itself, and nothing waits
    await waiting.send(async () => saved);
    const after = week(2);
    const pendingAfter = pendingToday(
      await waiting.list(),
      await waiting.markedAt(),
      DAY_ENDS,
    );
    expect(pendingAfter).toBe(false);
    expect(weekWithPending(after.thisWeek, pendingAfter)).toEqual({
      filled: 2,
      pending: 0,
      total: 3,
    });
    expect(todayRecordLine(after)).toBe(
      "2 of 3 days this week. 2 days on record.",
    );
  });

  it("says how many reviews are held", () => {
    expect(waitingLine(1)).toBe(
      "1 review waiting to sync. It's kept on this phone until then.",
    );
    expect(waitingLine(2)).toBe(
      "2 reviews waiting to sync. They're kept on this phone until then.",
    );
  });

  it("says what a sign-out would remove, with no blame", () => {
    expect(signOutAsk(1)).toBe(
      "1 review hasn't synced yet. Signing out removes it from this phone, so it won't count.",
    );
    expect(signOutAsk(3)).toBe(
      "3 reviews haven't synced yet. Signing out removes them from this phone, so they won't count.",
    );
  });
});
