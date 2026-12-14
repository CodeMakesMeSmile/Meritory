import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ActiveTime,
  attachTo,
  IDLE_MS,
  NO_TIME,
  nextPart,
  partDone,
  readTime,
  tick,
  writeTime,
} from "./active-time";

const store = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  },
});

const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);
const A = "6eb9b581-dd5d-4009-9975-04eccd55e61a";
const B = "0d3f2f8e-58c5-4a43-9a64-62a4b6b3f1d2";
const PART = "9a1c7b52-2b51-4a5e-8a43-1f4c2b0b9d11";

describe("tick", () => {
  it("counts while the page is in view and was used lately", () => {
    const time = tick(NO_TIME, T0, T0 + 1000, T0, true);
    expect(time.ms).toBe(1000);
  });

  it("stops when the page is hidden", () => {
    expect(tick(NO_TIME, T0, T0 + 1000, T0, false)).toBe(NO_TIME);
  });

  it("stops 15 minutes after the last typing or click", () => {
    expect(tick(NO_TIME, T0, T0 + IDLE_MS, T0, true).ms).toBe(5000);
    expect(tick(NO_TIME, T0, T0 + IDLE_MS + 1, T0, true)).toBe(NO_TIME);
  });

  it("adds at most 5 seconds a tick, so a sleeping laptop doesn't count", () => {
    expect(tick(NO_TIME, T0, T0 + 60 * 60_000, T0 + 60 * 60_000, true).ms).toBe(
      5000,
    );
  });
});

describe("stored time", () => {
  beforeEach(() => store.clear());

  it("keeps time per exercise and mode", () => {
    const time: ActiveTime = {
      ms: 90_500,
      firstPass: 60,
      session: A,
      sentMs: 30_000,
      pending: { id: PART, seconds: 60 },
    };
    writeTime("dsa", "share-the-bill", "practice", time);
    expect(readTime("dsa", "share-the-bill", "practice")).toEqual(time);
    expect(readTime("dsa", "share-the-bill", "rehearsal")).toEqual(NO_TIME);
  });

  it("drops a first pass later than the time counted, and anything else odd", () => {
    store.set(
      "meritory.active.dsa.share-the-bill.practice",
      JSON.stringify({ ms: 10_000, firstPass: 60 }),
    );
    expect(readTime("dsa", "share-the-bill", "practice")).toEqual({
      ...NO_TIME,
      ms: 10_000,
    });
    store.set(
      "meritory.active.dsa.share-the-bill.practice",
      JSON.stringify({ ms: -5, firstPass: "x" }),
    );
    expect(readTime("dsa", "share-the-bill", "practice")).toEqual(NO_TIME);
    // Sent time and a waiting part need a session, and never pass the count
    store.set(
      "meritory.active.dsa.share-the-bill.practice",
      JSON.stringify({
        ms: 10_000,
        session: "1; drop table",
        sentMs: 5000,
        pending: { id: PART, seconds: 5 },
      }),
    );
    expect(readTime("dsa", "share-the-bill", "practice")).toEqual({
      ...NO_TIME,
      ms: 10_000,
    });
    store.set(
      "meritory.active.dsa.share-the-bill.practice",
      JSON.stringify({
        ms: 10_000,
        session: A,
        sentMs: 99_000,
        pending: { id: "x", seconds: 0 },
      }),
    );
    expect(readTime("dsa", "share-the-bill", "practice")).toEqual({
      ...NO_TIME,
      ms: 10_000,
      session: A,
      sentMs: 10_000,
    });
  });
});

describe("sending time to the session", () => {
  const counted = (ms: number): ActiveTime => ({ ...NO_TIME, ms });
  const makeId = () => PART;

  it("brings time from before the session along", () => {
    expect(attachTo(counted(42_000), A)).toEqual({
      ...counted(42_000),
      session: A,
    });
  });

  it("starts again when the time belonged to another session", () => {
    const old = { ...counted(42_000), session: A, sentMs: 30_000 };
    expect(attachTo(old, B)).toEqual({ ...NO_TIME, session: B });
    expect(attachTo(old, A)).toBe(old);
  });

  it("sends the whole seconds not yet sent, and nothing without a session", () => {
    expect(nextPart(counted(42_500), makeId)).toEqual(counted(42_500));
    const time = { ...counted(42_500), session: A, sentMs: 30_000 };
    expect(nextPart(time, makeId).pending).toEqual({ id: PART, seconds: 12 });
    expect(nextPart({ ...time, sentMs: 41_600 }, makeId).pending).toBeNull();
  });

  it("resends a part that got no answer, with the same id", () => {
    const waiting = {
      ...counted(90_000),
      session: A,
      pending: { id: PART, seconds: 30 },
    };
    const again = nextPart(waiting, () => "another");
    expect(again.pending).toEqual({ id: PART, seconds: 30 });
  });

  it("counts a saved part as sent, and stops after a refusal", () => {
    const part = { id: PART, seconds: 30 };
    const waiting = { ...counted(45_000), session: A, pending: part };
    expect(partDone(waiting, part, "saved")).toEqual({
      ...counted(45_000),
      session: A,
      sentMs: 30_000,
    });
    expect(partDone(waiting, part, "refused")).toEqual({
      ...counted(45_000),
      session: A,
      sentMs: 45_000,
    });
    // An answer for a part that was reset away changes nothing
    expect(partDone(counted(45_000), part, "saved")).toEqual(counted(45_000));
  });
});
