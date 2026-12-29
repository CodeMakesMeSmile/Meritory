import { LEVELS, REQUIRED_LEVEL } from "@meritory/content/levels";
import {
  type Result,
  type Scores,
  scoreResult,
  selfCriteria,
  testScores,
} from "@meritory/content/score";
import { type Chapter, chapterPath, type Track } from "./content";
import { readStored, writeDraftFor } from "./device-storage";

export type Rubric = Track["rubrics"][number];
export type Exercise = Chapter["exercises"][number];
export type DesignExercise = Extract<Exercise, { kind: "design" }>;

export {
  LEVELS,
  REQUIRED_LEVEL,
  type Result,
  type Scores,
  scoreResult,
  selfCriteria,
  testScores,
};

export function exercisePath(
  trackId: string,
  chapterId: string,
  exerciseId: string,
) {
  return `${chapterPath(trackId, chapterId)}/exercises/${encodeURIComponent(exerciseId)}`;
}

/** The exercise page on its Rehearse tab, which offers the timed start */
export function rehearsePath(
  trackId: string,
  chapterId: string,
  exerciseId: string,
) {
  return `${exercisePath(trackId, chapterId, exerciseId)}?mode=rehearse`;
}

export function findExercise(
  track: Track,
  chapter: Chapter,
  exerciseId: string,
) {
  const exercise = chapter.exercises.find((e) => e.id === exerciseId);
  if (!exercise) return null;
  const rubric = track.rubrics.find((r) => r.id === exercise.rubric) ?? null;
  return { exercise, rubric };
}

const DIFFICULTY_RANK = { easy: 0, medium: 1, hard: 2 } as const;

/** Each exercise next to its sibling, easier pairs first */
export function practiceOrder(exercises: readonly Exercise[]): Exercise[] {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const sorted = [...exercises].sort(
    (a, b) =>
      DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty] ||
      a.title.localeCompare(b.title),
  );
  const placed = new Set<string>();
  const order: Exercise[] = [];
  for (const exercise of sorted) {
    if (placed.has(exercise.id)) continue;
    order.push(exercise);
    placed.add(exercise.id);
    const sibling = byId.get(exercise.sibling);
    if (sibling && !placed.has(sibling.id)) {
      order.push(sibling);
      placed.add(sibling.id);
    }
  }
  return order;
}

export interface Draft {
  answer: string;
  scores: Scores;
  /** Seconds on the timer when the draft was saved */
  seconds: number;
  /** Set once the learner asked for the result */
  scored: boolean;
}

export const EMPTY_DRAFT: Draft = {
  answer: "",
  scores: {},
  seconds: 0,
  scored: false,
};

function draftKey(trackId: string, exerciseId: string, version: number) {
  return `meritory.practice.${trackId}.${exerciseId}.v${version}`;
}

export const MAX_ANSWER = 20000;

/** Said under an answer being written, where only the draft is the browser's */
export const DRAFT_NOTE =
  "Your draft stays in this browser. When you finish, your answer is saved to your account.";

/** Keeps only whole-number levels from 1 to LEVELS */
export function cleanScores(value: unknown): Scores {
  const scores: Scores = {};
  if (typeof value === "object" && value !== null) {
    for (const [id, score] of Object.entries(value)) {
      if (Number.isInteger(score) && score >= 1 && score <= LEVELS) {
        scores[id] = score;
      }
    }
  }
  return scores;
}

/** Reads a saved draft, dropping anything that doesn't fit its shape */
export function readDraft(
  trackId: string,
  exerciseId: string,
  version: number,
): Draft {
  const raw = readStored(draftKey(trackId, exerciseId, version));
  if (!raw) return EMPTY_DRAFT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return EMPTY_DRAFT;
    const value = parsed as Partial<Record<keyof Draft, unknown>>;
    return {
      answer:
        typeof value.answer === "string"
          ? value.answer.slice(0, MAX_ANSWER)
          : "",
      scores: cleanScores(value.scores),
      seconds:
        Number.isInteger(value.seconds) && (value.seconds as number) >= 0
          ? (value.seconds as number)
          : 0,
      scored: value.scored === true,
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

export function writeDraft(
  trackId: string,
  exerciseId: string,
  version: number,
  draft: Draft | null,
) {
  writeDraftFor(
    trackId,
    draftKey(trackId, exerciseId, version),
    draft ? JSON.stringify(draft) : null,
  );
}

/** Minutes and seconds, with hours once past an hour */
export function clock(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function wordCount(text: string) {
  const words = text.trim().match(/\S+/g);
  return words ? words.length : 0;
}
