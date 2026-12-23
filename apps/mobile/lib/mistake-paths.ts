import type { MistakePaths } from "@meritory/recall-client";

const part = encodeURIComponent;

/** Exercises and chapters open on the website, and a card's recall opens here */
export function mistakePaths(origin: string): MistakePaths {
  const chapter = (trackId: string, chapterId: string) =>
    `${origin}/tracks/${part(trackId)}/chapters/${part(chapterId)}`;
  return {
    chapter,
    exercise: (trackId, chapterId, exerciseId) =>
      `${chapter(trackId, chapterId)}/exercises/${part(exerciseId)}`,
    recall: "/recall",
  };
}

/** The year on the phone, so dates this year leave it out */
export function thisYear(now = new Date()): string {
  return String(now.getFullYear());
}
