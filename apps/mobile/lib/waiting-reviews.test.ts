import type { RecordResponse } from "@meritory/contracts";
import {
  type RecallApi,
  type RecallResult,
  type ReviewToSave,
  UNDO_ERRORS,
} from "@meritory/recall-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { todayRecordLine, weekWithPending } from "./record";
import { signedOutNotice } from "./session-end";
import {
  createWaitingReviews,
  createWaitingStore,
  droppedLine,
  earnsMark,
  pendingToday,
  type RecallToSave,
  SEND_TIMEOUT_MS,
  signOutAsk,
  unsavedText,
  WAITING_FILES,
  type WaitingDisk,
  type WaitingStore,
  waitingLine,
  within,
} from "./waiting-reviews";

// Today runs from 4 a.m. on 23 December to 4 a.m. on the 24th
const DAY_ENDS = new Date("2026-12-24T09:00:00Z");
const TODAY = new Date("2026-12-23T15:00:00Z");
const YESTERDAY = new Date("2026-12-22T15:00:00Z");

const ME = "user-a";
const OTHER = "user-b";

const memory = (text: string | null = null) => {
  const store = {
    text,
    aside: null as string | null,
    failRead: false,
    failWrite: false,
    async read() {
      if (store.failRead) throw new Error("can't read");
      return store.text;
    },
    async write(next: string) {
      if (store.failWrite) throw new Error("can't write");
      store.text = next;
    },
    async setAside() {
      store.aside = store.text;
      store.text = null;
    },
    async tidy() {
      store.aside = null;
    },
    async remove() {
      store.text = null;
      store.aside = null;
    },
  };
  return store satisfies WaitingStore;
};

const disk = (files: Record<string, string> = {}) => {
  const self = {
    files: new Map(Object.entries(files)),
    cutShort: false,
    exists: (name: string) => self.files.has(name),
    async text(name: string) {
      const text = self.files.get(name);
      if (text === undefined) throw new Error("no file");
      return text;
    },
    async write(name: string, text: string) {
      if (self.cutShort) {
        self.files.set(name, text.slice(0, 5));
        throw new Error("stopped part way");
      }
      self.files.set(name, text);
    },
    async move(from: string, to: string) {
      const text = self.files.get(from);
      if (text === undefined) throw new Error("no file");
      self.files.delete(from);
      self.files.set(to, text);
    },
    delete(name: string) {
      self.files.delete(name);
    },
  };
  return self satisfies WaitingDisk;
};

function review(
  id: string,
  answeredAt: Date,
  change: { cardId?: string; dueAt?: string; trackId?: string } = {},
): ReviewToSave {
  return {
    id,
    rating: "good",
    answeredAt,
    durationMs: 4000,
    card: {
      trackId: change.trackId ?? "sample",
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

/** The file as the phone writes it */
const fileOf = (
  userId: string,
  reviews: unknown[],
  change: Record<string, unknown> = {},
) => JSON.stringify({ version: 1, userId, reviews, markedAt: null, ...change });

const kept = (held: ReviewToSave) => ({
  ...held,
  answeredAt: held.answeredAt.toISOString(),
});

type Undo = RecallApi["undoReview"];
const undone: Awaited<ReturnType<Undo>> = {
  ok: true,
  data: {
    trackId: "sample",
    chapterId: "splitting-amounts",
    cardId: "c1",
    dueAt: "2026-12-20T09:00:00Z",
  },
};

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
const signedOut: RecallResult<never> = { ok: false, reason: "signed_out" };
/** A 4xx with the body's code, the way the API client reports it */
const turnedDown = (code?: string): RecallResult<never> => ({
  ok: false,
  reason: "failed",
  refused: true,
  ...(code ? { code } : {}),
});

/** A request that answers only when the test says so */
function stalled() {
  let answer: (result: Saved) => void = () => {};
  const result = new Promise<Saved>((resolve) => {
    answer = resolve;
  });
  return { result, answer };
}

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

afterEach(() => {
  vi.useRealTimers();
});

describe("waiting reviews", () => {
  it("starts empty", async () => {
    const waiting = createWaitingReviews(memory());
    expect(await waiting.list(ME)).toEqual([]);
    expect(await waiting.markedAt(ME)).toBeNull();
  });

  it("keeps a review that didn't save, once however often it's held", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    expect(await waiting.hold(ME, review("r1", TODAY))).toBe(true);
    await waiting.hold(ME, review("r1", TODAY));
    const held = await waiting.list(ME);
    expect(held.map((r) => r.id)).toEqual(["r1"]);
    expect(held[0]?.answeredAt).toEqual(TODAY);
    // A new copy of the store reads it back after the app restarts
    expect(await createWaitingReviews(store).list(ME)).toHaveLength(1);
  });

  it("sends the oldest first, keeping each one's own id and answer time", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("late", TODAY, { cardId: "c2" }));
    await waiting.hold(ME, review("early", YESTERDAY, { cardId: "c1" }));
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(ME, save)).toEqual({ state: "sent", dropped: 0 });
    expect(save.mock.calls.map(([sent]) => [sent.id, sent.answeredAt])).toEqual(
      [
        ["early", YESTERDAY],
        ["late", TODAY],
      ],
    );
    expect(await waiting.list(ME)).toEqual([]);
  });

  it("stops at the first one that can't go and keeps the rest", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const save = vi.fn<Save>(async () => offline);
    expect(await waiting.send(ME, save)).toEqual({
      state: "waiting",
      dropped: 0,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(await waiting.list(ME)).toHaveLength(2);
  });

  it.each([
    ["a 403 from in front of the API", turnedDown("forbidden")],
    [
      "a 400 with a code that isn't the API's refusal",
      turnedDown("bad_request"),
    ],
    ["a 4xx with no code at all", turnedDown()],
    ["a 409 the review route doesn't use", turnedDown("conflict")],
    ["a 404 from an address that doesn't exist", turnedDown("not_found")],
    [
      "a 5xx, even one that borrows the API's code",
      { ...offline, code: "recall_card_gone" },
    ],
    ["a dropped connection", offline],
  ])("keeps a review after %s, and stops the pass", async (_name, answer) => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const save = vi.fn<Save>(async () => answer);
    expect(await waiting.send(ME, save)).toEqual({
      state: "waiting",
      dropped: 0,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it.each([
    ["a 404 with the API's code for a card that's gone", "recall_card_gone"],
    ["a 404 for a chapter that was never started", "recall_not_started"],
    ["a 422 for a review id that was used", "review_id_reused"],
    ["a 400 for a body the API can't accept", "validation_failed"],
  ])("drops a review after %s, and counts it", async (_name, code) => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const save = vi.fn<Save>(async (sent) =>
      sent.id === "r1" ? turnedDown(code) : saved,
    );
    expect(await waiting.send(ME, save)).toEqual({ state: "sent", dropped: 1 });
    expect(await waiting.list(ME)).toEqual([]);
    expect(waiting.dropped()).toEqual({
      refused: 1,
      recalls: 0,
      saved: 1,
      unreadable: 0,
      damaged: false,
    });
    // Said until it's dismissed, since a screen can be left before it's read
    expect(waiting.dropped().refused).toBe(1);
    waiting.dismissDropped();
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it("counts every review dropped in a pass", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    await waiting.hold(ME, review("r3", TODAY, { cardId: "c3" }));
    const result = await waiting.send(ME, async (sent) =>
      sent.id === "r3" ? offline : turnedDown("recall_card_gone"),
    );
    expect(result).toEqual({ state: "waiting", dropped: 2 });
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r3"]);
    expect(droppedLine(waiting.dropped(), 0)).toBe(
      "2 reviews couldn't be saved, because their cards have changed.",
    );
  });

  it("says the others are saved only once nothing still waits", async () => {
    const waiting = createWaitingReviews(memory());
    for (const id of ["r1", "r2", "r3", "r4"]) {
      await waiting.hold(ME, review(id, TODAY, { cardId: id }));
    }
    let connected = false;
    const save: Save = async (sent) => {
      if (sent.id === "r1") return saved;
      if (sent.id === "r2") return turnedDown("recall_card_gone");
      return connected ? saved : offline;
    };
    await waiting.send(ME, save);
    const held = (await waiting.list(ME)).length;
    expect(held).toBe(2);
    expect(droppedLine(waiting.dropped(), held)).toBe(
      "1 review couldn't be saved, because its card has changed.",
    );
    connected = true;
    await waiting.send(ME, save);
    expect(await waiting.list(ME)).toEqual([]);
    expect(droppedLine(waiting.dropped(), 0)).toBe(
      "1 review couldn't be saved, because its card has changed. The other 3 are saved.",
    );
  });

  it("counts nothing as saved when no review was refused", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    await waiting.send(ME, async () => saved);
    expect(waiting.dropped().saved).toBe(0);
  });

  it("never counts a review that was undone as saved", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    await waiting.send(ME, async (sent) =>
      sent.id === "r1"
        ? { ok: true, data: null }
        : turnedDown("recall_card_gone"),
    );
    expect(waiting.dropped()).toMatchObject({ refused: 1, saved: 0 });
  });

  it("stops at a 401 and keeps everything", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const save = vi.fn<Save>(async () => signedOut);
    expect(await waiting.send(ME, save)).toEqual({
      state: "signed_out",
      dropped: 0,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(await waiting.list(ME)).toHaveLength(2);
  });

  it("answers waiting when a send throws, and keeps everything", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    const thrown = await waiting.send(ME, async () => {
      throw new TypeError("offline");
    });
    expect(thrown).toEqual({ state: "waiting", dropped: 0 });
    expect(await waiting.list(ME)).toHaveLength(1);
    // The next pass starts fresh, so the throw didn't leave it stuck
    expect(await waiting.send(ME, async () => saved)).toEqual({
      state: "sent",
      dropped: 0,
    });
  });

  it("sends nothing while the file can't be read, and leaves it as it was", async () => {
    const store = memory(fileOf(ME, [kept(review("r1", TODAY))]));
    const waiting = createWaitingReviews(store);
    store.failRead = true;
    const save = vi.fn<Save>(async () => saved);
    expect((await waiting.send(ME, save)).state).toBe("sent");
    expect(save).not.toHaveBeenCalled();
    store.failRead = false;
    expect(await waiting.list(ME)).toHaveLength(1);
  });

  it("gives up on a send that stalls after 10 seconds, and keeps the review", async () => {
    vi.useFakeTimers();
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    let signal: AbortSignal | undefined;
    const save = vi.fn<Save>((_review, options) => {
      signal = options?.signal;
      return new Promise<Saved>(() => {});
    });
    const pass = waiting.send(ME, save);
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pass).toEqual({ state: "waiting", dropped: 0 });
    expect(signal?.aborted).toBe(true);
    expect(await waiting.list(ME)).toHaveLength(1);
  });

  it("stops waiting for slow work after the limit, and never rejects", async () => {
    vi.useFakeTimers();
    const slow = within(new Promise<string>(() => {}), 5000, "late");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await slow).toBe("late");
    expect(await within(Promise.resolve("done"), 5000, "late")).toBe("done");
    expect(await within(Promise.reject(new Error("x")), 5000, "late")).toBe(
      "late",
    );
  });

  it("says which reviews the API saved, and only those", async () => {
    const told: string[] = [];
    const store = memory();
    const waiting = createWaitingReviews(store, async (userId, { id }) => {
      // Still in the file, so an app closed here has it in one place or the other
      expect(store.text).toContain(id);
      told.push(`${userId}/${id}`);
    });
    await waiting.save(ME, review("r1", TODAY), async () => saved);
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    await waiting.hold(ME, review("r3", TODAY, { cardId: "c3" }));
    await waiting.send(ME, async ({ id }) =>
      id === "r2" ? { ok: true, data: null } : saved,
    );
    expect(told).toEqual([`${ME}/r1`, `${ME}/r3`]);
  });

  it("drops an older held answer once a newer one to that card saves", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("old", YESTERDAY));
    await waiting.settle(ME, review("new", TODAY), true);
    expect(await waiting.list(ME)).toEqual([]);
  });

  it("remembers the latest saved answer that earned a mark", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.settle(ME, review("r1", TODAY), true);
    await waiting.settle(ME, review("r0", YESTERDAY), true);
    expect(await waiting.markedAt(ME)).toEqual(TODAY);
  });

  it("doesn't count an answer that was undone before it arrived", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    await waiting.send(ME, async () => ({ ok: true, data: null }));
    expect(await waiting.list(ME)).toEqual([]);
    expect(await waiting.markedAt(ME)).toBeNull();
  });

  it("forgets everything on a sign-out", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r1", TODAY));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    await waiting.settle(ME, review("r3", TODAY, { cardId: "c3" }), true);
    await waiting.clear();
    expect(store.text).toBeNull();
    expect(await waiting.list(ME)).toEqual([]);
    expect(await waiting.markedAt(ME)).toBeNull();
  });
});

describe("a rating saved from the sitting", () => {
  it("is on the phone before its request leaves, and off once it saves", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    const request = stalled();
    const atSend = { text: null as string | null };
    const done = waiting.save(ME, review("r1", TODAY), () => {
      atSend.text = store.text;
      return request.result;
    });
    await vi.waitFor(() => expect(atSend.text).not.toBeNull());
    expect(JSON.parse(atSend.text ?? "").reviews).toHaveLength(1);
    // Not waiting yet, so no waiting line or square shows for it
    expect(await waiting.list(ME)).toEqual([]);
    expect(await waiting.list(ME, true)).toHaveLength(1);
    request.answer(saved);
    expect(await done).toEqual({ result: saved, kept: false });
    expect(await waiting.list(ME, true)).toEqual([]);
    expect(await waiting.markedAt(ME)).toEqual(TODAY);
  });

  it("isn't sent a second time by a pass that starts while it's out", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("older", YESTERDAY, { cardId: "c2" }));
    const request = stalled();
    const live = vi.fn<Save>(() => request.result);
    const done = waiting.save(ME, review("r1", TODAY), live);
    await vi.waitFor(() => expect(live).toHaveBeenCalled());
    const pass = vi.fn<Save>(async () => saved);
    expect((await waiting.send(ME, pass)).state).toBe("sent");
    expect(pass.mock.calls.map(([sent]) => sent.id)).toEqual(["older"]);
    request.answer(saved);
    await done;
    expect(await waiting.list(ME, true)).toEqual([]);
  });

  it("stays on the phone when the request fails, and says it was kept", async () => {
    const waiting = createWaitingReviews(memory());
    const failed = await waiting.save(ME, review("r1", TODAY), async () => {
      throw new TypeError("offline");
    });
    expect(failed).toEqual({ result: offline, kept: true });
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r1"]);
    const other = await waiting.save(
      ME,
      review("r2", TODAY, { cardId: "c2" }),
      async () => turnedDown("forbidden"),
    );
    expect(other.kept).toBe(true);
    expect(await waiting.list(ME)).toHaveLength(2);
  });

  it("comes off the phone when the API will never take it, without a dropped line", async () => {
    const waiting = createWaitingReviews(memory());
    const refusal = turnedDown("recall_card_gone");
    expect(
      await waiting.save(ME, review("r1", TODAY), async () => refusal),
    ).toEqual({ result: refusal, kept: false });
    expect(await waiting.list(ME, true)).toEqual([]);
    // The sitting says so itself, so Today has nothing more to add
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it("says it wasn't kept when the phone couldn't write it", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    store.failWrite = true;
    expect(await waiting.hold(ME, review("r0", TODAY))).toBe(false);
    const failed = await waiting.save(
      ME,
      review("r1", TODAY),
      async () => offline,
    );
    expect(failed).toEqual({ result: offline, kept: false });
    // The request still goes out, so a working connection saves it anyway
    const sent = await waiting.save(ME, review("r2", TODAY), async () => saved);
    expect(sent.result).toBe(saved);
  });

  it("is kept when the connection stalls for 10 seconds", async () => {
    vi.useFakeTimers();
    const waiting = createWaitingReviews(memory());
    const done = waiting.save(
      ME,
      review("r1", TODAY),
      () => new Promise<Saved>(() => {}),
    );
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);
    expect(await done).toEqual({ result: offline, kept: true });
  });

  it("words a rating that neither the API nor the phone has", () => {
    expect(unsavedText("Good")).toBe(
      "The connection dropped before Good reached us, and this phone couldn't keep your answer. Save again to record it.",
    );
  });
});

describe("a mistake recall", () => {
  type SaveRecall = RecallApi["saveMistakeRecall"];
  const moved: Awaited<ReturnType<SaveRecall>> = {
    ok: true,
    data: { next: { step: "recall-2", dueOn: "2026-12-25" } },
  };
  const recall = (
    id: string,
    answeredAt: Date,
    over: Partial<RecallToSave> = {},
  ): RecallToSave => ({
    id,
    mistakeId: "m1",
    step: "recall-1",
    rating: "got-it",
    answeredAt,
    ...over,
  });
  const undo: Undo = async () => undone;
  const ok = () => vi.fn<SaveRecall>(async () => moved);
  const sentIds = (send: ReturnType<typeof ok>) =>
    send.mock.calls.map(([, { id }]) => id);
  const heldIds = async (waiting: ReturnType<typeof createWaitingReviews>) =>
    (await waiting.held(ME)).recalls.map(({ id }) => id);

  it("goes after the reviews, in the order given, with the time of each", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.holdRecall(ME, recall("m", YESTERDAY, { rating: "missed" }));
    // The phone's clock was set back between the two
    const earlier = new Date(YESTERDAY.getTime() - 60_000);
    await waiting.holdRecall(ME, recall("g", earlier));
    await waiting.hold(ME, review("r", TODAY));
    expect(await waiting.count(ME)).toBe(3);
    expect((await waiting.list(ME)).map(({ id }) => id)).toEqual(["r"]);

    const order: string[] = [];
    const send = vi.fn<SaveRecall>(async (_mistake, { id }) => {
      order.push(id);
      return moved;
    });
    const save: Save = async ({ id }) => {
      order.push(id);
      return saved;
    };
    expect(await waiting.send(ME, save, undo, send)).toEqual({
      state: "sent",
      dropped: 0,
    });
    expect(order).toEqual(["r", "m", "g"]);
    expect(send.mock.calls[1]?.slice(0, 2)).toEqual([
      "m1",
      {
        id: "g",
        step: "recall-1",
        rating: "got-it",
        answeredAt: earlier.toISOString(),
      },
    ]);
    expect(await waiting.count(ME)).toBe(0);
  });

  it("sent right away has no time, and is on the phone until it saves", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    const send = vi.fn<SaveRecall>(async () => {
      expect(store.text).toContain('"id":"now"');
      return moved;
    });
    const { result, kept: still } = await waiting.saveRecall(
      ME,
      recall("now", TODAY),
      send,
    );
    expect([result, still]).toEqual([moved, false]);
    expect(send.mock.calls[0]?.[1]).toEqual({
      id: "now",
      step: "recall-1",
      rating: "got-it",
    });
    expect(await waiting.count(ME, true)).toBe(0);
  });

  it("keeps its id when the reply was lost, so the API stores it once", async () => {
    const waiting = createWaitingReviews(memory());
    const lost = vi.fn<SaveRecall>(async () => offline);
    const first = await waiting.saveRecall(ME, recall("same", TODAY), lost);
    expect(first.kept).toBe(true);
    const send = ok();
    await waiting.send(ME, async () => saved, undo, send);
    expect(send.mock.calls[0]?.[1]).toMatchObject({
      id: "same",
      answeredAt: TODAY.toISOString(),
    });
    expect(await waiting.count(ME)).toBe(0);
  });

  it("no longer due when it arrives is dropped and said, and the rest still go", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.holdRecall(ME, recall("late", YESTERDAY));
    await waiting.holdRecall(ME, recall("next", TODAY, { mistakeId: "m2" }));
    const send = vi.fn<SaveRecall>(async (mistakeId) =>
      mistakeId === "m1" ? turnedDown("mistake_not_due") : moved,
    );
    expect(await waiting.send(ME, async () => saved, undo, send)).toEqual({
      state: "sent",
      dropped: 1,
    });
    expect(droppedLine(waiting.dropped(), await waiting.count(ME))).toBe(
      "1 mistake recall couldn't be saved, because its mistake has changed. The other one is saved.",
    );
  });

  it("refused right away comes off the phone, without a dropped line", async () => {
    const waiting = createWaitingReviews(memory());
    const { result, kept: still } = await waiting.saveRecall(
      ME,
      recall("a", TODAY),
      async () => turnedDown("mistake_not_due"),
    );
    expect(result).toMatchObject({ code: "mistake_not_due" });
    expect([still, await waiting.count(ME)]).toEqual([false, 0]);
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it.each([
    ["no connection", offline, "waiting"],
    ["a plain 404", turnedDown("not_found"), "waiting"],
    ["a 401", signedOut, "signed_out"],
  ] as const)(
    "stops at %s and keeps them all",
    async (_name, answer, state) => {
      const waiting = createWaitingReviews(memory());
      await waiting.holdRecall(ME, recall("a", YESTERDAY));
      await waiting.holdRecall(ME, recall("b", TODAY));
      const send = vi.fn<SaveRecall>(async () => answer);
      const pass = await waiting.send(ME, async () => saved, undo, send);
      expect(pass).toEqual({ state, dropped: 0 });
      expect(sentIds(send)).toEqual(["a"]);
      expect(await heldIds(waiting)).toEqual(["a", "b"]);
    },
  );

  it("held while a pass runs goes in the same pass", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.holdRecall(ME, recall("a", TODAY, { rating: "missed" }));
    const send = vi.fn<SaveRecall>(async (_mistake, { id }) => {
      if (id === "a") await waiting.holdRecall(ME, recall("b", TODAY));
      return moved;
    });
    await waiting.send(ME, async () => saved, undo, send);
    expect(sentIds(send)).toEqual(["a", "b"]);
  });

  it("waits behind one whose own request is still out", async () => {
    const waiting = createWaitingReviews(memory());
    let answer = (_result: typeof moved) => {};
    const out = waiting.saveRecall(
      ME,
      recall("out", TODAY),
      () => new Promise((resolve) => (answer = resolve)),
    );
    await waiting.holdRecall(ME, recall("behind", TODAY));
    const send = ok();
    const pass = await waiting.send(ME, async () => saved, undo, send);
    expect(pass.state).toBe("waiting");
    expect(send).not.toHaveBeenCalled();
    answer(moved);
    await out;
    await waiting.send(ME, async () => saved, undo, send);
    expect(sentIds(send)).toEqual(["behind"]);
  });

  it("is sent once a pass when the phone can't take it off its list", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.holdRecall(ME, recall("a", TODAY));
    store.failWrite = true;
    const send = ok();
    const pass = await waiting.send(ME, async () => saved, undo, send);
    expect(pass.state).toBe("waiting");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("tells the saved week of each one the API took, and only those", async () => {
    const took: string[] = [];
    const waiting = createWaitingReviews(
      memory(),
      undefined,
      async (who, one) => {
        took.push(`${who}/${one.id}`);
      },
    );
    await waiting.saveRecall(ME, recall("now", TODAY), ok());
    await waiting.holdRecall(ME, recall("no", TODAY));
    await waiting.send(
      ME,
      async () => saved,
      undo,
      async () => turnedDown("mistake_not_due"),
    );
    await waiting.holdRecall(ME, recall("yes", TODAY));
    await waiting.send(ME, async () => saved, undo, ok());
    expect(took).toEqual([`${ME}/now`, `${ME}/yes`]);
  });

  it("stays for the same account when the session ends, and counts", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r", TODAY));
    await waiting.holdRecall(ME, recall("a", TODAY));
    expect(await waiting.pause()).toBe(2);
    const send = ok();
    await waiting.send(OTHER, async () => saved, undo, send);
    expect(send).not.toHaveBeenCalled();
    expect(await waiting.count(ME)).toBe(0);
  });

  it("is gone after a sign-out, even when it's held after", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    const late = waiting.saveRecall(ME, recall("a", TODAY), async () => {
      await waiting.clear();
      return offline;
    });
    expect((await late).kept).toBe(false);
    expect(store.text).toBeNull();
  });

  it("reads a file from before mistakes were held, and leaves out entries it can't use", async () => {
    const older = createWaitingReviews(
      memory(fileOf(ME, [kept(review("r", TODAY))])),
    );
    expect(await older.held(ME)).toMatchObject({
      reviews: [{ id: "r" }],
      recalls: [],
    });
    const good = { ...recall("a", TODAY), answeredAt: TODAY.toISOString() };
    const recalls = [
      good,
      null,
      { ...good, id: "" },
      { ...good, mistakeId: 4 },
      { ...good, step: "check" },
      { ...good, rating: "toString" },
      { ...good, answeredAt: "soon" },
    ];
    const waiting = createWaitingReviews(memory(fileOf(ME, [], { recalls })));
    expect(await heldIds(waiting)).toEqual(["a"]);
    expect(waiting.dropped().unreadable).toBe(6);
  });
});

describe("a rating taken back", () => {
  /** Stores each rating once, as the API does, and can lose its reply on the way back */
  const api = () => {
    const state = {
      saved: [] as string[],
      undone: [] as string[],
      /** Every request, in order */
      heard: [] as string[],
      loseReply: false,
      cutOff: false,
    };
    const save: Save = async ({ id }) => {
      if (state.cutOff) return offline;
      state.heard.push(`save ${id}`);
      if (state.undone.includes(id)) return { ok: true, data: null };
      if (!state.saved.includes(id)) state.saved.push(id);
      return state.loseReply ? offline : saved;
    };
    const undo: Undo = async (id) => {
      if (state.cutOff) return offline;
      state.heard.push(`undo ${id}`);
      if (!state.saved.includes(id)) return turnedDown(UNDO_ERRORS.notFound);
      state.saved = state.saved.filter((one) => one !== id);
      state.undone.push(id);
      return undone;
    };
    return Object.assign(state, { save, undo });
  };

  it("is gone from the phone, and the API never hears of it", async () => {
    const server = api();
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c2" }));
    await waiting.hold(ME, review("r2", TODAY));
    expect(await waiting.takeBack(ME, "r2")).toBe("undone");
    expect((await waiting.list(ME)).map(({ id }) => id)).toEqual(["r1"]);
    expect(await waiting.send(ME, server.save, server.undo)).toEqual({
      state: "sent",
      dropped: 0,
    });
    expect(server.heard).toEqual(["save r1"]);
  });

  it("is undone on the API too when its reply was lost, before the card's next rating", async () => {
    const server = api();
    const store = memory();
    const waiting = createWaitingReviews(store);
    server.loseReply = true;
    const first = await waiting.save(ME, review("r1", TODAY), server.save);
    expect(first.kept).toBe(true);
    expect(server.saved).toEqual(["r1"]);

    server.cutOff = true;
    expect(await waiting.takeBack(ME, "r1")).toBe("undone");
    expect(await waiting.list(ME, true)).toEqual([]);
    await waiting.hold(ME, review("r2", new Date(TODAY.getTime() + 60_000)));
    expect((await waiting.send(ME, server.save, server.undo)).state).toBe(
      "waiting",
    );

    // The app closed and opened again before the connection came back
    server.cutOff = false;
    server.loseReply = false;
    const later = createWaitingReviews(store);
    expect((await later.send(ME, server.save, server.undo)).state).toBe("sent");
    expect(server.heard).toEqual(["save r1", "undo r1", "save r2"]);
    expect(server.saved).toEqual(["r2"]);
    await later.send(ME, server.save, server.undo);
    expect(server.heard).toHaveLength(3);
  });

  it("stops waiting when its request never arrived", async () => {
    const server = api();
    const waiting = createWaitingReviews(memory());
    server.cutOff = true;
    await waiting.save(ME, review("r1", TODAY), server.save);
    await waiting.takeBack(ME, "r1");
    server.cutOff = false;
    await waiting.send(ME, server.save, server.undo);
    await waiting.send(ME, server.save, server.undo);
    expect(server.heard).toEqual(["undo r1"]);
    expect(server.saved).toEqual([]);
  });

  it("doesn't count when it's taken back while a pass sends it", async () => {
    const server = api();
    const told: string[] = [];
    const waiting = createWaitingReviews(memory(), async (_, { id }) => {
      told.push(id);
    });
    await waiting.hold(ME, review("r1", YESTERDAY));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const request = stalled();
    const save = vi.fn<Save>(async (sent, options) => {
      const answer = await server.save(sent, options);
      return sent.id === "r1" ? request.result : answer;
    });
    const pass = waiting.send(ME, save, server.undo);
    await vi.waitFor(() => expect(save).toHaveBeenCalled());
    expect(await waiting.takeBack(ME, "r1")).toBe("undone");
    // Read by the pass already, and not sent yet
    expect(await waiting.takeBack(ME, "r2")).toBe("undone");
    request.answer(saved);
    expect(await pass).toEqual({ state: "sent", dropped: 0 });
    expect(server.heard).toEqual(["save r1", "undo r1"]);
    expect(told).toEqual([]);
    expect(await waiting.markedAt(ME)).toBeNull();
  });

  it("is left to the API once it was sent", async () => {
    const server = api();
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    await waiting.send(ME, server.save, server.undo);
    expect(await waiting.takeBack(ME, "r1")).toBe("sent");
    await waiting.send(ME, server.save, server.undo);
    expect(server.heard).toEqual(["save r1"]);
  });

  it("still waits and still counts when the phone can't write", async () => {
    const server = api();
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r1", TODAY));
    store.failWrite = true;
    expect(await waiting.takeBack(ME, "r1")).toBe("failed");
    store.failWrite = false;
    expect(await waiting.list(ME)).toHaveLength(1);
    await waiting.send(ME, server.save, server.undo);
    expect(server.saved).toEqual(["r1"]);
    expect(await waiting.markedAt(ME)).toEqual(TODAY);
  });

  it("writes nothing back after a sign-out", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r1", TODAY));
    const before = waiting.generation();
    await waiting.clear();
    expect(await waiting.takeBack(ME, "r1", before)).toBe("failed");
    expect(store.text).toBeNull();
  });

  it("asks once more only when the API might still take the undo", async () => {
    const waitingFor = async (answer: Awaited<ReturnType<Undo>>) => {
      const waiting = createWaitingReviews(
        memory(
          fileOf(ME, [kept(review("r2", TODAY))], { undos: ["r1", "", 5] }),
        ),
      );
      const save = vi.fn<Save>(async () => saved);
      const undo = vi.fn<Undo>(async () => answer);
      const { state } = await waiting.send(ME, save, undo);
      expect(undo.mock.calls.map(([id]) => id)).toEqual(["r1"]);
      return { state, saves: save.mock.calls.length };
    };
    for (const code of Object.values(UNDO_ERRORS)) {
      expect(await waitingFor(turnedDown(code))).toEqual({
        state: "sent",
        saves: 1,
      });
    }
    // An address that doesn't exist answers this too, so it settles nothing
    for (const answer of [offline, turnedDown("not_found")]) {
      expect(await waitingFor(answer)).toEqual({ state: "waiting", saves: 0 });
    }
    expect(await waitingFor({ ok: false, reason: "signed_out" })).toEqual({
      state: "signed_out",
      saves: 0,
    });
  });
});

describe("a session that ends without the person asking", () => {
  it("keeps what's held, with a rating whose save met a 401, and counts it", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r0", YESTERDAY, { cardId: "c2" }));
    const ended = await waiting.save(
      ME,
      review("r1", TODAY),
      async () => signedOut,
    );
    expect(ended.result).toBe(signedOut);
    const kept = await waiting.pause();
    expect(kept).toBe(2);
    expect(signedOutNotice({ endedElsewhere: true, kept })).toBe(
      "You were signed out. 2 reviews are waiting to sync on this phone. Sign in to the same account to save them.",
    );
    // The same account is back, in a later run of the app
    const save = vi.fn<Save>(async () => saved);
    const later = createWaitingReviews(store);
    expect((await later.send(ME, save)).state).toBe("sent");
    expect(save.mock.calls.map(([sent]) => sent.id)).toEqual(["r0", "r1"]);
    expect(await later.list(ME)).toEqual([]);
  });

  it("counts none when nothing is held or the file can't be read", async () => {
    expect(await createWaitingReviews(memory()).pause()).toBe(0);
    expect(await createWaitingReviews(memory("{not json")).pause()).toBe(0);
  });

  it("removes a damaged file, since whose it is can't be read", async () => {
    for (const setAside of [false, true]) {
      const store = memory("{not json");
      const waiting = createWaitingReviews(store);
      if (setAside) await waiting.list(ME);
      expect(await waiting.pause()).toBe(0);
      expect(store).toMatchObject({ text: null, aside: null });
      expect(await waiting.list(OTHER)).toEqual([]);
      expect(droppedLine(waiting.dropped(), 0)).toBeNull();
    }
  });

  it("never tells the next account what was refused in this one", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    await waiting.send(ME, async () => turnedDown("recall_card_gone"));
    expect(waiting.dropped().refused).toBe(1);
    await waiting.pause();
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it("sends what's held once the same account signs in again", async () => {
    const store = memory();
    const before = createWaitingReviews(store);
    await before.hold(ME, review("r1", TODAY));
    // The run that held it was killed, and the app opened with no session
    const waiting = createWaitingReviews(store);
    expect(await waiting.pause()).toBe(1);
    const save = vi.fn<Save>(async () => saved);
    expect((await waiting.send(ME, save)).state).toBe("sent");
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      id: "r1",
      answeredAt: TODAY,
    });
    expect(await waiting.list(ME)).toEqual([]);
  });

  it("never sends what's held for another account, and removes it when they sign in", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r1", TODAY));
    await waiting.pause();
    const save = vi.fn<Save>(async () => saved);
    await waiting.send(OTHER, save);
    expect(save).not.toHaveBeenCalled();
    expect(store.text).toBeNull();
  });

  it("stops a pass it interrupts, so nothing more goes out under the next session", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const request = stalled();
    const save = vi.fn<Save>(() => request.result);
    const pass = waiting.send(ME, save);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(await waiting.pause()).toBe(2);
    request.answer(saved);
    expect((await pass).state).toBe("waiting");
    expect(save).toHaveBeenCalledTimes(1);
    // Both go again later, and the API stores each id once
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("keeps a rating whose hold was still queued when it ended", async () => {
    const waiting = createWaitingReviews(memory());
    const done = waiting.save(ME, review("r1", TODAY), async () => offline);
    const paused = waiting.pause();
    await done;
    expect(await paused).toBe(1);
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r1"]);
  });

  it("never lets a late hold replace the next account's file", async () => {
    const waiting = createWaitingReviews(memory());
    const before = waiting.generation();
    await waiting.pause();
    await waiting.hold(OTHER, review("theirs", TODAY));
    expect(await waiting.hold(ME, review("r1", TODAY), before)).toBe(false);
    expect((await waiting.list(OTHER)).map((r) => r.id)).toEqual(["theirs"]);
  });
});

describe("a sign-out with reviews held", () => {
  it("ignores a hold and a settle that arrive after it", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    const before = waiting.generation();
    await waiting.clear();
    expect(waiting.generation()).not.toBe(before);
    expect(await waiting.hold(ME, review("r1", TODAY), before)).toBe(false);
    expect(await waiting.settle(ME, review("r2", TODAY), true, before)).toBe(
      false,
    );
    expect(store.text).toBeNull();
  });

  it("writes nothing when a stalled save fails after it, so the next account sends nothing", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    const request = stalled();
    const done = waiting.save(ME, review("r1", TODAY), () => request.result);
    await vi.waitFor(() => expect(store.text).not.toBeNull());
    await waiting.clear();
    request.answer(offline);
    expect((await done).kept).toBe(false);
    expect(store.text).toBeNull();
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(OTHER, save)).toEqual({
      state: "sent",
      dropped: 0,
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("writes nothing when the hold itself runs after it", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    const done = waiting.save(ME, review("r1", TODAY), async () => offline);
    // Queued behind the hold, but the session has already ended by the time it runs
    const cleared = waiting.clear();
    expect((await done).kept).toBe(false);
    await cleared;
    expect(store.text).toBeNull();
  });

  it("stops a pass that it interrupts, without settling or sending more", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r1", YESTERDAY, { cardId: "c1" }));
    await waiting.hold(ME, review("r2", TODAY, { cardId: "c2" }));
    const request = stalled();
    const save = vi.fn<Save>(() => request.result);
    const pass = waiting.send(ME, save);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waiting.clear();
    // The next account holds one of its own before the old request answers
    await waiting.hold(OTHER, review("theirs", TODAY));
    request.answer(saved);
    expect(await pass).toEqual({ state: "waiting", dropped: 0 });
    expect(save).toHaveBeenCalledTimes(1);
    expect((await waiting.list(OTHER)).map((r) => r.id)).toEqual(["theirs"]);
    expect(await waiting.markedAt(OTHER)).toBeNull();
  });

  it("starts a new pass for the next account while the old one is still out", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));
    const request = stalled();
    const old = waiting.send(ME, () => request.result);
    await waiting.clear();
    await waiting.hold(OTHER, review("theirs", TODAY));
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(OTHER, save)).toEqual({
      state: "sent",
      dropped: 0,
    });
    expect(save.mock.calls.map(([sent]) => sent.id)).toEqual(["theirs"]);
    request.answer(saved);
    expect((await old).state).toBe("waiting");
  });
});

describe("a reset", () => {
  type SaveRecall = RecallApi["saveMistakeRecall"];
  const none = Promise.resolve(new Set<string>());
  const mistakes = (...ids: string[]) => Promise.resolve(new Set(ids));
  const recall = (id: string, mistakeId: string): RecallToSave => ({
    id,
    mistakeId,
    step: "recall-1",
    rating: "got-it",
    answeredAt: TODAY,
  });
  const heldIds = async (waiting: ReturnType<typeof createWaitingReviews>) => {
    const { reviews, recalls } = await waiting.held(ME, true);
    return [...reviews, ...recalls].map(({ id }) => id);
  };
  const cleared = (id: string, at = TODAY) =>
    review(id, at, { trackId: "dsa", cardId: id });
  const other = (id: string, at = TODAY) => review(id, at, { cardId: id });

  it("of one track drops its answers, and the other tracks' still send", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, cleared("d1"));
    await waiting.hold(ME, other("s1"));
    await waiting.hold(ME, cleared("d2"));
    await waiting.holdRecall(ME, recall("m-dsa", "gone"));
    await waiting.holdRecall(ME, recall("m-other", "stays"));
    await waiting.holdRecall(ME, recall("m-unknown", "unknown"));
    expect(await waiting.forget(ME, "dsa", mistakes("gone"))).toBe(true);
    // Read by a new copy, as after the app restarts
    expect(await heldIds(createWaitingReviews(store))).toEqual([
      "s1",
      "m-other",
      "m-unknown",
    ]);

    const save = vi.fn<Save>(async () => saved);
    const send = vi.fn<SaveRecall>(async (id) =>
      id === "unknown"
        ? turnedDown("mistake_gone")
        : { ok: true, data: { next: null } },
    );
    const pass = await waiting.send(ME, save, async () => undone, send);
    expect(pass.state).toBe("sent");
    expect(save.mock.calls.map(([{ id }]) => id)).toEqual(["s1"]);
    expect(send.mock.calls.map(([id]) => id)).toEqual(["stays", "unknown"]);
    expect(await waiting.count(ME)).toBe(0);
  });

  it("of everything drops every answer, undo, and mark", async () => {
    const store = memory();
    const waiting = createWaitingReviews(store);
    await waiting.settle(ME, other("marked"), true);
    await waiting.save(ME, other("lost"), async () => offline);
    await waiting.takeBack(ME, "lost");
    await waiting.hold(ME, cleared("d1"));
    await waiting.hold(ME, other("s1"));
    await waiting.holdRecall(ME, recall("m1", "unknown"));
    expect(await waiting.markedAt(ME)).toEqual(TODAY);

    await waiting.forget(ME, null, none);
    const undo = vi.fn<Undo>(async () => undone);
    const save = vi.fn<Save>(async () => saved);
    expect((await waiting.send(ME, save, undo)).state).toBe("sent");
    expect([save, undo].map((one) => one.mock.calls.length)).toEqual([0, 0]);
    expect(await waiting.count(ME)).toBe(0);
    expect(await waiting.markedAt(ME)).toBeNull();
  });

  it.each([
    ["was saved just before the reset", saved],
    ["is refused after it", turnedDown("recall_not_started")],
    ["never got there", offline],
  ])(
    "stops an answer being sent that %s from coming back, and the pass goes on",
    async (_name, reply) => {
      const took: string[] = [];
      const waiting = createWaitingReviews(memory(), async (_who, { id }) => {
        took.push(id);
      });
      await waiting.hold(ME, cleared("d1", YESTERDAY));
      await waiting.hold(ME, cleared("d2", YESTERDAY));
      await waiting.hold(ME, other("s1"));
      const out = stalled();
      const save = vi.fn<Save>(({ id }) =>
        id === "d1" ? out.result : Promise.resolve(saved),
      );
      const pass = waiting.send(ME, save);
      await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      const forgot = waiting.forget(ME, "dsa", none);
      out.answer(reply);
      await forgot;
      expect(await pass).toEqual({ state: "sent", dropped: 0 });
      expect(save.mock.calls.map(([{ id }]) => id)).toEqual(["d1", "s1"]);
      expect(took).toEqual(["s1"]);
      expect(await heldIds(waiting)).toEqual([]);
      // The person cleared it, so it isn't said to be lost
      expect(droppedLine(waiting.dropped(), 0)).toBeNull();
    },
  );

  it("isn't undone by a rating whose own request is still out", async () => {
    const took = vi.fn(async () => {});
    const waiting = createWaitingReviews(memory(), took);
    const out = stalled();
    const rating = waiting.save(ME, cleared("d1"), () => out.result);
    await waiting.forget(ME, "dsa", none);
    out.answer(saved);
    await rating;
    expect(took).not.toHaveBeenCalled();
    expect(await waiting.markedAt(ME)).toBeNull();
    expect(await heldIds(waiting)).toEqual([]);
  });

  it("isn't undone by a mistake recall whose request is still out", async () => {
    const took = vi.fn(async () => {});
    const waiting = createWaitingReviews(memory(), undefined, took);
    await waiting.holdRecall(ME, recall("m1", "gone"));
    let answer = (_result: Awaited<ReturnType<SaveRecall>>) => {};
    const send = vi.fn<SaveRecall>(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const pass = waiting.send(
      ME,
      async () => saved,
      async () => undone,
      send,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await waiting.forget(ME, "dsa", mistakes("gone"));
    answer(turnedDown("mistake_gone"));
    expect(await pass).toEqual({ state: "sent", dropped: 0 });
    expect(took).not.toHaveBeenCalled();
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it("lets an answer given after it save and count as usual", async () => {
    const took = vi.fn(async () => {});
    const waiting = createWaitingReviews(memory(), took);
    await waiting.forget(ME, "dsa", none);
    await waiting.hold(ME, cleared("new"));
    await waiting.send(ME, async () => saved);
    expect(took).toHaveBeenCalledTimes(1);
    expect(await waiting.markedAt(ME)).toEqual(TODAY);
  });

  it("leaves an undo the API answers is gone, which blocks nothing", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.save(ME, cleared("d1"), async () => offline);
    await waiting.takeBack(ME, "d1");
    await waiting.hold(ME, other("s1"));
    await waiting.forget(ME, "dsa", none);
    const undo = vi.fn<Undo>(async () => turnedDown(UNDO_ERRORS.notFound));
    const save = vi.fn<Save>(async () => saved);
    expect((await waiting.send(ME, save, undo)).state).toBe("sent");
    expect((await waiting.send(ME, save, undo)).state).toBe("sent");
    expect(undo).toHaveBeenCalledTimes(1);
    expect(save.mock.calls.map(([{ id }]) => id)).toEqual(["s1"]);
  });

  it("never touches another account's file", async () => {
    const text = fileOf(OTHER, [kept(cleared("theirs"))]);
    const store = memory(text);
    const waiting = createWaitingReviews(store);
    expect(await waiting.forget(ME, null, none)).toBe(false);
    expect(store.text).toBe(text);
  });

  it("on another device leaves answers the API refuses, which don't block the rest", async () => {
    // One from a build before cards carried the time they joined recall
    const old = kept(cleared("old", YESTERDAY));
    const dated = kept(cleared("dated", YESTERDAY));
    const addedAt = "2026-12-01T09:00:00.000Z";
    const store = memory(
      fileOf(ME, [
        old,
        { ...dated, card: { ...dated.card, addedAt } },
        kept(other("s1")),
      ]),
    );
    const waiting = createWaitingReviews(store);
    const save = vi.fn<Save>(async ({ card }) =>
      card.trackId === "dsa" ? turnedDown("recall_not_started") : saved,
    );
    expect(await waiting.send(ME, save)).toEqual({ state: "sent", dropped: 2 });
    expect(save.mock.calls.map(([{ card }]) => card.addedAt)).toEqual([
      undefined,
      addedAt,
      undefined,
    ]);
    expect(await waiting.count(ME)).toBe(0);
  });
});

describe("a file from another account", () => {
  const theirs = () => fileOf(OTHER, [kept(review("theirs", TODAY))]);

  it("is never listed, sent, or settled, and a send removes it", async () => {
    const store = memory(theirs());
    const waiting = createWaitingReviews(store);
    expect(await waiting.list(ME)).toEqual([]);
    expect(await waiting.markedAt(ME)).toBeNull();
    expect(await waiting.settle(ME, review("r1", TODAY), true)).toBe(false);
    // Reading and settling leave it alone, in case it's the next account's own
    expect(store.text).toBe(theirs());
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(ME, save)).toEqual({ state: "sent", dropped: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(store.text).toBeNull();
  });

  it("is replaced by this account's first held review", async () => {
    const store = memory(theirs());
    const waiting = createWaitingReviews(store);
    expect(await waiting.hold(ME, review("mine", TODAY))).toBe(true);
    const file = JSON.parse(store.text ?? "");
    expect(file.userId).toBe(ME);
    expect(file.reviews.map((r: { id: string }) => r.id)).toEqual(["mine"]);
    expect(await waiting.list(OTHER)).toEqual([]);
  });
});

describe("a file that can't be used", () => {
  it("isn't written over after a read that failed", async () => {
    const before = fileOf(ME, [kept(review("r1", YESTERDAY))]);
    const store = memory(before);
    const waiting = createWaitingReviews(store);
    store.failRead = true;
    expect(await waiting.list(ME)).toEqual([]);
    expect(await waiting.hold(ME, review("r2", TODAY))).toBe(false);
    expect(await waiting.settle(ME, review("r1", YESTERDAY), false)).toBe(
      false,
    );
    expect(store.text).toBe(before);
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
    // Once it reads again, the review from before is still there
    store.failRead = false;
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r1"]);
  });

  it("is set aside when it's damaged, counted, and then started again", async () => {
    const store = memory("{not json");
    const waiting = createWaitingReviews(store);
    expect(await waiting.list(ME)).toEqual([]);
    expect(store.aside).toBe("{not json");
    expect(store.text).toBeNull();
    expect(waiting.dropped()).toEqual({
      refused: 0,
      recalls: 0,
      saved: 0,
      unreadable: 0,
      damaged: true,
    });
    expect(await waiting.hold(ME, review("r1", TODAY))).toBe(true);
    expect(store.aside).toBe("{not json");
    expect(await waiting.list(ME)).toHaveLength(1);
  });

  it.each([
    ["a newer version", fileOf(ME, [], { version: 2 })],
    ["no version", JSON.stringify({ reviews: [], markedAt: null })],
    ["no owner", JSON.stringify({ version: 1, reviews: [] })],
    ["a list that isn't one", fileOf(ME, [], { reviews: "none" })],
    ["something that isn't a file at all", "null"],
  ])("is set aside when it has %s", async (_name, text) => {
    const store = memory(text);
    const waiting = createWaitingReviews(store);
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(ME, save)).toEqual({ state: "sent", dropped: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(store.aside).toBe(text);
    expect(waiting.dropped().damaged).toBe(true);
  });

  it("stays as it is when it can't be set aside", async () => {
    const store = memory("{not json");
    store.setAside = async () => {
      throw new Error("can't move");
    };
    const waiting = createWaitingReviews(store);
    expect(await waiting.hold(ME, review("r1", TODAY))).toBe(false);
    expect(store.text).toBe("{not json");
  });

  it("loses only its malformed entries, counted once, and still sends the rest", async () => {
    const good = kept(review("good", TODAY));
    const store = memory(
      fileOf(ME, [
        good,
        null,
        "text",
        { ...good, id: "no-card", card: null },
        { ...good, id: "bad-time", answeredAt: "soon" },
        { ...good, id: "bad-rating", rating: "perfect" },
        { ...good, id: 7 },
      ]),
    );
    const waiting = createWaitingReviews(store);
    const save = vi.fn<Save>(async () => saved);
    expect(await waiting.send(ME, save)).toEqual({ state: "sent", dropped: 0 });
    expect(save.mock.calls.map(([sent]) => sent.id)).toEqual(["good"]);
    expect(waiting.dropped()).toEqual({
      refused: 0,
      recalls: 0,
      saved: 0,
      unreadable: 6,
      damaged: false,
    });
    await waiting.list(ME);
    expect(waiting.dropped().unreadable).toBe(6);
    expect(store.aside).toBeNull();
  });

  it("is removed with the one set aside when the session ends", async () => {
    const store = memory("{not json");
    const waiting = createWaitingReviews(store);
    await waiting.hold(ME, review("r1", TODAY));
    expect(store.aside).not.toBeNull();
    await waiting.clear();
    expect(store.aside).toBeNull();
    expect(store.text).toBeNull();
    // The next account isn't told about this one's files
    expect(droppedLine(waiting.dropped(), 0)).toBeNull();
  });

  it("says what was dropped in one plain line", () => {
    const none = {
      refused: 0,
      recalls: 0,
      saved: 0,
      unreadable: 0,
      damaged: false,
    };
    expect(droppedLine(none, 0)).toBeNull();
    expect(droppedLine({ ...none, refused: 1 }, 0)).toBe(
      "1 review couldn't be saved, because its card has changed.",
    );
    expect(droppedLine({ ...none, unreadable: 1 }, 0)).toBe(
      "1 review kept on this phone couldn't be read, so it wasn't saved.",
    );
    expect(droppedLine({ ...none, unreadable: 3 }, 0)).toBe(
      "3 reviews kept on this phone couldn't be read, so they weren't saved.",
    );
    expect(droppedLine({ ...none, unreadable: 2, damaged: true }, 0)).toBe(
      "Some reviews kept on this phone couldn't be read, so they weren't saved.",
    );
    expect(droppedLine({ ...none, recalls: 1, saved: 2 }, 0)).toBe(
      "1 mistake recall couldn't be saved, because its mistake has changed. The other 2 are saved.",
    );
    expect(droppedLine({ ...none, refused: 1, recalls: 2 }, 0)).toBe(
      "1 review couldn't be saved, because its card has changed. 2 mistake recalls couldn't be saved, because their mistakes have changed.",
    );
    const both = droppedLine({ ...none, refused: 2, unreadable: 1 }, 0);
    expect(both).toBe(
      "2 reviews couldn't be saved, because their cards have changed. 1 review kept on this phone couldn't be read, so it wasn't saved.",
    );
    expect(both).not.toMatch(/lost|gone|sorry|warning|[\u2018\u2019\u2014;]/i);
  });
});

describe("the files on the phone", () => {
  const { kept: main, next, aside } = WAITING_FILES;

  it("writes to a second file and moves it over the first", async () => {
    const files = disk({ [main]: "old" });
    const moved: string[] = [];
    const move = files.move;
    files.move = async (from, to) => {
      // The old file is whole until the new one is ready beside it
      moved.push(`${files.files.get(to)} <- ${files.files.get(from)}`);
      await move(from, to);
    };
    await createWaitingStore(files).write("new");
    expect(moved).toEqual(["old <- new"]);
    expect([...files.files]).toEqual([[main, "new"]]);
  });

  it("keeps the last good list when a write is cut short", async () => {
    const files = disk();
    const waiting = createWaitingReviews(createWaitingStore(files));
    await waiting.hold(ME, review("r1", YESTERDAY));
    const before = files.files.get(main);
    files.cutShort = true;
    expect(await waiting.hold(ME, review("r2", TODAY))).toBe(false);
    expect(files.files.get(main)).toBe(before);
    files.cutShort = false;
    expect((await waiting.list(ME)).map((r) => r.id)).toEqual(["r1"]);
    expect(await waiting.hold(ME, review("r2", TODAY))).toBe(true);
    expect(await waiting.list(ME)).toHaveLength(2);
  });

  it("finishes a swap that stopped before the new file moved in", async () => {
    const text = fileOf(ME, [kept(review("r1", TODAY))]);
    const files = disk({ [next]: text });
    const store = createWaitingStore(files);
    expect(await store.read()).toBe(text);
    expect([...files.files.keys()]).toEqual([main]);
  });

  it("clears what a killed run left behind, and keeps the list", async () => {
    const text = fileOf(ME, [kept(review("r1", TODAY))]);
    const files = disk({ [main]: text, [next]: "half", [aside]: "{not json" });
    const waiting = createWaitingReviews(createWaitingStore(files));
    expect(await waiting.pause()).toBe(1);
    expect([...files.files]).toEqual([[main, text]]);
  });

  it("keeps a whole list that only reached the second file", async () => {
    const text = fileOf(ME, [kept(review("r1", TODAY))]);
    const files = disk({ [next]: text });
    const waiting = createWaitingReviews(createWaitingStore(files));
    expect(await waiting.pause()).toBe(1);
    expect([...files.files]).toEqual([[main, text]]);
  });

  it("leaves nothing a later run would read when a sign-out is cut short", async () => {
    const files = disk({
      [main]: fileOf(ME, [kept(review("r1", TODAY))]),
      [next]: fileOf(ME, [kept(review("r1", TODAY))]),
    });
    const gone: string[] = [];
    const remove = files.delete;
    files.delete = (name) => {
      gone.push(name);
      remove(name);
    };
    await createWaitingStore(files).remove();
    // Alone, the second file would be taken for the list
    expect(gone).toEqual([next, main]);
  });

  it("tells a missing file from one that can't be read", async () => {
    const files = disk();
    const store = createWaitingStore(files);
    expect(await store.read()).toBeNull();
    files.files.set(main, "x");
    files.text = async () => {
      throw new Error("can't read");
    };
    await expect(store.read()).rejects.toThrow("can't read");
  });

  it("moves a damaged file aside, and removes it with the rest at sign-out", async () => {
    const files = disk({ [main]: "{not json", [next]: "half" });
    const waiting = createWaitingReviews(createWaitingStore(files));
    expect(await waiting.list(ME)).toEqual([]);
    expect([...files.files]).toEqual([[aside, "{not json"]]);
    await waiting.hold(ME, review("r1", TODAY));
    expect([...files.files.keys()].sort()).toEqual([aside, main].sort());
    await waiting.clear();
    expect(files.files.size).toBe(0);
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

  it("takes today from the day's own start when the clocks change", () => {
    // Toronto's recall day that began on 31 October 2026 is 25 hours long
    const ends = new Date("2026-11-01T09:00:00Z");
    const started = new Date("2026-10-31T08:00:00Z");
    const firstHour = review("r1", new Date("2026-10-31T08:30:00Z"), {
      dueAt: "2026-10-30T09:00:00Z",
    });
    expect(pendingToday([firstHour], null, ends, started)).toBe(true);
    // Without the start the day is taken as 24 hours, and its first hour is missed
    expect(pendingToday([firstHour], null, ends)).toBe(false);

    // The one that began on 7 March 2026 is 23 hours long
    const shortEnds = new Date("2026-03-08T08:00:00Z");
    const shortStarted = new Date("2026-03-07T09:00:00Z");
    const dayBefore = review("r2", new Date("2026-03-07T08:30:00Z"), {
      dueAt: "2026-03-01T09:00:00Z",
    });
    expect(pendingToday([dayBefore], null, shortEnds, shortStarted)).toBe(
      false,
    );
    expect(pendingToday([dayBefore], null, shortEnds)).toBe(true);
  });

  it("is never counted twice once the review syncs", async () => {
    const waiting = createWaitingReviews(memory());
    await waiting.hold(ME, review("r1", TODAY));

    // Before: the server counts Monday only, and today waits
    const before = week(1);
    const pendingBefore = pendingToday(
      await waiting.list(ME),
      await waiting.markedAt(ME),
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
    await waiting.send(ME, async () => saved);
    const after = week(2);
    const pendingAfter = pendingToday(
      await waiting.list(ME),
      await waiting.markedAt(ME),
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
