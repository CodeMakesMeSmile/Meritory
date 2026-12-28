import {
  afterRecall,
  checkAgain,
  firstRecall,
  isKnowledgeGap,
  type MistakeState,
  type MistakeStep,
} from "@meritory/learning";
import { and, asc, eq, inArray, isNull, lte, max, sql } from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import {
  mistakeRecalls,
  mistakes,
  practiceSessions,
  recallCards,
} from "../db/schema.ts";
import { awardCorrected } from "../marks/mark-store.ts";

type RecallStep = Exclude<MistakeStep, "check">;

/** An open mistake, with its cause and line from the latest miss */
export interface StoredMistake extends MistakeState {
  id: string;
  trackId: string;
  chapterId: string;
  /** The exercise missed in a Debrief, or else the card missed on 3 days */
  exerciseId: string | null;
  cardId: string | null;
  /** The learner's own calendar days, as YYYY-MM-DD */
  missedOn: string;
  recall1On: string | null;
  recall2On: string | null;
  cause: string | null;
  line: string | null;
  /** The exercise the line was written for, none while a card's recalls happen in Recall */
  lineExerciseId: string | null;
  /** When Recall serves the card again, for a card's mistake */
  cardDueAt: Date | null;
}

export interface MistakeRecallInput {
  /** Made by the app, so a retried save counts once */
  id: string;
  step: RecallStep;
  recalled: boolean;
}

export type MistakeRecallResult =
  /** What comes next, or nothing once the mistake is closed */
  | { kind: "saved"; next: MistakeState | null }
  | { kind: "not_found" | "not_due" | "id_reused" };

/** What a finish needs to move the learner's mistakes on */
export interface MistakeTurn {
  /** The learner's own calendar day, as YYYY-MM-DD */
  today: string;
  /** Mistakes waiting on a check that would have no unsolved exercise left */
  uncheckable: string[];
}

const isOpen = isNull(mistakes.closedAt);

/** Back to the first recall, with the cause and line from this session */
const startedOver = (sessionId: string, today: string) => ({
  fromSessionId: sessionId,
  missedOn: today,
  round: sql`${mistakes.round} + 1`,
  ...firstRecall(today),
});

const nextOf = (row: typeof mistakes.$inferSelect): MistakeState | null =>
  row.closedAt ? null : { step: row.step as MistakeStep, dueOn: row.dueOn };

/** What a finished transfer check does to its mistake, or nothing without a verdict */
function afterCheck(
  session: typeof practiceSessions.$inferSelect,
  today: string,
  now: Date,
) {
  if (session.passed === null) return null;
  if (session.passed) return { closedAt: now };
  return isKnowledgeGap(session.cause)
    ? startedOver(session.id, today)
    : checkAgain(today);
}

/** The mistake a new session can check, or null when it isn't waiting on one */
export async function dueForCheck(
  reader: Database["db"] | Tx,
  userId: string,
  mistakeId: string,
  today: string,
): Promise<string | null> {
  const [row] = await reader
    .select({ id: mistakes.id })
    .from(mistakes)
    .where(
      and(
        eq(mistakes.id, mistakeId),
        eq(mistakes.userId, userId),
        eq(mistakes.step, "check"),
        lte(mistakes.dueOn, today),
        isOpen,
      ),
    );
  return row?.id ?? null;
}

/**
 * Moves the learner's mistakes on after a finished session. One miss changes
 * one mistake: the one being checked, or else the exercise's own. True when a
 * mistake has it in hand, so the Debrief sets no transfer check.
 */
export async function settleMistake(
  tx: Tx,
  session: typeof practiceSessions.$inferSelect,
  today: string,
  now: Date,
): Promise<boolean> {
  if (session.mistakeId) {
    const [checked] = await tx
      .select({ id: mistakes.id })
      .from(mistakes)
      .where(
        and(
          eq(mistakes.id, session.mistakeId),
          eq(mistakes.step, "check"),
          isOpen,
        ),
      )
      .for("update");
    if (checked) {
      const change = afterCheck(session, today, now);
      if (change) {
        await tx
          .update(mistakes)
          .set(change)
          .where(eq(mistakes.id, checked.id));
      }
      // A passed check is the only close that checks the fix again
      if (session.passed) {
        await awardCorrected(tx, session, checked.id, now);
      }
      return true;
    }
  }
  const { userId, trackId, chapterId, exerciseId } = session;
  if (session.passed === false && isKnowledgeGap(session.cause)) {
    await tx
      .insert(mistakes)
      .values({
        userId,
        trackId,
        chapterId,
        exerciseId,
        fromSessionId: session.id,
        missedOn: today,
        ...firstRecall(today),
      })
      .onConflictDoUpdate({
        target: [mistakes.userId, mistakes.trackId, mistakes.exerciseId],
        targetWhere: isOpen,
        set: startedOver(session.id, today),
      });
    return true;
  }
  const [open] = await tx
    .select({ id: mistakes.id })
    .from(mistakes)
    .where(
      and(
        eq(mistakes.userId, userId),
        eq(mistakes.trackId, trackId),
        eq(mistakes.exerciseId, exerciseId),
        isOpen,
      ),
    );
  return open !== undefined;
}

/** Closes mistakes that were waiting on a check when their last exercise was solved */
export async function closeUncheckable(
  tx: Tx,
  userId: string,
  ids: string[],
  now: Date,
) {
  if (ids.length === 0) return;
  await tx
    .update(mistakes)
    .set({ closedAt: now })
    .where(
      and(
        inArray(mistakes.id, ids),
        eq(mistakes.userId, userId),
        eq(mistakes.step, "check"),
        isOpen,
      ),
    );
}

export function createMistakeStore(db: Database["db"]) {
  return {
    /** The learner's open mistakes, the longest due first */
    async open(userId: string): Promise<StoredMistake[]> {
      const rows = await db
        .select({
          mistake: mistakes,
          cause: practiceSessions.cause,
          line: practiceSessions.lesson,
          lineExerciseId: practiceSessions.exerciseId,
          cardDueAt: recallCards.dueAt,
        })
        .from(mistakes)
        .leftJoin(
          practiceSessions,
          eq(practiceSessions.id, mistakes.fromSessionId),
        )
        .leftJoin(
          recallCards,
          and(
            eq(recallCards.userId, mistakes.userId),
            eq(recallCards.trackId, mistakes.trackId),
            eq(recallCards.chapterId, mistakes.chapterId),
            eq(recallCards.cardId, mistakes.cardId),
          ),
        )
        .where(and(eq(mistakes.userId, userId), isOpen))
        .orderBy(asc(mistakes.dueOn), asc(mistakes.createdAt));
      if (rows.length === 0) return [];
      const done = await db
        .select({
          mistakeId: mistakeRecalls.mistakeId,
          round: mistakeRecalls.round,
          step: mistakeRecalls.step,
          answeredOn: mistakeRecalls.answeredOn,
        })
        .from(mistakeRecalls)
        .where(
          and(
            inArray(
              mistakeRecalls.mistakeId,
              rows.map(({ mistake }) => mistake.id),
            ),
            eq(mistakeRecalls.recalled, true),
          ),
        );
      return rows.map(({ mistake, ...miss }) => {
        const doneOn = (step: RecallStep) =>
          done.find(
            (recall) =>
              recall.mistakeId === mistake.id &&
              recall.round === mistake.round &&
              recall.step === step,
          )?.answeredOn ?? null;
        return {
          id: mistake.id,
          trackId: mistake.trackId,
          chapterId: mistake.chapterId,
          exerciseId: mistake.exerciseId,
          cardId: mistake.cardId,
          step: mistake.step as MistakeStep,
          dueOn: mistake.dueOn,
          missedOn: mistake.missedOn,
          recall1On: doneOn("recall-1"),
          recall2On: doneOn("recall-2"),
          ...miss,
        };
      });
    },

    /** Exercises the learner has passed at least once, by track */
    async solved(userId: string): Promise<Map<string, Set<string>>> {
      const rows = await db
        .selectDistinct({
          trackId: practiceSessions.trackId,
          exerciseId: practiceSessions.exerciseId,
        })
        .from(practiceSessions)
        .where(
          and(
            eq(practiceSessions.userId, userId),
            eq(practiceSessions.passed, true),
          ),
        );
      const byTrack = new Map<string, Set<string>>();
      for (const { trackId, exerciseId } of rows) {
        const exercises = byTrack.get(trackId) ?? new Set();
        byTrack.set(trackId, exercises.add(exerciseId));
      }
      return byTrack;
    },

    /**
     * Saves one answer to a recall, on the learner's own day it was given. A
     * miss leaves the recall due, and a right answer sets the next step, or
     * closes the mistake when nothing can check it.
     */
    async recall(
      userId: string,
      mistakeId: string,
      input: MistakeRecallInput,
      givenOn: string,
      now: Date,
      canCheck: boolean,
    ): Promise<MistakeRecallResult> {
      return db.transaction(async (tx) => {
        const [mistake] = await tx
          .select()
          .from(mistakes)
          .where(and(eq(mistakes.id, mistakeId), eq(mistakes.userId, userId)))
          .for("update");
        if (!mistake) return { kind: "not_found" };
        const [earlier] = await tx
          .select()
          .from(mistakeRecalls)
          .where(eq(mistakeRecalls.id, input.id));
        if (earlier) {
          const same =
            earlier.mistakeId === mistakeId &&
            earlier.step === input.step &&
            earlier.recalled === input.recalled;
          return same
            ? { kind: "saved", next: nextOf(mistake) }
            : { kind: "id_reused" };
        }
        // A card's recalls are its answers in Recall until a missed check gives it a line
        if (
          mistake.closedAt ||
          !mistake.fromSessionId ||
          mistake.step !== input.step ||
          mistake.dueOn > givenOn
        ) {
          return { kind: "not_due" };
        }
        // A late answer can't be dated before one that's already counted
        const [last] = await tx
          .select({ on: max(mistakeRecalls.answeredOn) })
          .from(mistakeRecalls)
          .where(
            and(
              eq(mistakeRecalls.mistakeId, mistakeId),
              eq(mistakeRecalls.round, mistake.round),
            ),
          );
        const day = last?.on && last.on > givenOn ? last.on : givenOn;
        const [saved] = await tx
          .insert(mistakeRecalls)
          .values({
            ...input,
            mistakeId,
            round: mistake.round,
            answeredOn: day,
          })
          .onConflictDoNothing()
          .returning({ id: mistakeRecalls.id });
        // Another mistake's recall took the id in the same moment
        if (!saved) return { kind: "id_reused" };
        if (!input.recalled) return { kind: "saved", next: nextOf(mistake) };
        const next = afterRecall(input.step, day);
        const [moved] = await tx
          .update(mistakes)
          .set(next.step === "check" && !canCheck ? { closedAt: now } : next)
          .where(eq(mistakes.id, mistakeId))
          .returning();
        return { kind: "saved", next: moved ? nextOf(moved) : null };
      });
    },
  };
}

export type MistakeStore = ReturnType<typeof createMistakeStore>;
