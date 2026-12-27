import { describe, expect, it } from "vitest";
import {
  firstTryPasses,
  MAX_REHEARSAL_RESULTS,
  type PracticeResult,
  type ProgressAnswer,
  practiceResults,
  progressStart,
  type RehearsalSession,
  recallResults,
  rehearsalPasses,
  rehearsalResults,
} from "./progress.ts";

const at = (iso: string) => new Date(iso);
const TORONTO = "America/Toronto";
// Saturday 2026-12-19 at 3 p.m. in Toronto
const NOW = at("2026-12-19T20:00:00Z");
// Monday 2026-12-14 at 4 a.m. in Toronto
const WEEK = at("2026-12-14T09:00:00Z");

describe("progressStart", () => {
  it("covers 30 recall days, today included", () => {
    expect(progressStart(NOW, TORONTO)).toEqual(at("2026-11-20T09:00:00Z"));
    // 3 a.m. is still the day before
    expect(progressStart(at("2026-12-19T08:00:00Z"), TORONTO)).toEqual(
      at("2026-11-19T09:00:00Z"),
    );
    expect(progressStart(NOW, TORONTO, 0)).toEqual(at("2026-11-20T05:00:00Z"));
  });

  it("starts at the same local hour across a clock change", () => {
    // Clocks went back on 2026-11-01, so the window opens in UTC-4
    expect(progressStart(at("2026-11-10T20:00:00Z"), TORONTO)).toEqual(
      at("2026-10-12T08:00:00Z"),
    );
  });
});

describe("recallResults", () => {
  const answer = (
    time: string,
    over: Partial<ProgressAnswer> = {},
  ): ProgressAnswer => ({
    card: "a",
    at: at(time),
    recalled: true,
    review: true,
    ...over,
  });
  const results = (...answers: ProgressAnswer[]) =>
    recallResults(answers, WEEK, TORONTO);

  it("has nothing to count without answers", () => {
    expect(results()).toEqual({ answered: 0, recalled: 0, missedThisWeek: 0 });
  });

  it("counts only the first answer to a card each day", () => {
    expect(
      results(
        answer("2026-12-15T15:00:00Z", { recalled: false }),
        answer("2026-12-15T15:00:00Z", { card: "b" }),
        // Getting it right later that day doesn't change the result
        answer("2026-12-15T15:20:00Z"),
        // 3 a.m. the next morning is still the same recall day
        answer("2026-12-16T08:00:00Z"),
        answer("2026-12-16T15:00:00Z"),
      ),
    ).toEqual({ answered: 3, recalled: 2, missedThisWeek: 1 });
  });

  it("leaves out new cards and learning steps, and the rest of their day", () => {
    expect(
      results(
        answer("2026-12-15T15:00:00Z", { review: false }),
        // The same card reaches review that day, which isn't a first answer
        answer("2026-12-15T15:10:00Z"),
        answer("2026-12-15T15:30:00Z", { recalled: false }),
        answer("2026-12-17T15:00:00Z"),
      ),
    ).toEqual({ answered: 1, recalled: 1, missedThisWeek: 0 });
  });

  it("starts the week on Monday at the day's start", () => {
    expect(
      results(
        answer("2026-12-14T08:59:59Z", { recalled: false }),
        answer("2026-12-14T09:00:00Z", { card: "b", recalled: false }),
      ),
    ).toEqual({ answered: 2, recalled: 0, missedThisWeek: 1 });
  });
});

const session = (over: Partial<PracticeResult> = {}): PracticeResult => ({
  trackId: "dsa",
  exerciseId: "share-the-bill",
  kind: "coding",
  mode: "practice",
  rubricId: "coding-practice",
  finishedAt: at("2026-12-15T15:00:00Z"),
  passed: true,
  lookedUp: false,
  testsPassed: true,
  transferCheck: false,
  ...over,
});

describe("practiceResults", () => {
  const SINCE = at("2026-11-20T09:00:00Z");
  const JUST_BEFORE = new Date(SINCE.getTime() - 1);
  const results = (...sessions: PracticeResult[]) =>
    Object.fromEntries(practiceResults(sessions, SINCE));

  it("counts different exercises, passed if any session passed", () => {
    expect(
      results(
        session(),
        session({ passed: false }),
        session({ exerciseId: "council-seats", passed: false }),
        // The rubric changed partway, so it has no result
        session({ exerciseId: "ranges", passed: null }),
      ),
    ).toEqual({
      dsa: {
        exercises: { finished: 3, passed: 1 },
        transferChecks: { finished: 0, passed: 0 },
        scoredBy: "tests",
      },
    });
  });

  it("leaves out sessions from just before the 30 days", () => {
    expect(
      results(
        session({ finishedAt: SINCE }),
        session({ exerciseId: "council-seats", finishedAt: JUST_BEFORE }),
        session({ trackId: "system-design", finishedAt: JUST_BEFORE }),
      ),
    ).toEqual({
      dsa: {
        exercises: { finished: 1, passed: 1 },
        transferChecks: { finished: 0, passed: 0 },
        scoredBy: "tests",
      },
    });
  });

  it("counts every transfer check, and leaves rehearsals out", () => {
    expect(
      results(
        session({ transferCheck: true }),
        session({ transferCheck: true, passed: false }),
        session({
          trackId: "system-design",
          kind: "design",
          mode: "rehearsal",
          transferCheck: true,
        }),
      ),
    ).toEqual({
      dsa: {
        exercises: { finished: 1, passed: 1 },
        transferChecks: { finished: 2, passed: 1 },
        scoredBy: "tests",
      },
    });
  });

  it("says who scored each track", () => {
    const design = { kind: "design", testsPassed: false } as const;
    const scored = results(
      session(),
      session({ ...design, trackId: "system-design" }),
      session({ trackId: "mixed" }),
      session({ ...design, trackId: "mixed", exerciseId: "parking-lot" }),
    );
    expect(scored.dsa?.scoredBy).toBe("tests");
    expect(scored["system-design"]?.scoredBy).toBe("self");
    expect(scored.mixed?.scoredBy).toBe("both");
  });
});

describe("firstTryPasses", () => {
  const passes = (...sessions: PracticeResult[]) =>
    firstTryPasses(sessions, (_track, exercise) => exercise !== "too-easy");

  it("counts an exercise passed in its first session, however old", () => {
    expect(
      passes(
        session({ finishedAt: at("2025-01-05T15:00:00Z") }),
        session({ exerciseId: "council-seats", transferCheck: true }),
        session({ exerciseId: "too-easy" }),
      ),
    ).toBe(2);
  });

  it.each([
    ["a test failed", { testsPassed: false }],
    ["the Debrief didn't pass", { passed: false }],
    ["the rubric changed partway", { passed: null }],
    ["something was looked up", { lookedUp: true }],
    ["nobody said whether anything was looked up", { lookedUp: null }],
    ["it's a design exercise", { kind: "design" as const }],
  ])("doesn't count when %s", (_why, over) => {
    expect(passes(session(over))).toBe(0);
  });

  it("looks only at the first session, in any order", () => {
    const first = session({ finishedAt: at("2026-12-01T15:00:00Z") });
    const second = session({ finishedAt: at("2026-12-08T15:00:00Z") });
    expect(passes({ ...second, passed: false }, first)).toBe(1);
    expect(passes(second, { ...first, passed: false })).toBe(0);
    expect(passes({ ...first, passed: false }, second)).toBe(0);
  });

  it("doesn't count a practice pass that follows a rehearsal on the exercise", () => {
    const rehearsed = session({
      mode: "rehearsal",
      finishedAt: at("2026-12-01T15:00:00Z"),
    });
    const practised = session({ finishedAt: at("2026-12-08T15:00:00Z") });
    // The missed rehearsal showed which hidden cases failed
    const missed = { ...rehearsed, passed: false, testsPassed: false };
    expect(passes(missed, practised)).toBe(0);
    expect(passes(practised, missed)).toBe(0);
    // A passed rehearsal isn't a first try in practice either
    expect(passes(rehearsed, practised)).toBe(0);
    expect(passes(rehearsed)).toBe(0);
  });

  it("still counts a practice pass that came before the rehearsal, or on another exercise", () => {
    const practised = session({ finishedAt: at("2026-12-01T15:00:00Z") });
    const later = session({
      mode: "rehearsal",
      passed: false,
      testsPassed: false,
      finishedAt: at("2026-12-08T15:00:00Z"),
    });
    expect(passes(later, practised)).toBe(1);
    const elsewhere = {
      ...later,
      exerciseId: "council-seats",
      finishedAt: at("2026-11-20T15:00:00Z"),
    };
    expect(passes(elsewhere, practised)).toBe(1);
    // The same exercise id in another track is another exercise
    expect(
      passes(
        { ...elsewhere, trackId: "other", exerciseId: "share-the-bill" },
        practised,
      ),
    ).toBe(1);
  });
});

describe("rehearsalPasses", () => {
  const rehearsal = (
    exerciseId: string,
    over: Partial<PracticeResult> = {},
  ): PracticeResult =>
    session({
      exerciseId,
      kind: "design",
      mode: "rehearsal",
      rubricId: "design-review",
      testsPassed: false,
      ...over,
    });

  it("counts different exercises from design rounds only", () => {
    expect(
      rehearsalPasses([
        rehearsal("webhook-service"),
        rehearsal("webhook-service"),
        rehearsal("parking-lot", { rubricId: "class-design" }),
        rehearsal("a-hard-bug", { rubricId: "story-review" }),
        rehearsal("news-feed", { passed: false }),
        rehearsal("url-shortener", { mode: "practice" }),
      ]),
    ).toBe(2);
  });
});

describe("rehearsalResults", () => {
  const SINCE = at("2026-11-20T09:00:00Z");
  const rehearsal = (
    over: Partial<RehearsalSession> = {},
  ): RehearsalSession => ({
    trackId: "system-design",
    chapterId: "webhooks",
    exerciseId: "webhook-service",
    kind: "design",
    mode: "rehearsal",
    testsPassed: false,
    finishedAt: at("2026-12-15T15:50:00Z"),
    passed: true,
    total: 7,
    max: 8,
    endsAt: at("2026-12-15T15:45:00Z"),
    lockedAt: at("2026-12-15T15:39:00Z"),
    ...over,
  });
  const results = (...sessions: RehearsalSession[]) =>
    rehearsalResults(sessions, SINCE);

  it("has none without rehearsals", () => {
    expect(results()).toEqual([]);
    expect(results(rehearsal({ mode: "practice" }))).toEqual([]);
  });

  it("gives each rehearsal its result and how the clock stood", () => {
    expect(results(rehearsal())).toEqual([
      {
        trackId: "system-design",
        chapterId: "webhooks",
        exerciseId: "webhook-service",
        finishedAt: at("2026-12-15T15:50:00Z"),
        passed: true,
        total: 7,
        max: 8,
        ranOut: false,
        secondsLeft: 360,
      },
    ]);
  });

  it("lists the newest first, whatever order they come in", () => {
    const days = ["2026-12-01", "2026-12-17", "2026-12-09"];
    const listed = results(
      ...days.map((day) => rehearsal({ finishedAt: at(`${day}T15:00:00Z`) })),
    );
    expect(listed.map((r) => r.finishedAt.toISOString().slice(0, 10))).toEqual([
      "2026-12-17",
      "2026-12-09",
      "2026-12-01",
    ]);
  });

  it("calls a coding rehearsal a pass only when its tests passed too", () => {
    const coding = (testsPassed: boolean, passed: boolean | null = true) =>
      results(rehearsal({ kind: "coding", testsPassed, passed }))[0]?.passed;
    expect(coding(true)).toBe(true);
    // The Debrief scored a pass, but the tests didn't
    expect(coding(false)).toBe(false);
    expect(coding(true, false)).toBe(false);
    // A rubric that changed still has no result
    expect(coding(false, null)).toBeNull();
    // A design rehearsal has no tests to pass
    expect(results(rehearsal())[0]?.passed).toBe(true);
  });

  it("lists the newest 50 at most", () => {
    const many = Array.from({ length: MAX_REHEARSAL_RESULTS + 5 }, (_, i) =>
      rehearsal({ finishedAt: new Date(SINCE.getTime() + i * 60_000) }),
    );
    const listed = results(...many);
    expect(listed).toHaveLength(50);
    expect(listed[0]?.finishedAt).toEqual(many.at(-1)?.finishedAt);
  });

  it("keeps the same exercise once for each time it was rehearsed", () => {
    expect(
      results(
        rehearsal(),
        rehearsal({ finishedAt: at("2026-12-16T15:50:00Z"), passed: false }),
      ).map((r) => r.passed),
    ).toEqual([false, true]);
  });

  it("starts at the first moment of the 30 days", () => {
    expect(
      results(
        rehearsal({ finishedAt: at("2026-11-20T08:59:59Z") }),
        rehearsal({ finishedAt: SINCE }),
      ).map((r) => r.finishedAt),
    ).toEqual([SINCE]);
  });

  it.each([
    // The lock is stored at the deadline when time ran out
    ["at the deadline", "2026-12-15T15:45:00.000Z", true, 0],
    ["after the deadline", "2026-12-15T15:45:20.000Z", true, 0],
    ["a moment before it", "2026-12-15T15:44:59.999Z", false, 1],
    ["a second before it", "2026-12-15T15:44:59.000Z", false, 1],
    ["with 12:40 to spare", "2026-12-15T15:32:20.000Z", false, 760],
  ])("reads a lock %s", (_when, lockedAt, ranOut, secondsLeft) => {
    expect(results(rehearsal({ lockedAt: at(lockedAt) }))[0]).toMatchObject({
      ranOut,
      secondsLeft,
    });
  });

  it("keeps a rehearsal whose rubric changed, without a pass mark", () => {
    expect(results(rehearsal({ passed: null }))[0]?.passed).toBeNull();
  });

  it("leaves out a session with no clock or score", () => {
    expect(
      results(
        rehearsal({ endsAt: null }),
        rehearsal({ lockedAt: null }),
        rehearsal({ total: null }),
        rehearsal({ max: null }),
      ),
    ).toEqual([]);
  });
});
