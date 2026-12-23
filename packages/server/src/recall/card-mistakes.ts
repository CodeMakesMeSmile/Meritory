import {
  cardMistake,
  DEFAULT_TIME_ZONE,
  dayReader,
  firstAnswers,
  isKnownTimeZone,
  recallDate,
  SUGGESTED_SETTINGS,
} from "@meritory/learning";
import { and, asc, eq, inArray, isNotNull, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Tx } from "../db/client.ts";
import {
  learnerSettings,
  mistakeRecalls,
  mistakes,
  practiceSessions,
  recallReviews,
  users,
} from "../db/schema.ts";
import type { CardKey } from "./recall-store.ts";

/** The exercises that could check a mistake on this card, from the content */
export type CardChecks = (key: CardKey) => readonly string[];

/** The card as its latest answer or undo left it */
export interface AnsweredCard {
  missesFrom: Date;
  dueAt: Date;
}

const MISSED = 1;

/** When the learner's days start, read in the same transaction as the answers */
export async function clockOf(tx: Tx, userId: string) {
  const [row] = await tx
    .select({
      timeZone: users.timeZone,
      startHour: learnerSettings.dayStartsAt,
    })
    .from(users)
    .leftJoin(learnerSettings, eq(learnerSettings.userId, users.id))
    .where(eq(users.id, userId));
  // Zones are checked when they're saved, so this only guards against an old or edited row
  const timeZone = row?.timeZone;
  return {
    timeZone:
      timeZone && isKnownTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE,
    startHour: row?.startHour ?? SUGGESTED_SETTINGS.dayStartsAt,
  };
}

/** Whether one of these exercises isn't passed yet */
async function anyUnsolved(
  tx: Tx,
  userId: string,
  trackId: string,
  exerciseIds: readonly string[],
): Promise<boolean> {
  if (exerciseIds.length === 0) return false;
  const passed = await tx
    .selectDistinct({ exerciseId: practiceSessions.exerciseId })
    .from(practiceSessions)
    .where(
      and(
        eq(practiceSessions.userId, userId),
        eq(practiceSessions.trackId, trackId),
        eq(practiceSessions.passed, true),
        inArray(practiceSessions.exerciseId, [...exerciseIds]),
      ),
    );
  return passed.length < new Set(exerciseIds).size;
}

/**
 * Works a card's mistake out again from its answers that still count, so an
 * answer and its undo leave it as it was. It runs while the card is locked.
 * Once a missed transfer check has given the mistake a line, the card's
 * answers stop moving it, and a closed one starts the count again the next day.
 */
export async function syncCardMistake(
  tx: Tx,
  userId: string,
  key: CardKey,
  card: AnsweredCard,
  now: Date,
  checks: CardChecks,
  undoneReviewId?: string,
): Promise<void> {
  const rows = await tx
    .select()
    .from(mistakes)
    .where(
      and(
        eq(mistakes.userId, userId),
        eq(mistakes.trackId, key.trackId),
        eq(mistakes.chapterId, key.chapterId),
        eq(mistakes.cardId, key.cardId),
      ),
    )
    .for("update");
  const closed = rows
    .filter((row) => row.closedAt !== null)
    .sort(
      (a, b) => (b.closedAt?.getTime() ?? 0) - (a.closedAt?.getTime() ?? 0),
    );
  let live = rows.find((row) => row.closedAt === null);
  if (!live && undoneReviewId) {
    // Undoing the Recall 2 that closed one opens it again
    const [recall] = await tx
      .select({ mistakeId: mistakeRecalls.mistakeId })
      .from(mistakeRecalls)
      .where(eq(mistakeRecalls.id, undoneReviewId));
    live = closed.find((row) => row.id === recall?.mistakeId);
  }
  if (live?.fromSessionId) return;
  const before = closed.find((row) => row.id !== live?.id)?.closedAt;

  const { timeZone, startHour } = await clockOf(tx, userId);
  const undo = alias(recallReviews, "undo");
  const answers = await tx
    .select({
      id: recallReviews.id,
      at: recallReviews.reviewTime,
      rating: recallReviews.rating,
    })
    .from(recallReviews)
    .where(
      and(
        eq(recallReviews.userId, userId),
        eq(recallReviews.trackId, key.trackId),
        eq(recallReviews.chapterId, key.chapterId),
        eq(recallReviews.cardId, key.cardId),
        isNotNull(recallReviews.rating),
        notExists(
          tx
            .select({ id: undo.id })
            .from(undo)
            .where(eq(undo.undoes, recallReviews.id)),
        ),
      ),
    )
    .orderBy(asc(recallReviews.reviewTime), asc(recallReviews.acceptedAt));
  const dayOf = dayReader(timeZone, startHour);
  const from = recallDate(card.missesFrom, timeZone, startHour);
  const after = before ? recallDate(before, timeZone, startHour) : "";
  const days = firstAnswers(
    answers.flatMap(({ id, at, rating }) => {
      const day = at ? dayOf(at) : null;
      return day && day >= from && day > after
        ? [{ id, day, recalled: rating !== MISSED }]
        : [];
    }),
  );
  const state = cardMistake(days);

  if (!state) {
    if (live) await tx.delete(mistakes).where(eq(mistakes.id, live.id));
    return;
  }
  const reachedCheck =
    state.step === "check" &&
    (live?.step !== "check" || live.closedAt !== null);
  const closes =
    reachedCheck && !(await anyUnsolved(tx, userId, key.trackId, checks(key)));
  // A recall waits for the card's own day in Recall as well
  const cardDay = recallDate(card.dueAt, timeZone, startHour);
  const values = {
    missedOn: state.missedOn,
    step: state.step,
    dueOn:
      state.step === "check" || cardDay < state.dueFrom
        ? state.dueFrom
        : cardDay,
    closedAt: closes ? now : null,
    updatedAt: now,
  };
  const [saved] = live
    ? await tx
        .update(mistakes)
        .set(values)
        .where(eq(mistakes.id, live.id))
        .returning()
    : await tx
        .insert(mistakes)
        .values({
          userId,
          trackId: key.trackId,
          chapterId: key.chapterId,
          cardId: key.cardId,
          ...values,
          createdAt: now,
        })
        .returning();
  if (!saved) return;

  await tx
    .delete(mistakeRecalls)
    .where(
      and(
        eq(mistakeRecalls.mistakeId, saved.id),
        eq(mistakeRecalls.round, saved.round),
      ),
    );
  // Each recall is the card's own answer, so undoing that answer finds it
  const recalls = (
    [
      ["recall-1", state.recall1On],
      ["recall-2", state.recall2On],
    ] as const
  ).flatMap(([step, on]) => {
    const answer = on && days.find(({ day }) => day === on);
    return answer
      ? [
          {
            id: answer.id,
            mistakeId: saved.id,
            round: saved.round,
            step,
            recalled: true,
            answeredOn: on,
            createdAt: now,
          },
        ]
      : [];
  });
  if (recalls.length) await tx.insert(mistakeRecalls).values(recalls);
}
