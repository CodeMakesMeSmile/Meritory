import { type Rank, rankStamps, ranksBelow } from "@meritory/learning";
import { eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { trackRanks } from "../db/schema.ts";
import { addStamps } from "../stamps/stamp-store.ts";

export function createRankStore(db: Database["db"]) {
  return {
    /**
     * Stores the rank when it's higher than the one reached before, and says
     * whether it was. A lower or equal rank changes nothing, even when two
     * raises race. A raise stamps each rank it passed, all with its time.
     */
    async raise(
      userId: string,
      trackId: string,
      rank: Rank,
      now: Date,
    ): Promise<boolean> {
      if (rank === "draft") return false;
      return db.transaction(async (tx) => {
        const raised = await tx
          .insert(trackRanks)
          .values({ userId, trackId, rank, reachedAt: now })
          .onConflictDoUpdate({
            target: [trackRanks.userId, trackRanks.trackId],
            set: { rank, reachedAt: now },
            setWhere: inArray(trackRanks.rank, ranksBelow(rank)),
          })
          .returning({ rank: trackRanks.rank });
        if (raised.length === 0) return false;
        // Ranks stamped by an earlier raise keep their own time
        await addStamps(tx, userId, rankStamps(trackId, rank, now));
        return true;
      });
    },

    /** The highest rank reached in each track that has left Draft */
    async highest(userId: string): Promise<Map<string, Rank>> {
      const rows = await db
        .select({ trackId: trackRanks.trackId, rank: trackRanks.rank })
        .from(trackRanks)
        .where(eq(trackRanks.userId, userId));
      return new Map(rows.map((row) => [row.trackId, row.rank as Rank]));
    },
  };
}

export type RankStore = ReturnType<typeof createRankStore>;
