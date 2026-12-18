import type { SkillPass, SkillProgress } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import type { Chapter, Track } from "./content";
import {
  chapterCountWords,
  chapterViews,
  dayText,
  levelWords,
  mapLine,
  skillDetails,
  waitingLine,
} from "./skill-map";

const THIS_YEAR = "2026";

const chapter = {
  id: "arrays-and-hashing",
  title: "Arrays and hashing",
  order: 2,
  skills: [
    { id: "costs", name: "Know what each array operation costs" },
    { id: "group", name: "Group items by a key you build" },
  ],
  exercises: [
    { id: "same-letters", title: "Same letters", skills: ["group"] },
    { id: "groups", title: "Groups of the same letters", skills: ["group"] },
    { id: "enough-tiles", title: "Enough tiles", skills: ["group"] },
  ],
} as unknown as Chapter;

const first = {
  id: "method",
  title: "Method and complexity",
  order: 1,
  skills: [{ id: "big-o", name: "Say what a loop costs" }],
  exercises: [],
} as unknown as Chapter;

const track = {
  id: "dsa",
  title: "Data structures and algorithms",
  chapters: [chapter, first],
} as unknown as Track;

function progress(
  change: Partial<Omit<SkillProgress, "recall">> & {
    recall?: Partial<SkillProgress["recall"]>;
  } = {},
): SkillProgress {
  return {
    chapterId: chapter.id,
    skillId: "group",
    level: "learning",
    downFrom: null,
    recallOnly: false,
    passes: [],
    ...change,
    recall: {
      cards: 3,
      unanswered: 0,
      steady: 0,
      days: 1,
      missed: 0,
      missedOn: null,
      retainedFrom: null,
      ...change.recall,
    },
  };
}

const pass = (change: Partial<SkillPass>): SkillPass => ({
  exerciseId: "same-letters",
  as: "practice",
  scoredBy: "tests",
  passedOn: "2026-11-28",
  ...change,
});

const details = (change: Parameters<typeof progress>[0]) =>
  skillDetails(progress(change), { track, chapter, thisYear: THIS_YEAR });

/** The rows as label and text pairs, which reads like the frame */
const rowsOf = (change: Parameters<typeof progress>[0]) =>
  details(change).rows.map(({ label, lines }) => [label, lines.join(" | ")]);

describe("dayText", () => {
  it("leaves this year out and shows any other", () => {
    expect(dayText("2026-12-01", THIS_YEAR)).toBe("December 1");
    expect(dayText("2025-12-01", THIS_YEAR)).toBe("December 1, 2025");
  });
});

describe("levelWords", () => {
  it("says what a missed card lowered the level from", () => {
    expect(levelWords("independent", null)).toBe("Independent");
    expect(levelWords("learning", "independent")).toBe(
      "Learning, down from Independent",
    );
  });
});

describe("skillDetails, as the frames show them", () => {
  it("tells an Unseen skill how to start and links its chapter", () => {
    const { rows, link } = details({ level: "unseen" });
    expect(rows).toEqual([
      { label: "Level", lines: ["Unseen"] },
      {
        label: "To reach Learning",
        lines: ["Answer a card or finish an exercise."],
      },
    ]);
    expect(link).toEqual({
      text: "Read Arrays and hashing",
      href: "/tracks/dsa/chapters/arrays-and-hashing",
    });
  });

  it("counts steady and new cards and links the first exercise not passed", () => {
    const change = { recall: { steady: 2, unanswered: 1, days: 0 } };
    expect(rowsOf(change)).toEqual([
      ["Level", "Learning"],
      [
        "Recall",
        "2 of 3 cards recalled on 3 different days, and 1 new card not recalled yet",
      ],
      ["Exercises", "None passed yet"],
      [
        "To reach Independent",
        "Recall the new card on 3 different days, and pass an exercise without looking anything up.",
      ],
    ]);
    expect(details(change).link).toEqual({
      text: "Open Same letters",
      href: "/tracks/dsa/chapters/arrays-and-hashing/exercises/same-letters",
    });
  });

  it("says how to go back up after a miss, with no link", () => {
    const change = {
      downFrom: "independent" as const,
      recall: { steady: 2, missed: 1, missedOn: "2026-12-01" },
      passes: [pass({ exerciseId: "groups" })],
    };
    expect(rowsOf(change)).toEqual([
      ["Level", "Learning, down from Independent"],
      ["Recall", "1 of 3 cards missed on December 1"],
      ["Exercises", "Groups of the same letters: all tests passed"],
      ["To go back up", "Get that card right on a later day."],
    ]);
    expect(details(change).link).toBeNull();
  });

  it("gives a recall only skill's date for Retained", () => {
    expect(
      rowsOf({
        level: "independent",
        recallOnly: true,
        recall: { steady: 3, days: 3, retainedFrom: "2026-12-22" },
      }),
    ).toEqual([
      ["Level", "Independent"],
      ["Recall", "All 3 cards recalled on 3 different days"],
      ["Exercises", "None written yet, so this level uses recall only"],
      [
        "To reach Retained",
        "Recall all 3 cards 30 days or more after you first saw them. The earliest that can happen is December 22.",
      ],
    ]);
  });

  it("lists a self-scored pass and a rehearsal that changes nothing", () => {
    expect(
      rowsOf({
        level: "independent",
        recall: { cards: 2, steady: 2, days: 5, retainedFrom: "2026-12-24" },
        passes: [
          pass({
            exerciseId: "groups",
            as: "rehearsal",
            scoredBy: "self",
            passedOn: "2026-11-30",
          }),
          pass({ scoredBy: "self" }),
        ],
      }),
    ).toEqual([
      ["Level", "Independent"],
      ["Recall", "Both cards recalled on 5 different days"],
      ["Exercises", "Same letters: passed, self-scored"],
      ["Rehearsal", "Passed on November 30. Rehearsals never change a level."],
      [
        "To reach Retained",
        "Recall both cards 30 days or more after you first saw them. The earliest that can happen is December 24.",
      ],
    ]);
  });

  it("shows a Retained skill's evidence with nothing left to reach", () => {
    expect(
      rowsOf({
        level: "retained",
        recall: { cards: 4, steady: 4, days: 6 },
        passes: [
          pass({
            exerciseId: "enough-tiles",
            as: "transfer-check",
            passedOn: "2026-11-12",
          }),
          pass({}),
        ],
      }),
    ).toEqual([
      ["Level", "Retained"],
      [
        "Recall",
        "All 4 cards recalled 30 days or more after you first saw them",
      ],
      ["Exercises", "Same letters: all tests passed"],
      ["Transfer check", "Enough tiles passed on November 12"],
    ]);
  });
});

describe("skillDetails, for cases the frames don't show", () => {
  it("says no card has been recalled on enough days yet", () => {
    expect(rowsOf({ recall: { steady: 0 } })[1]).toEqual([
      "Recall",
      "None of the 3 cards recalled on 3 different days yet",
    ]);
  });

  it("words a one-card skill as its card and it", () => {
    expect(
      rowsOf({
        level: "independent",
        recallOnly: true,
        recall: { cards: 1, steady: 1, days: 4, retainedFrom: "2026-12-30" },
      }).slice(1, 4),
    ).toEqual([
      ["Recall", "Its card recalled on 4 different days"],
      ["Exercises", "None written yet, so this level uses recall only"],
      [
        "To reach Retained",
        "Recall it 30 days or more after you first saw it. The earliest that can happen is December 30.",
      ],
    ]);
  });

  it("asks for the other cards, and the exercise only while one is needed", () => {
    const short = { steady: 1, unanswered: 0 };
    expect(rowsOf({ recall: short }).at(-1)).toEqual([
      "To reach Independent",
      "Recall the other 2 cards on 3 different days, and pass an exercise without looking anything up.",
    ]);
    const passed = { recall: short, passes: [pass({})] };
    expect(rowsOf(passed).at(-1)).toEqual([
      "To reach Independent",
      "Recall the other 2 cards on 3 different days.",
    ]);
    expect(details(passed).link).toBeNull();
  });

  it("asks only for the exercise once every card is steady", () => {
    expect(rowsOf({ recall: { steady: 3, days: 4 } }).slice(1)).toEqual([
      ["Recall", "All 3 cards recalled on 4 different days"],
      ["Exercises", "None passed yet"],
      ["To reach Independent", "Pass an exercise without looking anything up."],
    ]);
  });

  it("lists each passed exercise, newest first as the API sends them", () => {
    expect(
      rowsOf({
        passes: [
          pass({ exerciseId: "groups", passedOn: "2026-12-02" }),
          pass({}),
        ],
      })[2],
    ).toEqual([
      "Exercises",
      "Groups of the same letters: all tests passed | Same letters: all tests passed",
    ]);
  });

  it("gives a Learning skill that's recall only no link", () => {
    expect(
      details({ recallOnly: true, recall: { steady: 1 } }).link,
    ).toBeNull();
  });

  it("links the first exercise not passed, skipping one already passed", () => {
    // A rehearsal pass doesn't count as passing
    expect(
      details({
        passes: [pass({ exerciseId: "same-letters", as: "rehearsal" })],
      }).link?.text,
    ).toBe("Open Same letters");
  });

  it("speaks of those cards when two or more were missed", () => {
    const rows = rowsOf({
      downFrom: "independent",
      recall: { steady: 1, missed: 2, missedOn: "2026-12-03" },
    });
    expect(rows[1]).toEqual([
      "Recall",
      "2 of 3 cards missed, the latest on December 3",
    ]);
    expect(rows.at(-1)).toEqual([
      "To go back up",
      "Get those cards right on a later day.",
    ]);
  });

  it("shows the year on a date from an earlier year", () => {
    expect(
      rowsOf({
        level: "retained",
        recall: { steady: 3 },
        passes: [
          pass({
            exerciseId: "enough-tiles",
            as: "transfer-check",
            passedOn: "2025-12-01",
          }),
        ],
      }).at(-1),
    ).toEqual(["Transfer check", "Enough tiles passed on December 1, 2025"]);
  });

  it("leaves None passed yet out when a transfer check was the pass", () => {
    const labels = rowsOf({
      level: "independent",
      recall: { steady: 3 },
      passes: [pass({ exerciseId: "enough-tiles", as: "transfer-check" })],
    }).map(([label]) => label);
    expect(labels).toEqual([
      "Level",
      "Recall",
      "Transfer check",
      "To reach Retained",
    ]);
  });

  it("names rehearsals when there are several", () => {
    expect(
      rowsOf({
        passes: [
          pass({
            exerciseId: "groups",
            as: "rehearsal",
            passedOn: "2026-12-02",
          }),
          pass({ as: "rehearsal", passedOn: "2026-11-30" }),
        ],
      }).find(([label]) => label === "Rehearsal"),
    ).toEqual([
      "Rehearsal",
      "Groups of the same letters passed on December 2 | Same letters passed on November 30 | Rehearsals never change a level.",
    ]);
  });

  it("covers a skill that's Learning from an exercise alone", () => {
    expect(
      rowsOf({ passes: [], recall: { unanswered: 3, days: 0 } })[1],
    ).toEqual(["Recall", "None of the 3 cards recalled yet"]);
    expect(rowsOf({ recall: { cards: 2, unanswered: 2, days: 0 } })[1]).toEqual(
      ["Recall", "Neither card recalled yet"],
    );
    expect(rowsOf({ recall: { cards: 1, unanswered: 1, days: 0 } })[1]).toEqual(
      ["Recall", "Its card not recalled yet"],
    );
  });

  it("counts a single card's days until it's steady", () => {
    expect(rowsOf({ recall: { cards: 1, days: 1 } })[1]).toEqual([
      "Recall",
      "Its card recalled on 1 day so far",
    ]);
  });
});

describe("chapterViews", () => {
  it("orders chapters and counts the skills that are solid", () => {
    const views = chapterViews(
      track,
      {
        skills: [
          progress({ level: "independent", recall: { steady: 3 } }),
          progress({ skillId: "costs", level: "learning" }),
        ],
      },
      THIS_YEAR,
    );
    expect(views.map((view) => view.id)).toEqual([
      "method",
      "arrays-and-hashing",
    ]);
    const arrays = views[1];
    expect(arrays && { solid: arrays.solid, total: arrays.total }).toEqual({
      solid: 1,
      total: 2,
    });
    expect(arrays && chapterCountWords(arrays)).toBe(
      "1 of 2 skills Independent or Retained",
    );
    // A skill the API left out shows as Unseen
    expect(views[0]?.skills[0]?.level).toBe("unseen");
  });
});

describe("the line under the heading", () => {
  it("counts skills while waiting, and solid ones once loaded", () => {
    expect(waitingLine(track)).toBe("3 skills in DSA");
    const empty = chapterViews(track, { skills: [] }, THIS_YEAR);
    expect(mapLine(track, empty)).toBe(
      "Nothing answered yet. Squares fill as you recall cards and pass exercises.",
    );
    const some = chapterViews(
      track,
      { skills: [progress({ level: "retained", recall: { steady: 3 } })] },
      THIS_YEAR,
    );
    expect(mapLine(track, some)).toBe(
      "1 of 3 DSA skills are Independent or Retained",
    );
  });
});
