import { describe, expect, it } from "vitest";
import {
  daysUntil,
  type FinishedSession,
  pickRehearsal,
  rehearsalDue,
  rehearsalLength,
} from "./rehearsal.ts";

describe("rehearsalLength", () => {
  it("times each rubric from its own setting", () => {
    const minutes = { designReview: 40, classDesign: 30, storyAnswer: 3 };
    expect(rehearsalLength("design-review", minutes)).toBe(40);
    expect(rehearsalLength("class-design", minutes)).toBe(30);
    expect(rehearsalLength("story-review", minutes)).toBe(3);
  });

  it("uses the suggested clocks until a learner changes them", () => {
    expect(rehearsalLength("design-review")).toBe(45);
    expect(rehearsalLength("story-review")).toBe(5);
  });

  it("has no clock for other rubrics", () => {
    expect(rehearsalLength("coding-practice")).toBeNull();
    expect(rehearsalLength("")).toBeNull();
  });
});

describe("daysUntil", () => {
  it("counts whole days, across months and years", () => {
    expect(daysUntil("2026-12-17", "2026-12-17")).toBe(0);
    expect(daysUntil("2026-12-18", "2026-12-17")).toBe(1);
    expect(daysUntil("2027-01-04", "2026-12-23")).toBe(12);
    expect(daysUntil("2026-12-16", "2026-12-17")).toBe(-1);
  });
});

describe("rehearsalDue", () => {
  // 4 weeks before Thursday 2026-12-31 is Thursday 2026-12-03
  const due = (today: string, over = {}) =>
    rehearsalDue({
      interviewDate: "2026-12-31",
      interviewWeeks: 4,
      today,
      finishedThisWeek: false,
      ...over,
    });

  it("starts on the first day of the interview weeks", () => {
    expect(due("2026-12-02")).toBe(false);
    expect(due("2026-12-03")).toBe(true);
  });

  it("runs through the interview day, then stops", () => {
    expect(due("2026-12-30")).toBe(true);
    expect(due("2026-12-31")).toBe(true);
    expect(due("2027-01-01")).toBe(false);
  });

  it("follows the interview weeks from Settings", () => {
    expect(due("2026-12-23", { interviewWeeks: 1 })).toBe(false);
    expect(due("2026-12-24", { interviewWeeks: 1 })).toBe(true);
    expect(due("2026-11-05", { interviewWeeks: 8 })).toBe(true);
    expect(due("2026-11-04", { interviewWeeks: 8 })).toBe(false);
  });

  it("is never due for a date that isn't one, and doesn't throw", () => {
    for (const interviewDate of ["infinity", "garbage", "2026-02-30", ""]) {
      expect(due("2026-12-17", { interviewDate })).toBe(false);
    }
  });

  it("is never due without an interview date", () => {
    expect(due("2026-12-17", { interviewDate: null })).toBe(false);
  });

  it("is done for the week once a rehearsal is finished", () => {
    expect(due("2026-12-17", { finishedThisWeek: true })).toBe(false);
    expect(due("2026-12-31", { finishedThisWeek: true })).toBe(false);
  });
});

describe("pickRehearsal", () => {
  const exercise = (chapterId: string, exerciseId: string) => ({
    trackId: "design",
    chapterId,
    exerciseId,
  });
  const EXERCISES = [
    exercise("caching", "feed-cache"),
    exercise("caching", "image-cache"),
    exercise("queues", "order-queue"),
    exercise("sharding", "chat-shards"),
  ];
  const session = (
    chapterId: string,
    exerciseId: string,
    mode: FinishedSession["mode"],
    day: string,
    passed: boolean | null = false,
  ): FinishedSession => ({
    ...exercise(chapterId, exerciseId),
    mode,
    finishedAt: new Date(`${day}T15:00:00Z`),
    passed,
  });
  const id = (finished: FinishedSession[], exercises = EXERCISES) =>
    pickRehearsal(exercises, finished)?.exerciseId ?? null;

  it("picks nothing for a learner with nothing practised", () => {
    expect(pickRehearsal(EXERCISES, [])).toBeNull();
  });

  it("picks nothing when no exercise has a rehearsal", () => {
    expect(
      id([session("caching", "feed-cache", "practice", "2026-12-01")], []),
    ).toBeNull();
  });

  it("doesn't count a chapter as practised from a rehearsal alone", () => {
    expect(
      id([session("caching", "feed-cache", "rehearsal", "2026-12-01")]),
    ).toBeNull();
    // Practice in another chapter doesn't open this one
    expect(
      id([
        session("caching", "feed-cache", "rehearsal", "2026-12-01"),
        session("queues", "order-queue", "practice", "2026-12-02"),
      ]),
    ).toBe("order-queue");
  });

  it("never picks one already passed, in practice or in a rehearsal", () => {
    const passed = session(
      "caching",
      "feed-cache",
      "practice",
      "2026-12-01",
      true,
    );
    expect(id([passed])).toBe("image-cache");
    // A session whose rubric changed has no result, so it isn't a pass
    expect(
      id([session("caching", "feed-cache", "practice", "2026-12-01", null)]),
    ).toBe("feed-cache");
    // Nothing is new once every one is passed, whichever way it was
    expect(
      id([
        passed,
        session("caching", "image-cache", "rehearsal", "2026-12-02", true),
      ]),
    ).toBeNull();
    // A missed rehearsal can come back, and a later miss doesn't undo a pass
    expect(
      id([
        passed,
        session("caching", "feed-cache", "practice", "2026-12-04"),
        session("caching", "image-cache", "rehearsal", "2026-12-03"),
      ]),
    ).toBe("image-cache");
  });

  it("picks only from chapters with a finished session", () => {
    expect(
      id([session("queues", "order-queue", "practice", "2026-12-01")]),
    ).toBe("order-queue");
    // A chapter counts whichever of its exercises was finished
    expect(
      id([session("caching", "image-cache", "practice", "2026-12-01")]),
    ).toBe("feed-cache");
  });

  it("takes the first never rehearsed, in content order", () => {
    const practised = [
      session("queues", "order-queue", "practice", "2026-12-02"),
      session("caching", "feed-cache", "practice", "2026-12-01"),
    ];
    expect(id(practised)).toBe("feed-cache");
    expect(
      id([
        ...practised,
        session("caching", "feed-cache", "rehearsal", "2026-12-03"),
      ]),
    ).toBe("image-cache");
    expect(
      id([
        ...practised,
        session("caching", "feed-cache", "rehearsal", "2026-12-03"),
        session("caching", "image-cache", "rehearsal", "2026-12-10"),
      ]),
    ).toBe("order-queue");
  });

  it("doesn't count untimed practice as a rehearsal", () => {
    expect(
      id([
        session("caching", "feed-cache", "practice", "2026-12-01"),
        session("caching", "feed-cache", "practice", "2026-12-08"),
      ]),
    ).toBe("feed-cache");
  });

  it("takes the one rehearsed longest ago once all are rehearsed", () => {
    const all = [
      session("caching", "feed-cache", "practice", "2026-11-20"),
      session("queues", "order-queue", "practice", "2026-11-20"),
      session("caching", "feed-cache", "rehearsal", "2026-12-03"),
      session("caching", "image-cache", "rehearsal", "2026-12-01"),
      session("queues", "order-queue", "rehearsal", "2026-12-02"),
    ];
    expect(id(all)).toBe("image-cache");
    // Its latest rehearsal is the one that counts
    expect(
      id([
        ...all,
        session("caching", "image-cache", "rehearsal", "2026-12-09"),
      ]),
    ).toBe("order-queue");
  });

  it("breaks a tie by content order, whatever order sessions come in", () => {
    const tied = [
      session("queues", "order-queue", "practice", "2026-11-20"),
      session("caching", "image-cache", "practice", "2026-11-20"),
      session("queues", "order-queue", "rehearsal", "2026-12-03"),
      session("caching", "image-cache", "rehearsal", "2026-12-03"),
      session("caching", "feed-cache", "rehearsal", "2026-12-03"),
    ];
    expect(id(tied)).toBe("feed-cache");
    expect(id(tied.toReversed())).toBe("feed-cache");
  });

  it("gives back the exercise as it was passed in", () => {
    const timed = EXERCISES.map((e) => ({ ...e, minutes: 45 }));
    expect(
      pickRehearsal(timed, [
        session("sharding", "chat-shards", "practice", "2026-12-01"),
      ]),
    ).toEqual({ ...exercise("sharding", "chat-shards"), minutes: 45 });
  });
});
