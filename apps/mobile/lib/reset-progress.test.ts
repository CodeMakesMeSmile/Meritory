import {
  type ProgressCounts,
  RESET_ERRORS,
  type ResetCountsResponse,
  SESSION_ERRORS,
} from "@meritory/contracts";
import {
  RESET_FAILED,
  RESET_NOT_PICKED,
  type RecallResult,
  type ResetTarget,
  type ReviewToSave,
  resetUnsure,
} from "@meritory/recall-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PasswordResult } from "./confirm-password";
import {
  CHECK_AGAIN,
  CHECK_WAIT_MS,
  createResetFlow,
  EVERYTHING,
  forgetProgress,
  nothingToReset,
  RESET_CODES,
  RESET_WAIT_MS,
  type ResetAccount,
  type ResetState,
  resetOptions,
  signedInWhen,
} from "./reset-progress";
import { createWaitingReviews, type WaitingStore } from "./waiting-reviews";

const some = (cards: number): ProgressCounts => ({
  cards,
  attempts: 2,
  mistakes: 1,
  marks: 3,
});
const none: ProgressCounts = { cards: 0, attempts: 0, mistakes: 0, marks: 0 };

const FULL: ResetCountsResponse = {
  tracks: [
    { trackId: "dsa", counts: some(84) },
    { trackId: "design", counts: some(20) },
  ],
  everything: { cards: 104, attempts: 4, mistakes: 2, marks: 6 },
};
const NO_DSA: ResetCountsResponse = {
  tracks: [{ trackId: "design", counts: some(20) }],
  everything: some(20),
};
const EMPTY: ResetCountsResponse = { tracks: [], everything: none };

const DSA: ResetTarget = {
  scope: "track",
  trackId: "dsa",
  name: "Data structures",
};

type Reply = RecallResult<undefined>;
const done: Reply = { ok: true, data: undefined };
const noReply: Reply = { ok: false, reason: "failed" };
const signedOut: Reply = { ok: false, reason: "signed_out" };
const answered = (code: string): Reply => ({
  ok: false,
  reason: "failed",
  code,
});

function setUp(
  over: {
    account?: ResetAccount | null;
    replies?: (Reply | Promise<Reply>)[];
  } = {},
) {
  const account =
    over.account === undefined
      ? { owner: false, hasPassword: true }
      : over.account;
  const replies = [...(over.replies ?? [])];
  const server: { counts: ResetCountsResponse | null } = { counts: FULL };
  const parts = {
    loadCounts: vi.fn(
      async (): Promise<RecallResult<ResetCountsResponse>> =>
        server.counts
          ? { ok: true, data: server.counts }
          : { ok: false, reason: "failed" },
    ),
    loadTracks: vi.fn(async () => [
      { id: "dsa", name: "Data structures" },
      { id: "design", name: "Design" },
      { id: "unstarted", name: "Unstarted" },
    ]),
    loadAccount: vi.fn(async () => account),
    reset: vi.fn(
      async (_target: ResetTarget, _confirm?: string) =>
        (await replies.shift()) ?? done,
    ),
    confirmPassword: vi.fn(
      async (_password: string): Promise<PasswordResult> => ({ ok: true }),
    ),
    forget: vi.fn(async (_trackId: string | null) => {}),
    sync: vi.fn(async () => {}),
    onSignedOut: vi.fn(),
  };
  const states: ResetState[] = [];
  const flow = createResetFlow(parts, (state) => states.push(state));
  return { flow, parts, server, states };
}

/** The dialog open on one track */
async function asking(over: Parameters<typeof setUp>[0] = {}, pick = "dsa") {
  const all = setUp(over);
  await all.flow.load();
  all.flow.pick(pick);
  all.flow.ask(true);
  expect(all.flow.state().step).toBe("asking");
  return all;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("what can be reset", () => {
  it("copies the server's own codes", () => {
    expect(RESET_CODES).toEqual({
      password: SESSION_ERRORS.confirmPassword,
      words: RESET_ERRORS.confirm,
    });
  });

  it("lists each started track by its title, then Everything", async () => {
    const { flow } = setUp();
    await flow.load();
    expect(resetOptions(flow.state())).toEqual([
      { value: "dsa", label: "Data structures" },
      { value: "design", label: "Design" },
      { value: EVERYTHING, label: "Everything" },
    ]);
  });

  it("is nothing until something is started, such as only a job's cards", () => {
    expect(nothingToReset(EMPTY)).toBe(true);
    expect(nothingToReset({ tracks: [], everything: some(1) })).toBe(false);
  });

  it("says when it can't load, and loads on another try", async () => {
    const { flow, server } = setUp();
    server.counts = null;
    await flow.load();
    expect(flow.state().load).toBe("failed");
    server.counts = FULL;
    await flow.load();
    expect(flow.state()).toMatchObject({ load: "ready", counts: FULL });
  });

  it("keeps showing what it had when a later load fails", async () => {
    const { flow, server } = setUp();
    await flow.load();
    server.counts = null;
    await flow.load();
    expect(flow.state()).toMatchObject({ load: "ready", counts: FULL });
  });

  it("ends the session when the server says it's over", async () => {
    const { flow, parts } = setUp();
    parts.loadCounts.mockResolvedValue({ ok: false, reason: "signed_out" });
    await flow.load();
    expect(parts.onSignedOut).toHaveBeenCalledTimes(1);
  });
});

describe("asking for a reset", () => {
  it("needs a pick, and says so until there is one", async () => {
    const { flow } = setUp();
    await flow.load();
    flow.ask(true);
    expect(flow.state()).toMatchObject({
      step: "closed",
      pickError: RESET_NOT_PICKED,
    });
    flow.pick("dsa");
    expect(flow.state().pickError).toBeNull();
  });

  it("shows what that track has, or all of them", async () => {
    const one = await asking();
    expect(one.flow.state().asked).toEqual({ target: DSA, counts: some(84) });
    const all = await asking({}, EVERYTHING);
    expect(all.flow.state().asked).toEqual({
      target: { scope: "everything" },
      counts: FULL.everything,
    });
  });

  it("opens nothing and sends nothing with no connection, and keeps the pick", async () => {
    const { flow, parts } = setUp();
    await flow.load();
    flow.pick("dsa");
    flow.ask(false);
    expect(flow.state()).toMatchObject({ step: "closed", picked: "dsa" });
    flow.ask(true);
    await flow.confirm("reset", false);
    expect(flow.state()).toMatchObject({ step: "closed", picked: "dsa" });
    expect(parts.reset).not.toHaveBeenCalled();
  });

  it("checks the typed words when the button is pressed", async () => {
    const { flow, parts } = await asking({}, EVERYTHING);
    await flow.confirm("reset", true);
    expect(flow.state()).toMatchObject({
      step: "asking",
      wordError: 'Type "reset everything" to clear every track.',
    });
    flow.edit();
    expect(flow.state().wordError).toBeNull();
    expect(parts.reset).not.toHaveBeenCalled();
    await flow.confirm(" Reset everything ", true);
    expect(parts.reset).toHaveBeenCalledTimes(1);
  });

  it("needs no words from the owner, and sends none", async () => {
    const { flow, parts } = await asking({
      account: { owner: true, hasPassword: true },
    });
    await flow.confirm("", true);
    expect(parts.reset.mock.calls).toEqual([[DSA]]);
  });

  it("asks for the words when the server doesn't count the account as the owner's", async () => {
    const { flow } = await asking({
      account: { owner: true, hasPassword: true },
      replies: [answered(RESET_CODES.words)],
    });
    await flow.confirm("", true);
    expect(flow.state()).toMatchObject({
      step: "asking",
      account: { owner: false },
      wordError: 'Type "reset" to clear this track.',
    });
  });

  it("asks for the words when the account didn't load", async () => {
    const { flow, parts } = await asking({ account: null });
    await flow.confirm("", true);
    expect(flow.state().wordError).not.toBeNull();
    expect(parts.reset).not.toHaveBeenCalled();
  });

  it("is sent once however often the button is pressed, and can't be closed meanwhile", async () => {
    let answer = (_reply: Reply) => {};
    const { flow, parts } = await asking({
      replies: [new Promise<Reply>((resolve) => (answer = resolve))],
    });
    const first = flow.confirm("reset", true);
    await flow.confirm("reset", true);
    flow.close();
    expect(flow.state().step).toBe("sending");
    answer(done);
    await first;
    expect(parts.reset).toHaveBeenCalledTimes(1);
    expect(flow.state().step).toBe("closed");
  });
});

describe("a reset that worked", () => {
  it("clears the phone, then syncs, and says so until the next pick", async () => {
    const { flow, parts, server } = await asking();
    const order: string[] = [];
    parts.forget.mockImplementation(async (id) => {
      order.push(`forget ${id}`);
    });
    parts.sync.mockImplementation(async () => {
      order.push("sync");
    });
    server.counts = NO_DSA;
    await flow.confirm("reset", true);
    expect(order).toEqual(["forget dsa", "sync"]);
    const text =
      "Data structures is reset. Start a chapter whenever you're ready.";
    expect(flow.state()).toMatchObject({
      step: "closed",
      picked: null,
      counts: NO_DSA,
      notice: { tone: "success", text },
    });
    await flow.load();
    expect(flow.state().notice?.text).toBe(text);
    flow.pick("design");
    expect(flow.state().notice).toBeNull();
  });

  it("never offers the track again, even when the counts can't load after", async () => {
    const { flow, server } = await asking();
    server.counts = null;
    await flow.confirm("reset", true);
    expect(flow.state().counts).toEqual(NO_DSA);
  });

  it("of everything leaves nothing to reset", async () => {
    const { flow, parts, server } = await asking({}, EVERYTHING);
    server.counts = null;
    await flow.confirm("reset everything", true);
    expect(parts.forget).toHaveBeenCalledWith(null);
    expect(flow.state()).toMatchObject({ load: "ready", counts: EMPTY });
  });

  it("isn't covered by counts asked for before it", async () => {
    const { flow, parts, server } = await asking();
    let answer = (_counts: RecallResult<ResetCountsResponse>) => {};
    parts.loadCounts.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const older = flow.load();
    server.counts = NO_DSA;
    await flow.confirm("reset", true);
    answer({ ok: true, data: FULL });
    await older;
    expect(flow.state().counts).toEqual(NO_DSA);
  });
});

describe("a reset that didn't work", () => {
  it.each(["rate_limited", "internal_error", "not_found"])(
    "keeps the pick and the phone's answers after the server answers %s",
    async (code) => {
      const { flow, parts } = await asking({ replies: [answered(code)] });
      await flow.confirm("reset", true);
      expect(flow.state()).toMatchObject({
        step: "closed",
        picked: "dsa",
        notice: { tone: "danger", text: RESET_FAILED },
      });
      expect(parts.forget).not.toHaveBeenCalled();
      expect(parts.sync).not.toHaveBeenCalled();
    },
  );

  it("ends the session at a 401", async () => {
    const { flow, parts } = await asking({ replies: [signedOut] });
    await flow.confirm("reset", true);
    expect(parts.onSignedOut).toHaveBeenCalledTimes(1);
    expect(parts.forget).not.toHaveBeenCalled();
    expect(flow.state()).toMatchObject({ step: "closed", notice: null });
  });
});

describe("a reset whose reply was lost", () => {
  it("is done when the counts say so", async () => {
    const { flow, parts, server } = await asking({ replies: [noReply] });
    server.counts = NO_DSA;
    await flow.confirm("reset", true);
    expect(parts.forget.mock.calls).toEqual([["dsa"]]);
    expect(flow.state()).toMatchObject({
      picked: null,
      notice: { tone: "success" },
    });
  });

  it("failed when the counts haven't moved", async () => {
    const { flow, parts } = await asking({ replies: [noReply] });
    await flow.confirm("reset", true);
    expect(parts.forget).not.toHaveBeenCalled();
    expect(flow.state()).toMatchObject({
      picked: "dsa",
      unsure: "no",
      notice: { text: RESET_FAILED },
    });
  });

  it("isn't guessed at while the counts can't load, and settles on another check", async () => {
    const { flow, parts, server } = await asking({ replies: [noReply] });
    server.counts = null;
    await flow.confirm("reset", true);
    const unsure = {
      step: "closed",
      picked: "dsa",
      unsure: "yes",
      notice: { tone: "danger", text: resetUnsure(DSA, CHECK_AGAIN) },
    };
    expect(flow.state()).toMatchObject(unsure);
    await flow.checkAgain();
    expect(flow.state()).toMatchObject(unsure);
    expect(parts.forget).not.toHaveBeenCalled();
    server.counts = NO_DSA;
    await flow.checkAgain();
    expect(parts.forget).toHaveBeenCalledTimes(1);
    expect(parts.reset).toHaveBeenCalledTimes(1);
    expect(flow.state()).toMatchObject({
      unsure: "no",
      notice: { tone: "success" },
    });
  });

  it("settles by itself when the connection comes back", async () => {
    const { flow, parts, server } = await asking({ replies: [noReply] });
    server.counts = null;
    await flow.confirm("reset", true);
    server.counts = NO_DSA;
    await flow.load();
    expect(parts.forget.mock.calls).toEqual([["dsa"]]);
    expect(flow.state().notice?.tone).toBe("success");
  });

  it("still settles after something else is picked, and leaves that pick", async () => {
    const { flow, parts, server } = await asking({ replies: [noReply] });
    server.counts = null;
    await flow.confirm("reset", true);
    flow.pick("design");
    flow.ask(true);
    server.counts = NO_DSA;
    await flow.load();
    expect(parts.forget.mock.calls).toEqual([["dsa"]]);
    expect(flow.state()).toMatchObject({
      step: "asking",
      picked: "design",
      asked: { target: { trackId: "design" } },
    });
  });

  it("is done once when it's asked again and that one works", async () => {
    const { flow, parts, server } = await asking({ replies: [noReply, done] });
    server.counts = null;
    await flow.confirm("reset", true);
    flow.pick("dsa");
    flow.ask(true);
    await flow.confirm("reset", true);
    server.counts = NO_DSA;
    await flow.load();
    expect(parts.forget.mock.calls).toEqual([["dsa"]]);
  });

  it("isn't called failed while a stalled request may still get through", async () => {
    vi.useFakeTimers();
    let answer = (_reply: Reply) => {};
    const { flow, parts, server } = await asking({
      replies: [new Promise<Reply>((resolve) => (answer = resolve))],
    });
    const sent = flow.confirm("reset", true);
    await vi.advanceTimersByTimeAsync(RESET_WAIT_MS);
    await sent;
    expect(flow.state()).toMatchObject({ step: "closed", unsure: "yes" });
    expect(parts.forget).not.toHaveBeenCalled();
    server.counts = NO_DSA;
    answer(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(parts.forget.mock.calls).toEqual([["dsa"]]);
    expect(flow.state()).toMatchObject({
      unsure: "no",
      notice: { tone: "success" },
    });
  });
});

describe("an old sign-in", () => {
  const old = answered(RESET_CODES.password);

  it("asks the reset again after the password, and never sends it by itself", async () => {
    const { flow, parts } = await asking({ replies: [old, done] });
    await flow.confirm("reset", true);
    expect(flow.state()).toMatchObject({ step: "confirming", notice: null });
    await flow.checkPassword("right");
    await Promise.resolve();
    expect(flow.state()).toMatchObject({
      step: "asking",
      picked: "dsa",
      asked: { target: DSA },
      wordError: null,
    });
    expect(parts.reset).toHaveBeenCalledTimes(1);
    expect(parts.forget).not.toHaveBeenCalled();
    await flow.confirm("", true);
    expect(parts.reset).toHaveBeenCalledTimes(1);
    await flow.confirm("reset", true);
    expect(parts.reset).toHaveBeenCalledTimes(2);
    expect(parts.forget).toHaveBeenCalledTimes(1);
  });

  it("keeps the password out of every state it reports", async () => {
    const { flow, parts, states } = await asking({ replies: [old] });
    await flow.confirm("reset", true);
    parts.confirmPassword.mockResolvedValueOnce({ ok: false, reason: "wrong" });
    await flow.checkPassword("a secret phrase");
    await flow.checkPassword("a secret phrase");
    expect(JSON.stringify(states)).not.toContain("a secret phrase");
  });

  it.each([
    [
      { ok: false, reason: "wrong" },
      "passwordError",
      "That isn't your password.",
    ],
    [
      { ok: false, reason: "limited", retryAfter: "840" },
      "formError",
      "Too many tries. Wait 14 minutes, then try again.",
    ],
    [
      { ok: false, reason: "failed" },
      "formError",
      "Something went wrong. Check your connection and try again.",
    ],
  ] as [PasswordResult, "passwordError" | "formError", string][])(
    "stays on the step after %o",
    async (result, field, text) => {
      const { flow, parts } = await asking({ replies: [old] });
      await flow.confirm("reset", true);
      parts.confirmPassword.mockResolvedValueOnce(result);
      await flow.checkPassword("typed");
      expect(flow.state().step).toBe("confirming");
      expect(flow.state()[field]).toBe(text);
    },
  );

  it("asks for a password before it checks one", async () => {
    const { flow, parts } = await asking({ replies: [old] });
    await flow.confirm("reset", true);
    await flow.checkPassword("");
    expect(flow.state().passwordError).toBe("Enter your password.");
    expect(parts.confirmPassword).not.toHaveBeenCalled();
  });

  it("opens nothing when it's closed while the check is out", async () => {
    const { flow, parts } = await asking({ replies: [old] });
    await flow.confirm("reset", true);
    let answer = (_result: PasswordResult) => {};
    parts.confirmPassword.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const check = flow.checkPassword("right");
    flow.close();
    answer({ ok: true });
    await check;
    expect(flow.state()).toMatchObject({ step: "closed", picked: "dsa" });
  });

  it("finds out whether there's a password before the step shows", async () => {
    const { flow, parts } = await asking({ account: null, replies: [old] });
    parts.loadAccount.mockResolvedValueOnce({
      owner: false,
      hasPassword: false,
    });
    await flow.confirm("reset", true);
    expect(flow.state()).toMatchObject({
      step: "confirming",
      account: { hasPassword: false },
    });
  });

  it("gives up on a check that stalls", async () => {
    vi.useFakeTimers();
    const { flow, parts } = await asking({ replies: [old] });
    await flow.confirm("reset", true);
    parts.confirmPassword.mockReturnValueOnce(new Promise(() => {}));
    const check = flow.checkPassword("right");
    await vi.advanceTimersByTimeAsync(CHECK_WAIT_MS);
    await check;
    expect(flow.state()).toMatchObject({ step: "confirming" });
    expect(flow.state().formError).not.toBeNull();
  });

  it("says how long ago the sign-in was", () => {
    const now = new Date(2026, 11, 29, 9);
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour);
    expect(signedInWhen(at(26, 22), now)).toBe("3 days ago");
    expect(signedInWhen(at(28, 8).toISOString(), now)).toBe("yesterday");
    for (const odd of [null, undefined, "not a date", at(29, 8), at(31, 8)]) {
      expect(signedInWhen(odd, now)).toBe("over a day ago");
    }
  });
});

describe("the phone's own copy", () => {
  const store = (text: string | null = null) => {
    const self = {
      text,
      async read() {
        return self.text;
      },
      async write(next: string) {
        self.text = next;
      },
      async setAside() {},
      async tidy() {},
      async remove() {
        self.text = null;
      },
    };
    return self satisfies WaitingStore;
  };
  const review = (id: string, trackId: string): ReviewToSave => ({
    id,
    rating: "good",
    answeredAt: new Date("2026-12-28T15:00:00Z"),
    durationMs: 1000,
    card: {
      trackId,
      chapterId: "c",
      cardId: id,
      version: 1,
      isNew: false,
      retry: false,
      dueAt: "2026-12-28T09:00:00Z",
      addedAt: "2026-12-01T09:00:00Z",
      next: {
        again: "2026-12-28T15:10:00Z",
        hard: "2026-12-29T15:00:00Z",
        good: "2026-12-30T15:00:00Z",
        easy: "2026-12-31T15:00:00Z",
      },
    },
  });

  it("drops the saved week and the held answers together", async () => {
    const waiting = createWaitingReviews(store());
    await waiting.hold("me", review("d1", "dsa"));
    await waiting.hold("me", review("s1", "design"));
    await waiting.holdRecall("me", {
      id: "r1",
      mistakeId: "m1",
      step: "recall-1",
      rating: "got-it",
      answeredAt: new Date("2026-12-28T15:00:00Z"),
    });
    const week = { forget: vi.fn(async () => new Set(["m1"])) };
    expect(await forgetProgress(week, waiting, "me", "dsa")).toBe(true);
    expect(week.forget).toHaveBeenCalledWith("me", "dsa");
    const { reviews, recalls } = await waiting.held("me");
    expect([reviews.map(({ id }) => id), recalls]).toEqual([["s1"], []]);
  });

  it("brings nothing back when the app closes between the two", async () => {
    const files = store();
    const before = createWaitingReviews(files);
    await before.hold("me", review("d1", "dsa"));
    await before.hold("me", review("s1", "design"));
    // The week was cleared, and the app closed before the held answers were
    void forgetProgress(
      { forget: () => new Promise(() => {}) },
      before,
      "me",
      "dsa",
    );

    const after = createWaitingReviews(files);
    const kept: string[] = [];
    const pass = await after.send("me", async ({ id, card }) => {
      // The server compares the card's own time, and the reset cleared that card
      if (card.trackId === "dsa") {
        return {
          ok: false,
          reason: "failed",
          code: "recall_not_started",
          refused: true,
        };
      }
      kept.push(id);
      return {
        ok: true,
        data: {
          id,
          dueAt: "2026-12-30T15:00:00Z",
          undoUntil: "2026-12-29T15:00:00Z",
        },
      };
    });
    expect(pass).toEqual({ state: "sent", dropped: 1 });
    expect(kept).toEqual(["s1"]);
    expect(await after.count("me")).toBe(0);
  });
});
