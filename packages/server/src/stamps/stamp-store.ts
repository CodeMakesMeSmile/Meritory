import {
  type EarnedStamp,
  firstEntryStamp,
  type Rank,
  type StampKind,
} from "@meritory/learning";
import { asc, desc, eq, min, sql } from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import { marks, stamps } from "../db/schema.ts";

type Writer = Database["db"] | Tx;

export interface StoredStamp {
  kind: StampKind;
  trackId: string | null;
  skillId: string | null;
  rank: Exclude<Rank, "draft"> | null;
  weeks: number | null;
  earnedAt: Date;
}

/** Stores the stamps whose events have none yet, and says how many were new */
export async function addStamps(
  db: Writer,
  userId: string,
  earned: readonly EarnedStamp[],
): Promise<number> {
  if (earned.length === 0) return 0;
  const added = await db
    .insert(stamps)
    .values(
      earned.map((stamp) => ({
        userId,
        kind: stamp.kind,
        key: stamp.key,
        trackId: stamp.trackId ?? null,
        skillId: stamp.skillId ?? null,
        rank: stamp.rank ?? null,
        weeks: stamp.weeks ?? null,
        earnedAt: stamp.earnedAt,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: stamps.id });
  return added.length;
}

// Steps of one raise share a time, so the higher rank goes first
const rankOrder = sql`case ${stamps.rank} when 'signed-off' then 3 when 'approved' then 2 when 'checked' then 1 else 0 end`;

export function createStampStore(db: Database["db"]) {
  return {
    add(userId: string, earned: readonly EarnedStamp[]): Promise<number> {
      return addStamps(db, userId, earned);
    },

    /** First entry, dated by the learner's first mark, once they have one */
    async addFirstEntry(userId: string): Promise<boolean> {
      const [first] = await db
        .select({ at: min(marks.earnedAt) })
        .from(marks)
        .where(eq(marks.userId, userId));
      if (!first?.at) return false;
      return (await addStamps(db, userId, [firstEntryStamp(first.at)])) > 0;
    },

    /** Every stamp the learner earned, newest first */
    async list(userId: string): Promise<StoredStamp[]> {
      const rows = await db
        .select({
          kind: stamps.kind,
          trackId: stamps.trackId,
          skillId: stamps.skillId,
          rank: stamps.rank,
          weeks: stamps.weeks,
          earnedAt: stamps.earnedAt,
        })
        .from(stamps)
        .where(eq(stamps.userId, userId))
        .orderBy(desc(stamps.earnedAt), desc(rankOrder), asc(stamps.key));
      return rows as StoredStamp[];
    },
  };
}

export type StampStore = ReturnType<typeof createStampStore>;
