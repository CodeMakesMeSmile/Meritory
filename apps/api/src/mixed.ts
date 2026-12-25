import type { FinishedPractice } from "@meritory/server";
import {
  briefPaused,
  type ChapterKey,
  type ExerciseKey,
  type ServedChapter,
} from "./content.ts";

type Finished = Pick<
  FinishedPractice,
  "trackId" | "chapterId" | "exerciseId" | "mixed" | "passed" | "finishedAt"
>;

export interface MixedPick extends ExerciseKey {
  /** A joined chapter it's easy to mix up with */
  lookAlike: ChapterKey;
}

const key = (trackId: string, id: string) => `${trackId}/${id}`;

/**
 * Chapters mixed practice can serve: one of its exercises was passed outside
 * mixed practice, and so was one in a chapter it names as a look-alike
 */
export function mixedPool(
  chapters: readonly ServedChapter[],
  finished: readonly Finished[],
): { chapter: ServedChapter; lookAlike: ChapterKey }[] {
  const joined = new Set(
    finished
      .filter(({ passed, mixed }) => passed === true && !mixed)
      .map(({ trackId, chapterId }) => key(trackId, chapterId)),
  );
  return chapters.flatMap((chapter) => {
    if (!joined.has(key(chapter.trackId, chapter.chapterId))) return [];
    const alike = chapter.confusedWith?.find((id) =>
      joined.has(key(chapter.trackId, id)),
    );
    return alike
      ? [{ chapter, lookAlike: { trackId: chapter.trackId, chapterId: alike } }]
      : [];
  });
}

/**
 * The exercise mixed practice serves: the open one, then an unsolved one
 * from the chapter mixed practice used longest ago, then the one solved
 * longest ago. A scenario whose brief is paused can't be started, so it's
 * never the one served.
 */
export function pickMixed(
  chapters: readonly ServedChapter[],
  finished: readonly Finished[],
  open: readonly ExerciseKey[],
  now: Date,
): MixedPick | null {
  const pool = mixedPool(chapters, finished).map((served) => ({
    ...served,
    exercises: (served.chapter.exercises ?? []).filter(
      ({ brief }) => !brief || !briefPaused(brief, now),
    ),
  }));
  const pick = (
    { chapter, lookAlike }: (typeof pool)[number],
    exerciseId: string,
  ): MixedPick => ({
    trackId: chapter.trackId,
    chapterId: chapter.chapterId,
    exerciseId,
    lookAlike,
  });

  for (const session of open) {
    const served = pool.find(
      ({ chapter }) =>
        chapter.trackId === session.trackId &&
        chapter.chapterId === session.chapterId,
    );
    if (served?.exercises.some(({ id }) => id === session.exerciseId))
      return pick(served, session.exerciseId);
  }

  const solvedAt = new Map<string, number>();
  const mixedAt = new Map<string, number>();
  for (const session of finished) {
    const at = session.finishedAt.getTime();
    if (session.passed === true) {
      const exercise = key(session.trackId, session.exerciseId);
      solvedAt.set(exercise, Math.max(at, solvedAt.get(exercise) ?? at));
    }
    if (session.mixed) {
      const chapter = key(session.trackId, session.chapterId);
      mixedAt.set(chapter, Math.max(at, mixedAt.get(chapter) ?? at));
    }
  }

  // Never used first, and content order breaks a tie, since the sort is stable
  const byLastUse = [...pool].sort(
    (a, b) =>
      (mixedAt.get(key(a.chapter.trackId, a.chapter.chapterId)) ?? -1) -
      (mixedAt.get(key(b.chapter.trackId, b.chapter.chapterId)) ?? -1),
  );
  for (const served of byLastUse) {
    const unsolved = served.exercises.find(
      ({ id }) => !solvedAt.has(key(served.chapter.trackId, id)),
    );
    if (unsolved) return pick(served, unsolved.id);
  }

  let oldest: { served: (typeof pool)[number]; id: string; at: number } | null =
    null;
  for (const served of pool) {
    for (const { id } of served.exercises) {
      const at = solvedAt.get(key(served.chapter.trackId, id)) ?? 0;
      if (!oldest || at < oldest.at) oldest = { served, id, at };
    }
  }
  return oldest ? pick(oldest.served, oldest.id) : null;
}
