import type { TrackRank } from "@meritory/contracts";
import { rankFor, trackRank } from "@meritory/learning";
import type { RankStore } from "@meritory/server";
import type { ServedChapter } from "./content.ts";
import type { SkillLevels } from "./skills.ts";

export interface RankDependencies {
  ranks: RankStore;
  levels: SkillLevels;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
}

/**
 * Track ranks worked out from the same skill levels the skill map shows.
 * Only a write raises the stored rank, since GET never changes anything.
 */
export function createTrackRanks(deps: RankDependencies) {
  const trackIds = [...new Set(deps.chapters.map(({ trackId }) => trackId))];
  const current = async (userId: string, trackId: string) => {
    const { skills } = await deps.levels(userId, trackId);
    const levels = skills.map(({ level }) => level);
    return {
      rank: rankFor(levels),
      started: levels.some((level) => level !== "unseen"),
    };
  };
  return {
    /** Call after saving anything a skill level comes from */
    async raise(userId: string, trackId: string): Promise<void> {
      if (!trackIds.includes(trackId)) return;
      const { rank } = await current(userId, trackId);
      await deps.ranks.raise(userId, trackId, rank, deps.now());
    },

    /** Every track's rank, in the content's own order */
    async all(userId: string): Promise<TrackRank[]> {
      const [highest, ranks] = await Promise.all([
        deps.ranks.highest(userId),
        Promise.all(trackIds.map((trackId) => current(userId, trackId))),
      ]);
      return trackIds.map((trackId, i) => {
        const now = ranks[i];
        const row = trackRank(
          now?.rank ?? "draft",
          highest.get(trackId) ?? null,
        );
        // After a reset nothing has been studied, so nothing is due for a recheck yet
        const recheckDue = row.recheckDue && now?.started === true;
        return { trackId, ...row, recheckDue };
      });
    },
  };
}

export type TrackRanks = ReturnType<typeof createTrackRanks>;
