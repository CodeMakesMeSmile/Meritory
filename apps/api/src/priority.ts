import type { SkillsResponse } from "@meritory/contracts";
import type { FinishedPractice } from "@meritory/server";
import type { ServedChapter, ServedExercise } from "./content.ts";

type Finished = Pick<
  FinishedPractice,
  "trackId" | "exerciseId" | "mode" | "passed" | "finishedAt"
>;

/** A track's skill levels, as the skill map shows them */
export interface TrackSkills {
  trackId: string;
  skills: SkillsResponse["skills"];
}

export interface PriorityPick {
  trackId: string;
  chapterId: string;
  skillId: string;
  exerciseId: string;
  exerciseKind: ServedExercise["kind"];
}

const DIFFICULTY = { easy: 0, medium: 1, hard: 2 } as const;

type Skill = SkillsResponse["skills"][number];

/** Passed in practice or a transfer check, which a rehearsal never counts for */
const shown = (skill: Skill) =>
  skill.passes.some(({ as }) => as !== "rehearsal");

/** Studied, with exercises, and none of them passed yet */
const notShown = (skill: Skill) =>
  skill.level === "learning" && !skill.recallOnly && !shown(skill);

/**
 * The weakest skill studied but not shown yet, with its easiest exercise not
 * passed. It's one a day, so nothing comes back once a session on a skill
 * like that, or one shown today, finished today.
 */
export function pickPriority({
  chapters,
  levels,
  finished,
  today,
  dayOf,
}: {
  chapters: readonly ServedChapter[];
  levels: readonly TrackSkills[];
  finished: readonly Finished[];
  /** The learner's own calendar day */
  today: string;
  dayOf: (time: Date) => string;
}): PriorityPick | null {
  const exercisesOf = (trackId: string, skill: Skill) =>
    chapters
      .find((c) => c.trackId === trackId && c.chapterId === skill.chapterId)
      ?.skills?.find(({ id }) => id === skill.skillId)?.exercises ?? [];

  // Skills a session today could have been priority work for
  const open = new Set<string>();
  for (const { trackId, skills } of levels) {
    for (const skill of skills) {
      const firstShown = skill.passes
        .filter(({ as }) => as !== "rehearsal")
        .map(({ passedOn }) => passedOn)
        .sort()[0];
      if (notShown(skill) || firstShown === today) {
        for (const id of exercisesOf(trackId, skill)) {
          open.add(`${trackId}/${id}`);
        }
      }
    }
  }
  const workedToday = finished.some(
    (session) =>
      session.mode === "practice" &&
      dayOf(session.finishedAt) === today &&
      open.has(`${session.trackId}/${session.exerciseId}`),
  );
  if (workedToday) return null;

  const share = (skill: Skill) =>
    skill.recall.cards === 0 ? 0 : skill.recall.steady / skill.recall.cards;
  // Content order breaks a tie, since the sort is stable
  const weakest = levels
    .flatMap(({ trackId, skills }) =>
      skills.filter(notShown).map((skill) => ({ trackId, skill })),
    )
    .sort((a, b) => share(a.skill) - share(b.skill));

  const passed = new Set(
    finished
      .filter(({ passed }) => passed === true)
      .map(({ trackId, exerciseId }) => `${trackId}/${exerciseId}`),
  );
  for (const { trackId, skill } of weakest) {
    const chapter = chapters.find(
      (c) => c.trackId === trackId && c.chapterId === skill.chapterId,
    );
    const exercises = exercisesOf(trackId, skill).flatMap(
      (id) => chapter?.exercises?.find((e) => e.id === id) ?? [],
    );
    // Easiest first, in the skill's own order when they match
    const ranked = exercises.toSorted(
      (a, b) => DIFFICULTY[a.difficulty] - DIFFICULTY[b.difficulty],
    );
    const exercise =
      ranked.find(({ id }) => !passed.has(`${trackId}/${id}`)) ?? ranked[0];
    if (exercise) {
      return {
        trackId,
        chapterId: skill.chapterId,
        skillId: skill.skillId,
        exerciseId: exercise.id,
        exerciseKind: exercise.kind,
      };
    }
  }
  return null;
}
