import type {
  JobSkillChoice,
  PlanSkill,
  SkillProgress,
} from "@meritory/contracts";
import type { StoredRequirement } from "@meritory/server";
import type { ChapterKey, ServedChapter } from "./content.ts";

type Level = PlanSkill["level"];

// Unseen before Learning, and skills already held go last since reviews keep them
const LEVEL_ORDER: Record<Level, number> = {
  unseen: 0,
  learning: 1,
  independent: 2,
  retained: 3,
};

const isHeld = (level: Level) => LEVEL_ORDER[level] >= 2;

const keyOf = ({
  trackId,
  chapterId,
  skillId,
}: {
  trackId: string;
  chapterId: string;
  skillId: string;
}) => `${trackId}/${chapterId}/${skillId}`;

const chapterKey = ({ trackId, chapterId }: ChapterKey) =>
  `${trackId}/${chapterId}`;

/**
 * The job's skills in the order to learn them: ones not yet held before ones
 * that are, then required before nice to have, the most asked for, the lowest
 * level, and finally the lessons' own order.
 */
export function planSkills({
  match,
  choices,
  levels,
}: {
  match: StoredRequirement[];
  /** Every skill in the lessons, in the bundle's order */
  choices: JobSkillChoice[];
  levels: ReadonlyMap<string, SkillProgress["level"]>;
}): { learnFirst: PlanSkill[]; notCovered: StoredRequirement[] } {
  const position = new Map(choices.map((choice, i) => [keyOf(choice), i]));
  const asked = new Map<string, { count: number; required: boolean }>();
  for (const item of match) {
    if (!item.skill) continue;
    const key = keyOf(item.skill);
    // A skill that left the lessons has nothing to teach
    if (!position.has(key)) continue;
    const seen = asked.get(key) ?? { count: 0, required: false };
    asked.set(key, {
      count: seen.count + 1,
      required: seen.required || item.required,
    });
  }
  const learnFirst = [...asked].flatMap(([key, { count, required }]) => {
    const choice = choices[position.get(key) ?? -1];
    if (!choice) return [];
    return [
      { ...choice, level: levels.get(key) ?? "unseen", asked: count, required },
    ];
  });
  learnFirst.sort(
    (a, b) =>
      Number(isHeld(a.level)) - Number(isHeld(b.level)) ||
      Number(b.required) - Number(a.required) ||
      b.asked - a.asked ||
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      (position.get(keyOf(a)) ?? 0) - (position.get(keyOf(b)) ?? 0),
  );
  return {
    learnFirst,
    notCovered: match.filter((item) => item.skill === null),
  };
}

/**
 * The next chapter to start for the plan: the first not started that teaches
 * a skill not yet held, after any chapter it needs first. Null when the plan
 * has nothing left to start, so the usual order applies.
 */
export function planNext(
  learnFirst: readonly PlanSkill[],
  chapters: readonly ServedChapter[],
  started: ReadonlySet<string>,
): ChapterKey | null {
  const byKey = new Map(
    chapters.map((chapter) => [chapterKey(chapter), chapter]),
  );

  // Walks back to the earliest prerequisite not started yet
  function firstToStart(key: string, seen: Set<string>): string | null {
    if (started.has(key) || seen.has(key)) return null;
    seen.add(key);
    const chapter = byKey.get(key);
    if (!chapter) return null;
    for (const before of chapter.prerequisites ?? []) {
      const earlier = firstToStart(`${chapter.trackId}/${before}`, seen);
      if (earlier) return earlier;
    }
    return key;
  }

  for (const skill of learnFirst) {
    if (isHeld(skill.level)) continue;
    const key = firstToStart(chapterKey(skill), new Set());
    const chapter = key ? byKey.get(key) : undefined;
    if (chapter) {
      return { trackId: chapter.trackId, chapterId: chapter.chapterId };
    }
  }
  return null;
}

/** Whole days from one calendar day to another */
export function daysBetween(from: string, to: string): number {
  const day = 24 * 60 * 60 * 1000;
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / day,
  );
}
