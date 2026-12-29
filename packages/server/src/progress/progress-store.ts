import { newRecallCard } from "@meritory/learning";
import { and, count, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import {
  marks,
  mistakes,
  practiceRuns,
  practiceSessions,
  recallCards,
  recallReviews,
  users,
} from "../db/schema.ts";
import { COMPANY_TRACK } from "../jobs/company-store.ts";
import { keyOf, scheduleColumns } from "../recall/recall-store.ts";

export interface StoredProgressCounts {
  cards: number;
  attempts: number;
  mistakes: number;
  marks: number;
}

const none = (): StoredProgressCounts => ({
  cards: 0,
  attempts: 0,
  mistakes: 0,
  marks: 0,
});

export function createProgressStore(db: Database["db"]) {
  return {
    /** What a reset would clear in each track, and in all of them */
    async counts(userId: string): Promise<{
      tracks: Map<string, StoredProgressCounts>;
      everything: StoredProgressCounts;
    }> {
      const runSessions = alias(practiceSessions, "run_sessions");
      const [cards, attempts, missed, earned] = await Promise.all([
        db
          .select({ trackId: recallCards.trackId, n: count() })
          .from(recallCards)
          .where(
            and(
              eq(recallCards.userId, userId),
              // A saved job keeps its cards, so only answered ones have anything to clear
              or(
                ne(recallCards.trackId, COMPANY_TRACK),
                isNotNull(recallCards.lastReviewAt),
              ),
            ),
          )
          .groupBy(recallCards.trackId),
        db
          .select({ trackId: practiceSessions.trackId, n: count() })
          .from(practiceSessions)
          .where(eq(practiceSessions.userId, userId))
          .groupBy(practiceSessions.trackId),
        db
          .select({ trackId: mistakes.trackId, n: count() })
          .from(mistakes)
          .where(eq(mistakes.userId, userId))
          .groupBy(mistakes.trackId),
        // A mark's track is its evidence's, and one with no evidence has none
        db
          .select({
            trackId: sql<
              string | null
            >`coalesce(${recallReviews.trackId}, ${practiceSessions.trackId}, ${runSessions.trackId})`.as(
              "mark_track",
            ),
            n: sql<number>`sum(${marks.points})::int`,
          })
          .from(marks)
          .leftJoin(recallReviews, eq(recallReviews.id, marks.reviewId))
          .leftJoin(practiceSessions, eq(practiceSessions.id, marks.sessionId))
          .leftJoin(practiceRuns, eq(practiceRuns.id, marks.runId))
          .leftJoin(runSessions, eq(runSessions.id, practiceRuns.sessionId))
          .where(eq(marks.userId, userId))
          .groupBy(sql`mark_track`),
      ]);
      const tracks = new Map<string, StoredProgressCounts>();
      const everything = none();
      const add = (
        kind: keyof StoredProgressCounts,
        rows: { trackId: string | null; n: number }[],
      ) => {
        for (const { trackId, n } of rows) {
          everything[kind] += n;
          if (trackId === null) continue;
          const track = tracks.get(trackId) ?? none();
          track[kind] += n;
          tracks.set(trackId, track);
        }
      };
      add("cards", cards);
      add("attempts", attempts);
      add("mistakes", missed);
      add("marks", earned);
      return { tracks, everything };
    },

    /**
     * Clears one track's study, or all of it when the track is null, for good.
     * Marks go with the work that earned them. Stamps, ranks, settings, goals,
     * and saved jobs stay.
     */
    async reset(
      userId: string,
      trackId: string | null,
      now: Date,
    ): Promise<void> {
      await db.transaction(async (tx) => {
        // Resets take turns, while answers being saved can still finish
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, userId))
          .for("no key update");
        const within = (
          table:
            | typeof recallCards
            | typeof practiceSessions
            | typeof mistakes
            | typeof recallReviews,
        ) =>
          and(
            eq(table.userId, userId),
            trackId === null ? undefined : eq(table.trackId, trackId),
          );
        // Cards and sessions first, since an answer holds one while it saves, so its rows are seen below
        const cards = await tx
          .delete(recallCards)
          .where(within(recallCards))
          .returning({
            trackId: recallCards.trackId,
            chapterId: recallCards.chapterId,
            cardId: recallCards.cardId,
            position: recallCards.position,
            cardVersion: recallCards.cardVersion,
          });
        await tx.delete(practiceSessions).where(within(practiceSessions));
        await tx.delete(mistakes).where(within(mistakes));
        await tx.delete(recallReviews).where(within(recallReviews));
        if (trackId !== null) return;
        // Any mark whose reason has no evidence to go with
        await tx.delete(marks).where(eq(marks.userId, userId));
        // Saved jobs stay, so their cards start again as new
        const company = cards.filter((card) => card.trackId === COMPANY_TRACK);
        if (company.length === 0) return;
        await tx.insert(recallCards).values(
          company.map((card) => ({
            userId,
            ...card,
            ...scheduleColumns(newRecallCard(keyOf(card), now)),
            addedAt: now,
            missesFrom: now,
          })),
        );
      });
    },
  };
}

export type ProgressStore = ReturnType<typeof createProgressStore>;
