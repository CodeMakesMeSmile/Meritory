import { SUGGESTED_SETTINGS } from "@meritory/learning";
import { describe, expect, it } from "vitest";
import type { ServedChapter, ServedExercise } from "./content.ts";
import { suggestRehearsal } from "./rehearsal.ts";

const exercise = (
  id: string,
  kind: ServedExercise["kind"],
  rubricId: string,
): ServedExercise => ({
  id,
  title: id,
  kind,
  difficulty: "medium",
  sibling: id,
  version: 1,
  requires: [],
  rubric: {
    id: rubricId,
    version: 1,
    criteria: [],
    pass: { total: 0, lowest: 0 },
  },
});

const CHAPTERS: ServedChapter[] = [
  {
    trackId: "design",
    chapterId: "caching",
    cards: [],
    exercises: [
      exercise("cache-keys", "coding", "coding-practice"),
      exercise("feed-cache", "design", "design-review"),
      exercise("cache-classes", "design", "class-design"),
    ],
  },
  {
    trackId: "design",
    chapterId: "queues",
    cards: [],
    exercises: [exercise("order-queue", "design", "design-review")],
  },
  {
    trackId: "stories",
    chapterId: "conflict",
    cards: [],
    exercises: [
      exercise("pushed-back", "design", "story-review"),
      // A design exercise whose rubric has no clock yet
      exercise("open-notes", "design", "notes-review"),
    ],
  },
  { trackId: "design", chapterId: "reading", cards: [] },
];

/** Monday 2026-12-14 at 4 a.m. in Toronto */
const WEEK_START = new Date("2026-12-14T09:00:00Z");
// A Thursday, 12 days before the interview
const TODAY = "2026-12-17";
const INTERVIEW = "2026-12-29";

const session = (
  chapterId: string,
  exerciseId: string,
  mode: "practice" | "rehearsal",
  finishedAt: string,
  trackId = "design",
  passed: boolean | null = false,
) => ({
  trackId,
  chapterId,
  exerciseId,
  mode,
  finishedAt: new Date(finishedAt),
  passed,
});

const PRACTISED = [
  session("caching", "cache-keys", "practice", "2026-12-10T15:00:00Z"),
];

const suggest = (over: Partial<Parameters<typeof suggestRehearsal>[0]> = {}) =>
  suggestRehearsal({
    chapters: CHAPTERS,
    finished: PRACTISED,
    interviewDate: INTERVIEW,
    settings: SUGGESTED_SETTINGS,
    today: TODAY,
    weekStart: WEEK_START,
    ...over,
  });

describe("suggestRehearsal", () => {
  it("suggests a design exercise from a practised chapter, with its clock and the days left", () => {
    expect(suggest()).toEqual({
      trackId: "design",
      chapterId: "caching",
      exerciseId: "feed-cache",
      minutes: 45,
      daysLeft: 12,
    });
  });

  it("leaves out a decision record, which has no rehearsal", () => {
    const chapters = CHAPTERS.map((chapter) => ({
      ...chapter,
      exercises: chapter.exercises?.map((e) =>
        e.id === "feed-cache"
          ? { ...e, brief: { patterns: [], facts: [], known: [] } }
          : e,
      ),
    }));
    expect(suggest({ chapters })?.exerciseId).toBe("cache-classes");
  });

  it("never suggests an exercise the learner has passed", () => {
    const pass = (exerciseId: string) =>
      session(
        "caching",
        exerciseId,
        "practice",
        "2026-12-16T15:00:00Z",
        "design",
        true,
      );
    const finished = [pass("feed-cache")];
    expect(suggest({ finished })?.exerciseId).toBe("cache-classes");
    // The usual case after one pass: the other exercise is held for its check
    const check = {
      trackId: "design",
      chapterId: "caching",
      exerciseId: "cache-classes",
    };
    expect(suggest({ finished, owed: [check] })).toBeNull();
    expect(
      suggest({ finished: [...finished, pass("cache-classes")] }),
    ).toBeNull();
  });

  it("doesn't open a chapter from a rehearsal alone", () => {
    const finished = [
      session("caching", "feed-cache", "rehearsal", "2026-12-01T15:00:00Z"),
    ];
    expect(suggest({ finished })).toBeNull();
  });

  it("suggests nothing for an interview date that isn't one", () => {
    for (const interviewDate of ["infinity", "garbage", "2026-02-30"]) {
      expect(suggest({ interviewDate })).toBeNull();
    }
  });

  it("leaves out an exercise an open check is waiting on", () => {
    const check = {
      trackId: "design",
      chapterId: "caching",
      exerciseId: "feed-cache",
    };
    const pick = suggest({ owed: [check] });
    expect(pick?.exerciseId).not.toBe("feed-cache");
    // A check on another track's exercise of the same name changes nothing
    expect(
      suggest({ owed: [{ ...check, trackId: "other" }] })?.exerciseId,
    ).toBe("feed-cache");
  });

  it("suggests nothing without an interview date", () => {
    expect(suggest({ interviewDate: null })).toBeNull();
  });

  it("suggests only inside the interview weeks, through the interview day", () => {
    // 4 weeks before 2026-12-29 is 2026-12-01
    expect(suggest({ today: "2026-11-30" })).toBeNull();
    expect(suggest({ today: "2026-12-01" })?.daysLeft).toBe(28);
    expect(suggest({ today: "2026-12-28" })?.daysLeft).toBe(1);
    expect(suggest({ today: INTERVIEW })?.daysLeft).toBe(0);
    expect(suggest({ today: "2026-12-30" })).toBeNull();
  });

  it("follows the learner's interview weeks", () => {
    const settings = { ...SUGGESTED_SETTINGS, interviewWeeks: 1 };
    expect(suggest({ settings, today: "2026-12-21" })).toBeNull();
    expect(suggest({ settings, today: "2026-12-22" })?.daysLeft).toBe(7);
  });

  it("goes for the week once a rehearsal is finished, whichever exercise it was", () => {
    const rehearsed = (finishedAt: string) => [
      ...PRACTISED,
      session("queues", "order-queue", "rehearsal", finishedAt),
    ];
    expect(suggest({ finished: rehearsed("2026-12-14T09:00:00Z") })).toBeNull();
    expect(suggest({ finished: rehearsed("2026-12-17T20:00:00Z") })).toBeNull();
  });

  it("comes back the next week, with an exercise not rehearsed yet", () => {
    const finished = [
      ...PRACTISED,
      // A millisecond before Monday's day start
      session("caching", "feed-cache", "rehearsal", "2026-12-14T08:59:59.999Z"),
    ];
    expect(suggest({ finished })?.exerciseId).toBe("cache-classes");
  });

  it("keeps the suggestion when only untimed practice finished this week", () => {
    const finished = [
      ...PRACTISED,
      session("caching", "feed-cache", "practice", "2026-12-16T15:00:00Z"),
    ];
    expect(suggest({ finished })?.exerciseId).toBe("feed-cache");
  });

  it("suggests nothing for a learner with nothing practised", () => {
    expect(suggest({ finished: [] })).toBeNull();
  });

  it("suggests nothing when the practised chapter has no exercise with a clock", () => {
    const coding: ServedChapter[] = [
      {
        trackId: "dsa",
        chapterId: "hashing",
        cards: [],
        exercises: [exercise("pairs", "coding", "coding-practice")],
      },
    ];
    expect(
      suggest({
        chapters: coding,
        finished: [
          session(
            "hashing",
            "pairs",
            "practice",
            "2026-12-10T15:00:00Z",
            "dsa",
          ),
        ],
      }),
    ).toBeNull();
  });

  it("skips coding exercises and rubrics with no clock", () => {
    // A coding exercise never has a rehearsal, even on a timed rubric
    const chapters: ServedChapter[] = [
      {
        trackId: "design",
        chapterId: "caching",
        cards: [],
        exercises: [
          exercise("cache-keys", "coding", "design-review"),
          exercise("open-notes", "design", "notes-review"),
          exercise("cache-classes", "design", "class-design"),
        ],
      },
    ];
    expect(suggest({ chapters })?.exerciseId).toBe("cache-classes");
  });

  it("takes the clock from the learner's rehearsal minutes for the rubric", () => {
    const settings = {
      ...SUGGESTED_SETTINGS,
      rehearsalMinutes: { designReview: 30, classDesign: 60, storyAnswer: 3 },
    };
    expect(suggest({ settings })?.minutes).toBe(30);
    expect(
      suggest({
        settings,
        finished: [
          session(
            "conflict",
            "pushed-back",
            "practice",
            "2026-12-10T15:00:00Z",
            "stories",
          ),
        ],
      }),
    ).toEqual({
      trackId: "stories",
      chapterId: "conflict",
      exerciseId: "pushed-back",
      minutes: 3,
      daysLeft: 12,
    });
  });

  it("moves to the one rehearsed longest ago once every one is rehearsed", () => {
    const finished = [
      ...PRACTISED,
      session("caching", "feed-cache", "rehearsal", "2026-12-02T15:00:00Z"),
      session("caching", "cache-classes", "rehearsal", "2026-11-25T15:00:00Z"),
    ];
    expect(suggest({ finished })?.exerciseId).toBe("cache-classes");
  });
});
