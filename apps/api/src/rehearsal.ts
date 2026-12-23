import {
  daysUntil,
  type LearnerSettings,
  pickRehearsal,
  rehearsalDue,
  rehearsalLength,
} from "@meritory/learning";
import type { FinishedPractice } from "@meritory/server";
import type { ExerciseKey, ServedChapter } from "./content.ts";

type Finished = Pick<
  FinishedPractice,
  "trackId" | "chapterId" | "exerciseId" | "mode" | "finishedAt"
>;

export interface RehearsalPick extends ExerciseKey {
  /** The clock, from the learner's settings for the exercise's rubric */
  minutes: number;
  /** Whole days until the interview, so 0 on the day */
  daysLeft: number;
}

/**
 * The week's timed rehearsal while the interview weeks are on: a design
 * exercise with a clock, from a chapter with a finished session. It's one a
 * week, so nothing comes back once a rehearsal finished since Monday.
 */
export function suggestRehearsal({
  chapters,
  finished,
  interviewDate,
  settings,
  today,
  weekStart,
  owed = [],
}: {
  chapters: readonly ServedChapter[];
  finished: readonly Finished[];
  interviewDate: string | null;
  settings: Pick<LearnerSettings, "interviewWeeks" | "rehearsalMinutes">;
  /** The learner's own calendar day */
  today: string;
  /** Monday at the start of the learner's day */
  weekStart: Date;
  /** Exercises a due check is waiting on, which a rehearsal would spoil */
  owed?: readonly ExerciseKey[];
}): RehearsalPick | null {
  const finishedThisWeek = finished.some(
    ({ mode, finishedAt }) => mode === "rehearsal" && finishedAt >= weekStart,
  );
  if (
    !interviewDate ||
    !rehearsalDue({
      interviewDate,
      interviewWeeks: settings.interviewWeeks,
      today,
      finishedThisWeek,
    })
  ) {
    return null;
  }
  const timed = chapters.flatMap(({ trackId, chapterId, exercises = [] }) =>
    exercises.flatMap((exercise) => {
      const minutes =
        exercise.kind === "design"
          ? rehearsalLength(exercise.rubric.id, settings.rehearsalMinutes)
          : null;
      const kept = owed.some(
        (check) =>
          check.trackId === trackId &&
          check.chapterId === chapterId &&
          check.exerciseId === exercise.id,
      );
      return minutes === null || kept
        ? []
        : [{ trackId, chapterId, exerciseId: exercise.id, minutes }];
    }),
  );
  const pick = pickRehearsal(timed, finished);
  return pick ? { ...pick, daysLeft: daysUntil(interviewDate, today) } : null;
}
