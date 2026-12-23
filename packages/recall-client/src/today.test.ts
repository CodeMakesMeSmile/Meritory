import type { RecallDueResponse, TodayItem } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import type { Chapter, Track } from "./content.ts";
import {
  isDue,
  moreToday,
  nothingLeftLine,
  todayMeta,
  todayReason,
  todayTitle,
} from "./today.ts";

// A Thursday
const TODAY = "2026-12-17";

const check: TodayItem = {
  kind: "check",
  id: "c1",
  trackId: "sample",
  chapterId: "splitting-amounts",
  exerciseId: "enough-tiles",
  title: "Enough tiles",
  exerciseKind: "coding",
  forTitle: "Same letters",
  dueOn: TODAY,
};

const mistakes = (
  titles: string[],
  missedOn: string,
  severalDays = false,
): TodayItem => ({
  kind: "mistakes",
  titles,
  missedOn,
  severalDays,
  dueOn: TODAY,
});

const recall = (due: number, offered: number): TodayItem => ({
  kind: "recall",
  trackId: "sample",
  chapterId: "splitting-amounts",
  due,
  offered,
});

describe("todayReason", () => {
  it("says what a transfer check is for", () => {
    expect(todayReason(check, TODAY)).toBe(
      "Checks that Same letters carries over to a new problem",
    );
  });

  it("names a weekday for mistakes missed this week", () => {
    expect(
      todayReason(
        mistakes(["Round the change", "Count the coins"], "2026-12-15"),
        TODAY,
      ),
    ).toBe("Missed on Tuesday: Round the change and Count the coins");
  });

  it("says yesterday, and a date once it's a week or more", () => {
    expect(todayReason(mistakes(["Share the bill"], "2026-12-16"), TODAY)).toBe(
      "Missed yesterday: Share the bill",
    );
    expect(todayReason(mistakes(["Share the bill"], "2026-12-10"), TODAY)).toBe(
      "Missed on December 10: Share the bill",
    );
  });

  it("names 3 mistakes and counts the rest", () => {
    expect(
      todayReason(
        mistakes(["Ant", "Bee", "Cat", "Dog", "Eel"], "2026-12-15"),
        TODAY,
      ),
    ).toBe("Missed on Tuesday: Ant, Bee, Cat, and 2 more");
  });

  it("says since when they were missed on more than one day", () => {
    expect(todayReason(mistakes(["A", "B"], "2026-12-14", true), TODAY)).toBe(
      "Missed since Monday: A and B",
    );
  });

  it("counts due and new cards", () => {
    expect(todayReason(recall(4, 0), TODAY)).toBe("4 cards due today");
    expect(todayReason(recall(3, 7), TODAY)).toBe(
      "3 cards due today and 7 new",
    );
    expect(todayReason(recall(1, 0), TODAY)).toBe("1 card due today");
    expect(todayReason(recall(0, 7), TODAY)).toBe("7 new cards");
  });
});

describe("mixed practice", () => {
  it("counts the patterns it mixes", () => {
    const item: TodayItem = { kind: "mixed", patterns: 2 };
    expect(todayReason(item, TODAY)).toBe(
      "Mixes 2 patterns you've practised on their own",
    );
    expect(todayMeta(item)).toBeNull();
  });
});

describe("a timed rehearsal", () => {
  const rehearsal = (daysLeft: number, minutes = 45): TodayItem => ({
    kind: "rehearsal",
    trackId: "sample",
    chapterId: "splitting-amounts",
    exerciseId: "group-trip-costs",
    minutes,
    daysLeft,
  });

  it("says how far off the interview is", () => {
    expect(todayReason(rehearsal(12), TODAY)).toBe(
      "Your interview is in 12 days.",
    );
    expect(todayReason(rehearsal(2), TODAY)).toBe(
      "Your interview is in 2 days.",
    );
  });

  it("says tomorrow and today in words", () => {
    expect(todayReason(rehearsal(1), TODAY)).toBe(
      "Your interview is tomorrow.",
    );
    expect(todayReason(rehearsal(0), TODAY)).toBe("Your interview is today.");
  });

  it("shows the minutes on the clock, and no DUE tag", () => {
    expect(todayMeta(rehearsal(12))).toBe("45 minutes");
    expect(todayMeta(rehearsal(12, 1))).toBe("1 minute");
    expect(isDue(rehearsal(12))).toBe(false);
  });
});

describe("priority work", () => {
  it("says the skill isn't shown yet, with its exercise's kind", () => {
    const item: TodayItem = {
      kind: "priority",
      trackId: "sample",
      chapterId: "splitting-amounts",
      skillId: "shares",
      exerciseId: "share-the-bill",
      exerciseKind: "coding",
    };
    expect(todayReason(item, TODAY)).toBe(
      "A skill you've studied but not shown yet",
    );
    expect(todayMeta(item)).toBe("Coding");
  });
});

describe("todayMeta", () => {
  it("gives a check's kind and the mistake count", () => {
    expect(todayMeta(check)).toBe("Coding");
    expect(todayMeta({ ...check, exerciseKind: "design" })).toBe("Design");
    expect(todayMeta(mistakes(["A", "B"], "2026-12-15"))).toBe("2 mistakes");
    expect(todayMeta(recall(4, 0))).toBe("4 cards");
    expect(todayMeta(recall(1, 2))).toBe("3 cards");
  });
});

describe("moreToday", () => {
  it("counts the items under the top 3", () => {
    expect(moreToday(3)).toBe("3 more today");
  });
});

describe("isDue", () => {
  it("tags due work, not mixed practice or priority work", () => {
    expect(isDue(check)).toBe(true);
    expect(isDue(recall(1, 0))).toBe(true);
    expect(isDue(mistakes(["A"], "2026-12-15"))).toBe(true);
    expect(isDue({ kind: "mixed", patterns: 2 })).toBe(false);
  });
});

describe("nothingLeftLine", () => {
  const due = {
    chapters: [
      {
        trackId: "sample",
        chapterId: "splitting-amounts",
        due: 0,
        new: 5,
        offered: 0,
        learned: 3,
        total: 8,
      },
    ],
    dueTomorrow: 4,
    newCardsPerDay: 10,
  } as unknown as RecallDueResponse;

  it("says today's work is done and what comes back tomorrow", () => {
    expect(nothingLeftLine(due)).toBe(
      "You've done today's work. 4 cards come back tomorrow, plus up to 10 new.",
    );
    expect(nothingLeftLine({ ...due, dueTomorrow: 1, newCardsPerDay: 0 })).toBe(
      "You've done today's work. 1 card comes back tomorrow.",
    );
    expect(nothingLeftLine({ ...due, dueTomorrow: 0 })).toBe(
      "You've done today's work. Up to 10 new cards arrive tomorrow.",
    );
  });
});

describe("todayTitle", () => {
  const track = { id: "sample", title: "Sample track" } as Track;
  const chapter = {
    id: "splitting-amounts",
    title: "Splitting amounts",
    skills: [{ id: "shares", name: "Split a total into fair shares" }],
  } as unknown as Chapter;
  const chapters = [{ track, chapter }];

  it("names each item, with its track when it has one", () => {
    expect(todayTitle(check, chapters)).toEqual({
      title: "Enough tiles",
      track,
    });
    expect(todayTitle(recall(4, 0), chapters)).toEqual({
      title: "Splitting amounts",
      track,
    });
    expect(
      todayTitle(
        {
          kind: "priority",
          trackId: "sample",
          chapterId: "splitting-amounts",
          skillId: "shares",
          exerciseId: "share-the-bill",
          exerciseKind: "coding",
        },
        chapters,
      ),
    ).toEqual({ title: "Split a total into fair shares", track });
    expect(todayTitle(mistakes(["A"], "2026-12-15"), chapters)).toEqual({
      title: "Mistakes to recall",
    });
    expect(todayTitle({ kind: "mixed", patterns: 2 }, chapters)).toEqual({
      title: "Mixed practice",
    });
    expect(
      todayTitle(
        {
          kind: "rehearsal",
          trackId: "sample",
          chapterId: "splitting-amounts",
          exerciseId: "group-trip-costs",
          minutes: 45,
          daysLeft: 12,
        },
        chapters,
      ),
    ).toEqual({ title: "Timed rehearsal", track });
  });
});

describe("company cards on Today", () => {
  const item = {
    kind: "company",
    jobId: "j1",
    company: "Larkspur Payments",
    due: 2,
    offered: 1,
  } as const;

  it("names the company and counts its cards like a chapter's", () => {
    expect(todayTitle(item, [])).toEqual({ title: "Larkspur Payments" });
    expect(todayReason(item, "2026-12-23")).toBe(
      "2 company cards due today and 1 new",
    );
    expect(todayReason({ ...item, due: 0 }, "2026-12-23")).toBe(
      "1 new company card",
    );
    expect(todayMeta(item)).toBe("3 cards");
    expect(isDue(item)).toBe(true);
  });
});
