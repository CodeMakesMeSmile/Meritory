import {
  type ContentResponse,
  MISTAKE_ERRORS,
  type Mistake,
  PRACTICE_CAUSES,
} from "@meritory/contracts";
import { MISTAKE_DAYS } from "@meritory/learning";
import { describe, expect, it } from "vitest";
import type { Chapter } from "./content";
import {
  afterRating,
  DAYS_AFTER,
  doneHeading,
  matchingLesson,
  mistakeNames,
  mistakeRows,
  nextLine,
  openLine,
  type RecallItem,
  ratingWait,
  recallItems,
  recallsDue,
  refusedText,
  startSitting,
  whatHappensNext,
  withoutCurrent,
} from "./mistakes";
import type { Exercise } from "./practice";

const THIS_YEAR = "2026";

const card = (id: string, skill: string, asks: string) => ({
  id,
  skill,
  asks,
  lesson: { title: `Lesson ${id}`, explanation: `Why ${id}`, fix: "Not sent" },
});

const chapter = {
  id: "arrays",
  title: "Arrays and hashing",
  cards: [
    card("steps", "lookup", "what"),
    card("order", "lookup", "why"),
    card("count", "counting", "why"),
  ],
  exercises: [
    {
      id: "share-the-bill",
      title: "Share the bill",
      statement: "Split one bill.",
      skills: ["lookup", "counting"],
    },
    {
      id: "council-seats",
      title: "Seats on the student council",
      statement: "Count the seats.",
      skills: ["counting"],
    },
  ],
} as unknown as Chapter;

const content = {
  hash: "h",
  tracks: [
    {
      id: "dsa",
      title: "Data structures and algorithms",
      chapters: [chapter],
      rubrics: [],
    },
  ],
} as unknown as ContentResponse;

const ref = (exerciseId: string, title: string) => ({
  trackId: "dsa",
  chapterId: "arrays",
  exerciseId,
  title,
});
const SHARE_BILL = ref("share-the-bill", "Share the bill");
const SEATS = ref("council-seats", "Seats on the student council");

function mistake(change: Partial<Mistake> = {}): Mistake {
  return {
    id: "m1",
    ...SHARE_BILL,
    cardId: null,
    missedOn: "2026-12-01",
    cause: "code-bug",
    line: "Hand out the spare cents last.",
    lineFor: SHARE_BILL,
    recall1On: null,
    recall2On: null,
    step: "recall-1",
    dueOn: "2026-12-02",
    due: true,
    check: null,
    ...change,
  };
}

const steps = (change: Partial<Mistake>) =>
  mistakeRows([mistake(change)], content.tracks, THIS_YEAR)[0]?.steps ?? [];

describe("the days between steps", () => {
  it("are the ones the API schedules with", () => {
    expect(DAYS_AFTER["recall-2"]).toBe(MISTAKE_DAYS["recall-2"]);
    expect(DAYS_AFTER.check).toBe(MISTAKE_DAYS.check);
  });
});

describe("mistakeNames", () => {
  it("names up to 3, then says how many more", () => {
    const named = (count: number) =>
      mistakeNames(
        ["A", "B", "C", "D", "E"]
          .slice(0, count)
          .map((title) => mistake({ title })),
      );
    expect(named(1)).toBe("A");
    expect(named(2)).toBe("A and B");
    expect(named(3)).toBe("A, B, and C");
    expect(named(5)).toBe("A, B, C, and 2 more");
  });
});

describe("whatHappensNext", () => {
  const dates = { recallOn: "2026-12-10", check: true, checkAgainOn: null };
  const nextCheck = { ...SEATS, dueOn: "2026-12-12" };
  const first = { checkFor: null, nextCheck, ifMissed: dates };
  /** A transfer check for a mistake */
  const checking = {
    checkFor: { ...SHARE_BILL, cardId: null },
    nextCheck: null,
    ifMissed: { ...dates, checkAgainOn: "2026-12-12" },
  };

  it("dates Recall 1 on a miss that becomes a mistake, a missed check too", () => {
    const text =
      "Recall 1 is tomorrow, Thursday, December 10. Recall 2 comes 2 days later, then a transfer check 4 days after that. Each one shows on Home when it's due.";
    expect(whatHappensNext(first, false, "code-bug")).toBe(text);
    expect(whatHappensNext(checking, false, "cant-explain")).toBe(text);
  });

  it("promises no transfer check when nothing is left to check with", () => {
    const solved = { ...first, ifMissed: { ...dates, check: false } };
    expect(whatHappensNext(solved, false, "code-bug")).toBe(
      "Recall 1 is tomorrow, Thursday, December 10. Recall 2 comes 2 days later. Each one shows on Home when it's due.",
    );
  });

  it("keeps the day 3 check for a pass, and for time or nerves", () => {
    const text =
      "Transfer check on Saturday, December 12: Seats on the student council, the sibling of this problem. It shows on Home that day.";
    expect(whatHappensNext(first, true, null)).toBe(text);
    expect(whatHappensNext(first, false, "froze")).toBe(text);
    // A cause picked before the scores turned it into a pass doesn't count
    expect(whatHappensNext(first, true, "code-bug")).toBe(text);
  });

  it("says a mixed practice exercise stays in mixed practice", () => {
    expect(whatHappensNext(first, true, null, true)).toBe(
      "Transfer check on Saturday, December 12: Seats on the student council, the sibling of this problem. It shows on Home that day, and this exercise stays in mixed practice.",
    );
  });

  it("says how a mistake's transfer check ends", () => {
    expect(whatHappensNext(checking, true, null)).toBe(
      "That was the last step, so this mistake is done.",
    );
    expect(whatHappensNext(checking, false, "out-of-time")).toBe(
      "This transfer check comes back on Saturday, December 12. It shows on Home that day.",
    );
  });

  it("says nothing until a miss has its cause, or when nothing is set", () => {
    expect(whatHappensNext(first, false, null)).toBeNull();
    const nothing = { ...first, nextCheck: null };
    expect(whatHappensNext(nothing, true, null)).toBeNull();
    // A check a Debrief set, which sets nothing after it
    const fromDebrief = {
      ...nothing,
      checkFor: { ...SHARE_BILL, cardId: null },
    };
    expect(whatHappensNext(fromDebrief, true, null)).toBeNull();
    expect(whatHappensNext(fromDebrief, false, "froze")).toBeNull();
    const unread = { ...first, ifMissed: null };
    expect(whatHappensNext(unread, false, "code-bug")).toBeNull();
  });
});

describe("openLine", () => {
  it("counts what's open and what's due", () => {
    const later = mistake({ due: false });
    expect(openLine([mistake(), later, later])).toBe("3 open, 1 due today");
    expect(openLine([later])).toBe("1 open, nothing due today");
  });
});

describe("mistakeRows", () => {
  it("shows a mistake waiting on its first recall", () => {
    expect(steps({}).map(({ state, text }) => [state, text])).toEqual([
      ["due", "DUE"],
      ["later", "2 days later"],
      ["later", "4 days later"],
    ]);
  });

  it("dates finished steps and the one coming up", () => {
    const later = {
      recall1On: "2026-12-02",
      step: "recall-2",
      dueOn: "2026-12-04",
      due: false,
    } as const;
    expect(steps(later).map(({ state, text }) => [state, text])).toEqual([
      ["done", "Done December 2"],
      ["dated", "December 4"],
      ["later", "4 days later"],
    ]);
  });

  it("says each step in full for a screen reader", () => {
    expect(steps({}).map(({ name, spoken }) => `${name}: ${spoken}`)).toEqual([
      "Recall 1: Due today",
      "Recall 2: 2 days after Recall 1",
      "Transfer check: 4 days after Recall 2",
    ]);
  });

  it("links the exercise to start once the transfer check is due", () => {
    const [row] = mistakeRows(
      [
        mistake({
          recall1On: "2026-12-02",
          recall2On: "2026-12-04",
          step: "check",
          dueOn: "2026-12-08",
          check: SEATS,
        }),
      ],
      content.tracks,
      THIS_YEAR,
    );
    expect(row?.track).toBe("DSA");
    expect(row?.missed).toBe("Missed December 1. Main cause: Bug in the code");
    expect(row?.steps.map(({ state }) => state)).toEqual([
      "done",
      "done",
      "due",
    ]);
    expect(row?.check).toEqual({
      title: "Seats on the student council",
      href: "/tracks/dsa/chapters/arrays/exercises/council-seats",
    });
  });

  it("says when the miss was a transfer check on another exercise", () => {
    const [row] = mistakeRows(
      [mistake({ missedOn: "2026-12-09", lineFor: SEATS })],
      content.tracks,
      THIS_YEAR,
    );
    expect(row?.title).toBe("Share the bill");
    expect(row?.missed).toBe(
      "Transfer check missed December 9. Main cause: Bug in the code",
    );
  });

  it("names every cause the API can send, and leaves out one it can't", () => {
    const missed = (cause: string | null) =>
      mistakeRows([mistake({ cause })], content.tracks, THIS_YEAR)[0]?.missed;
    for (const cause of PRACTICE_CAUSES) {
      expect(missed(cause), cause).toContain("Main cause: ");
    }
    expect(missed("something-new")).toBe("Missed December 1");
    expect(missed(null)).toBe("Missed December 1");
  });
});

describe("a card missed on 3 days", () => {
  /** A card's mistake, whose recalls happen in Recall until a missed check */
  const card = (change: Partial<Mistake> = {}) =>
    mistake({
      id: "c1",
      exerciseId: null,
      cardId: "why-shares",
      title: "Why save each share?",
      cause: null,
      line: null,
      lineFor: null,
      ...change,
    });

  it("says it's a card, and links a due recall to Recall", () => {
    const [row] = mistakeRows([card()], content.tracks, THIS_YEAR);
    expect(row?.title).toBe("Why save each share?");
    expect(row?.missed).toBe("Card missed on 3 different days");
    expect(
      row?.steps.map(({ state, text, link }) => [state, text, link]),
    ).toEqual([
      ["due", "DUE", { text: "Open Recall", href: "/recall" }],
      ["later", "Its next day in Recall", undefined],
      ["later", "4 days later", undefined],
    ]);
    expect(row?.steps[1]?.spoken).toBe("Its next day in Recall after Recall 1");
  });

  it("dates a recall on the card's own day in Recall", () => {
    const [row] = mistakeRows(
      [
        card({
          recall1On: "2026-12-03",
          step: "recall-2",
          dueOn: "2026-12-07",
          due: false,
        }),
      ],
      content.tracks,
      THIS_YEAR,
    );
    expect(row?.steps.map(({ text, link }) => [text, link])).toEqual([
      ["Done December 3", undefined],
      ["December 7", undefined],
      ["4 days later", undefined],
    ]);
  });

  it("is left out of the Mistakes recall sitting, which Recall does instead", () => {
    expect(recallsDue([card()])).toEqual([]);
    expect(recallItems(content, [card()], THIS_YEAR)).toEqual([]);
  });

  it("takes the exercise way after a missed check gives it a line", () => {
    const withLine = card({
      cause: "code-bug",
      line: "Hand out the spare cents last.",
      lineFor: SHARE_BILL,
      missedOn: "2026-12-09",
    });
    const [row] = mistakeRows([withLine], content.tracks, THIS_YEAR);
    expect(row?.missed).toBe(
      "Transfer check missed December 9. Main cause: Bug in the code",
    );
    expect(row?.steps[0]?.link).toBeUndefined();
    expect(row?.steps[1]?.text).toBe("2 days later");
    expect(recallsDue([withLine])).toHaveLength(1);
    expect(recallItems(content, [withLine], THIS_YEAR)).toMatchObject([
      {
        id: "c1",
        title: "Share the bill",
        line: "Hand out the spare cents last.",
      },
    ]);
  });
});

describe("matchingLesson", () => {
  const [shareBill, seats] = chapter.exercises as [Exercise, Exercise];

  it("is the main skill's why card, not the first card", () => {
    expect(matchingLesson(chapter, shareBill)?.title).toBe("Lesson order");
    expect(matchingLesson(chapter, seats)?.title).toBe("Lesson count");
  });

  it("falls back to any card on the exercise's skills, then to nothing", () => {
    const only = (id: string) => ({
      ...chapter,
      cards: chapter.cards.filter((c) => c.id === id),
    });
    expect(matchingLesson(only("steps"), shareBill)?.title).toBe(
      "Lesson steps",
    );
    expect(matchingLesson(only("count"), shareBill)?.title).toBe(
      "Lesson count",
    );
    expect(matchingLesson(only("steps"), seats)).toBeNull();
  });
});

describe("recallItems", () => {
  it("asks only about recalls due today", () => {
    const check = mistake({ id: "m2", step: "check" });
    const later = mistake({ id: "m3", due: false });
    expect(recallsDue([mistake(), check, later]).map(({ id }) => id)).toEqual([
      "m1",
    ]);
    expect(
      recallItems(content, [mistake(), check, later], THIS_YEAR),
    ).toHaveLength(1);
  });

  it("carries only what the card shows", () => {
    expect(recallItems(content, [mistake()], THIS_YEAR)).toEqual([
      {
        id: "m1",
        step: "recall-1",
        title: "Share the bill",
        missed: "Missed December 1. Main cause: Bug in the code",
        problem: "Split one bill.",
        line: "Hand out the spare cents last.",
        lesson: { title: "Lesson order", explanation: "Why order" },
        chapter: {
          title: "Arrays and hashing",
          href: "/tracks/dsa/chapters/arrays",
        },
      },
    ]);
  });

  it("asks about the exercise the line was written for", () => {
    const [item] = recallItems(
      content,
      [mistake({ missedOn: "2026-12-09", lineFor: SEATS })],
      THIS_YEAR,
    );
    expect(item?.title).toBe("Seats on the student council");
    expect(item?.problem).toBe("Count the seats.");
    expect(item?.lesson?.title).toBe("Lesson count");
    expect(item?.missed).toBe("Missed December 9. Main cause: Bug in the code");
  });

  it("leaves out one the bundle no longer has", () => {
    const gone = mistake({ lineFor: ref("gone", "Gone") });
    expect(recallItems(content, [gone], THIS_YEAR)).toEqual([]);
  });
});

describe("a sitting", () => {
  const item = (id: string) =>
    ({ id, title: `Title ${id}`, step: "recall-1" }) as RecallItem;
  const order = (sitting: ReturnType<typeof startSitting>) =>
    sitting.turns.map((turn) => `${turn.item.id}:${turn.misses}`);
  const next = { step: "recall-2", dueOn: "2026-12-06" } as const;
  const today = { step: "recall-1", dueOn: "2026-12-04" } as const;

  it("brings a miss back at the end until it's right", () => {
    let sitting = startSitting([item("a"), item("b")]);
    sitting = afterRating(sitting, "missed", today);
    expect(order(sitting)).toEqual(["b:0", "a:1"]);
    sitting = afterRating(sitting, "got-it", next);
    expect(order(sitting)).toEqual(["a:1"]);
    sitting = afterRating(sitting, "missed", today);
    expect(order(sitting)).toEqual(["a:2"]);
    sitting = afterRating(sitting, "got-it", next);
    expect(sitting.turns).toEqual([]);
    expect(sitting.done).toEqual([
      { id: "b", title: "Title b", next },
      { id: "a", title: "Title a", next },
    ]);
  });

  it("never grows the total", () => {
    let sitting = startSitting([item("a"), item("b"), item("c")]);
    for (const rating of ["missed", "missed", "got-it", "missed"] as const) {
      sitting = afterRating(sitting, rating, next);
      expect(sitting.done.length + sitting.turns.length).toBe(3);
    }
  });

  it("leaves out one whose answer can't be saved", () => {
    const sitting = withoutCurrent(startSitting([item("a"), item("b")]));
    expect(order(sitting)).toEqual(["b:0"]);
    expect(sitting.done).toEqual([]);
  });

  it("has nothing to do once it's over", () => {
    const over = { turns: [], done: [] };
    expect(afterRating(over, "missed", today)).toEqual(over);
    expect(afterRating(over, "got-it", next)).toEqual(over);
  });
});

describe("the words on a sitting", () => {
  it("says when each rating brings the mistake back", () => {
    expect(ratingWait("recall-1", "missed")).toBe("today");
    expect(ratingWait("recall-1", "got-it")).toBe("2 d");
    expect(ratingWait("recall-2", "got-it")).toBe("4 d");
  });

  it("tells one done elsewhere from one that couldn't be saved", () => {
    const elsewhere =
      '"A split trip" was already recalled in another tab or on another device, so this answer wasn\'t needed.';
    expect(refusedText("A split trip", MISTAKE_ERRORS.notDue)).toBe(elsewhere);
    expect(refusedText("A split trip", MISTAKE_ERRORS.gone)).toBe(
      '"A split trip" was cleared since you opened this page, so this answer wasn\'t saved.',
    );
    expect(refusedText("A split trip", MISTAKE_ERRORS.idReused)).toBe(
      "Your answer for \"A split trip\" couldn't be saved, so it's still on your Mistakes page.",
    );
  });

  it("ends with the count and each next step", () => {
    expect(doneHeading(2)).toBe("That's 2 mistakes recalled");
    expect(doneHeading(1)).toBe("That's 1 mistake recalled");
    expect(doneHeading(0)).toBe("Nothing left to recall");
    expect(nextLine({ step: "recall-2", dueOn: "2026-12-06" })).toBe(
      "Recall 2 is on Sunday, December 6.",
    );
    expect(nextLine({ step: "check", dueOn: "2026-12-08" })).toBe(
      "Transfer check is on Tuesday, December 8.",
    );
    expect(nextLine(null)).toBe(
      "Finished. You've solved every exercise that could check it.",
    );
  });
});
