import type { SkillsResponse } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import type { ServedChapter, ServedExercise } from "./content.ts";
import { pickPriority, type TrackSkills } from "./priority.ts";

const exercise = (
  id: string,
  difficulty: ServedExercise["difficulty"] = "easy",
): ServedExercise => ({
  id,
  title: id,
  kind: "coding",
  difficulty,
  sibling: id,
  version: 1,
  requires: [],
  rubric: {
    id: "coding-practice",
    version: 1,
    criteria: [],
    pass: { total: 0, lowest: 0 },
  },
});

const CHAPTERS: ServedChapter[] = [
  {
    trackId: "dsa",
    chapterId: "hashing",
    cards: [],
    exercises: [
      exercise("count-hard", "hard"),
      exercise("count-easy"),
      exercise("pairs"),
    ],
    skills: [
      { id: "counting", cards: [], exercises: ["count-hard", "count-easy"] },
      { id: "matching-up", cards: [], exercises: ["pairs"] },
      { id: "background-notes", cards: [], exercises: [] },
    ],
  },
  {
    trackId: "dsa",
    chapterId: "pointers",
    cards: [],
    exercises: [exercise("walk")],
    skills: [{ id: "walking", cards: [], exercises: ["walk"] }],
  },
];

type Skill = SkillsResponse["skills"][number];

const skill = (
  chapterId: string,
  skillId: string,
  over: Partial<Skill> & { steady?: number; cards?: number } = {},
): Skill => {
  const { steady = 0, cards = 4, ...rest } = over;
  return {
    chapterId,
    skillId,
    level: "learning",
    downFrom: null,
    recallOnly: false,
    recall: {
      cards,
      unanswered: 0,
      steady,
      days: 0,
      missed: 0,
      missedOn: null,
      retainedFrom: null,
    },
    passes: [],
    ...rest,
  };
};

const levels = (...skills: Skill[]): TrackSkills[] => [
  { trackId: "dsa", skills },
];

const TODAY = "2026-12-17";
const dayOf = (time: Date) => time.toISOString().slice(0, 10);

const finished = (
  exerciseId: string,
  on: string,
  over: { passed?: boolean; mode?: "practice" | "rehearsal" } = {},
) => ({
  trackId: "dsa",
  exerciseId,
  mode: over.mode ?? ("practice" as const),
  passed: over.passed ?? false,
  finishedAt: new Date(`${on}T15:00:00Z`),
});

const pick = (
  skills: TrackSkills[],
  done: ReturnType<typeof finished>[] = [],
) =>
  pickPriority({
    chapters: CHAPTERS,
    levels: skills,
    finished: done,
    today: TODAY,
    dayOf,
  });

describe("pickPriority", () => {
  it("picks the studied skill with the fewest steady cards, and its easiest exercise", () => {
    expect(
      pick(
        levels(
          skill("hashing", "matching-up", { steady: 3 }),
          skill("hashing", "counting", { steady: 1 }),
          skill("pointers", "walking", { steady: 2 }),
        ),
      ),
    ).toEqual({
      trackId: "dsa",
      chapterId: "hashing",
      skillId: "counting",
      exerciseId: "count-easy",
      exerciseKind: "coding",
    });
  });

  it("breaks a tie in content order", () => {
    expect(
      pick(
        levels(
          skill("hashing", "matching-up", { steady: 2 }),
          skill("pointers", "walking", { steady: 1, cards: 2 }),
        ),
      )?.skillId,
    ).toBe("matching-up");
  });

  it("skips skills already shown, unstudied, or with no exercise", () => {
    const shown = skill("hashing", "counting", {
      level: "learning",
      downFrom: "independent",
      passes: [
        {
          exerciseId: "count-easy",
          as: "practice",
          scoredBy: "tests",
          passedOn: "2026-12-01",
        },
      ],
    });
    expect(
      pick(
        levels(
          shown,
          skill("hashing", "matching-up", { level: "unseen" }),
          skill("hashing", "background-notes", { recallOnly: true }),
          skill("pointers", "walking", { level: "independent", steady: 4 }),
        ),
      ),
    ).toBeNull();
  });

  it("still counts a skill passed only in a rehearsal as not shown", () => {
    const rehearsed = skill("pointers", "walking", {
      passes: [
        {
          exerciseId: "walk",
          as: "rehearsal",
          scoredBy: "self",
          passedOn: "2026-12-01",
        },
      ],
    });
    expect(pick(levels(rehearsed))?.skillId).toBe("walking");
  });

  it("serves nothing to a learner with nothing studied", () => {
    expect(pick([])).toBeNull();
    expect(
      pick(levels(skill("hashing", "counting", { level: "unseen" }))),
    ).toBeNull();
  });

  it("skips an exercise already passed, then falls back to the easiest", () => {
    const counting = levels(skill("hashing", "counting"));
    expect(
      pick(counting, [finished("count-easy", "2026-12-01", { passed: true })])
        ?.exerciseId,
    ).toBe("count-hard");
    expect(
      pick(counting, [
        finished("count-easy", "2026-12-01", { passed: true }),
        finished("count-hard", "2026-12-02", { passed: true }),
      ])?.exerciseId,
    ).toBe("count-easy");
  });

  it("leaves Today once a session on a skill like that finished today", () => {
    const two = levels(
      skill("hashing", "counting"),
      skill("pointers", "walking", { steady: 2 }),
    );
    expect(pick(two, [finished("walk", "2026-12-16")])?.skillId).toBe(
      "counting",
    );
    expect(pick(two, [finished("walk", TODAY)])).toBeNull();
    // A rehearsal isn't priority work
    expect(
      pick(two, [finished("walk", TODAY, { mode: "rehearsal" })])?.skillId,
    ).toBe("counting");
    // A skill shown today stays done for the day, though the next one waits
    const shownToday = levels(
      skill("hashing", "counting", {
        level: "independent",
        passes: [
          {
            exerciseId: "count-easy",
            as: "practice",
            scoredBy: "tests",
            passedOn: TODAY,
          },
        ],
      }),
      skill("pointers", "walking"),
    );
    expect(
      pick(shownToday, [finished("count-easy", TODAY, { passed: true })]),
    ).toBeNull();
  });
});
