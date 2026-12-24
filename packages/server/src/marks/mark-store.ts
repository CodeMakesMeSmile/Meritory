import { and, eq, gte, isNotNull, max, ne, sql } from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import { marks, practiceSessions } from "../db/schema.ts";

/** Marks for each kind of checked work */
export const MARK_POINTS = {
  "recall-review": 1,
  "mistake-corrected": 2,
  debrief: 5,
  "coding-revision": 3,
  "record-revision": 3,
  story: 5,
  // TODO: MER-52 award these when a mock loop finishes with its debrief, once mock loops exist
  "mock-loop": 20,
} as const;

export type MarkReason = keyof typeof MARK_POINTS;

/** Revisions that earn marks on one exercise */
export const REVISION_LIMIT = 2;

/** The rubric a story is checked against */
export const STORY_RUBRIC = "story-review";

type SessionRow = typeof practiceSessions.$inferSelect;

type Evidence = Pick<
  typeof marks.$inferInsert,
  "reviewId" | "sessionId" | "runId" | "mistakeId"
>;

/** Adds an entry, or nothing when the key already has one */
async function award(
  tx: Tx,
  userId: string,
  reason: MarkReason,
  key: string,
  earnedAt: Date,
  evidence: Evidence,
): Promise<boolean> {
  const added = await tx
    .insert(marks)
    .values({
      userId,
      reason,
      key,
      points: MARK_POINTS[reason],
      earnedAt,
      ...evidence,
    })
    .onConflictDoNothing()
    .returning({ id: marks.id });
  return added.length > 0;
}

const exerciseKey = (session: SessionRow) =>
  `${session.trackId}/${session.exerciseId}`;

/**
 * One mark for a review of a card that had come due, whatever the grade.
 * A card earns once on each of the learner's days, so learning steps can't be farmed.
 */
export function awardReview(
  tx: Tx,
  userId: string,
  card: { trackId: string; chapterId: string; cardId: string },
  day: string,
  reviewId: string,
  reviewTime: Date,
) {
  const key = `${card.trackId}/${card.chapterId}/${card.cardId}/${day}`;
  return award(tx, userId, "recall-review", key, reviewTime, { reviewId });
}

/** Takes back a review's mark when the review is undone */
export async function removeReviewMark(tx: Tx, reviewId: string) {
  await tx.delete(marks).where(eq(marks.reviewId, reviewId));
}

/** Once per mistake, when its transfer check passes */
export function awardCorrected(
  tx: Tx,
  session: SessionRow,
  mistakeId: string,
  now: Date,
) {
  return award(tx, session.userId, "mistake-corrected", mistakeId, now, {
    mistakeId,
    sessionId: session.id,
  });
}

/**
 * A finished story earns once per story on each of the learner's days, and
 * any other finished session earns only for its exercise's first Debrief
 */
export function awardFinished(
  tx: Tx,
  session: SessionRow,
  today: string,
  now: Date,
) {
  const story = session.rubricId === STORY_RUBRIC;
  return award(
    tx,
    session.userId,
    story ? "story" : "debrief",
    story ? `${exerciseKey(session)}/${today}` : exerciseKey(session),
    now,
    { sessionId: session.id },
  );
}

/** A run whose tests pass more than any earlier run in the session, up to the limit for the exercise */
export async function awardRevision(
  tx: Tx,
  session: SessionRow,
  runId: string,
  ranAt: Date,
) {
  for (let slot = 1; slot <= REVISION_LIMIT; slot++) {
    const key = `${exerciseKey(session)}/${slot}`;
    if (
      await award(tx, session.userId, "coding-revision", key, ranAt, { runId })
    )
      return true;
  }
  return false;
}

/**
 * A decision record that scores higher than every earlier one for its
 * exercise, up to the limit for the exercise. The first record has nothing
 * to beat, so it earns only its Debrief marks.
 */
export async function awardRecordRevision(
  tx: Tx,
  session: SessionRow,
  now: Date,
) {
  if (session.total === null) return false;
  const [earlier] = await tx
    .select({ best: max(practiceSessions.total) })
    .from(practiceSessions)
    .where(
      and(
        eq(practiceSessions.userId, session.userId),
        eq(practiceSessions.trackId, session.trackId),
        eq(practiceSessions.exerciseId, session.exerciseId),
        isNotNull(practiceSessions.finishedAt),
        ne(practiceSessions.id, session.id),
      ),
    );
  const best = earlier?.best ?? null;
  if (best === null || session.total <= best) return false;
  for (let slot = 1; slot <= REVISION_LIMIT; slot++) {
    const key = `${exerciseKey(session)}/${slot}`;
    if (
      await award(tx, session.userId, "record-revision", key, now, {
        sessionId: session.id,
      })
    )
      return true;
  }
  return false;
}

export function createMarkStore(db: Database["db"]) {
  return {
    /**
     * The learner's marks in each week, where each week runs from its start
     * to the next one's and the last runs on to now. Starts must be oldest first.
     */
    async weekTotals(userId: string, starts: readonly Date[]) {
      if (starts.length === 0) return [];
      const columns = Object.fromEntries(
        starts.map((start, i) => {
          const from = sql`${marks.earnedAt} >= ${start.toISOString()}::timestamptz`;
          const end = starts[i + 1];
          const inWeek = end
            ? sql`${from} and ${marks.earnedAt} < ${end.toISOString()}::timestamptz`
            : from;
          return [
            `week${i}`,
            sql<number>`coalesce(sum(${marks.points}) filter (where ${inWeek}), 0)::int`,
          ];
        }),
      );
      const [row] = await db
        .select(columns)
        .from(marks)
        .where(
          and(eq(marks.userId, userId), gte(marks.earnedAt, starts[0] as Date)),
        );
      return starts.map((_, i) => Number(row?.[`week${i}`] ?? 0));
    },
  };
}

export type MarkStore = ReturnType<typeof createMarkStore>;
