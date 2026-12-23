import { DEFAULT_TIME_ZONE, type LearnerSettings } from "@meritory/learning";
import { asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  learnerSettings,
  mistakeRecalls,
  mistakes,
  practiceRuns,
  practiceScores,
  practiceSessions,
  recallReviews,
  users,
} from "../db/schema.ts";
import { readSettings } from "../recall/recall-store.ts";

/** Bumped when a field changes meaning or goes away */
export const EXPORT_FORMAT = 1;

type Time = string;

export interface ExportedRun {
  language: string;
  status: string;
  passed: number;
  total: number;
  tests: { name: string; status: string }[];
  code: string;
  durationMs: number;
  ranAt: Time;
}

export interface ExportedDebrief {
  total: number | null;
  max: number | null;
  passed: boolean | null;
  /** Rubric criterion to the level given, 1 to 4 */
  scores: Record<string, number>;
  cause: string | null;
  lesson: string | null;
  lookedUp: boolean | null;
  explained: boolean | null;
}

export interface ExportedPracticeSession {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  exerciseVersion: number;
  kind: string;
  mode: string;
  mixed: boolean;
  rubricId: string;
  rubricVersion: number;
  startedAt: Time;
  endsAt: Time | null;
  lockedAt: Time | null;
  finishedAt: Time | null;
  activeSeconds: number | null;
  firstPassSeconds: number | null;
  /** The written answer, for design exercises */
  answer: string | null;
  runs: ExportedRun[];
  /** Null until the session finishes */
  debrief: ExportedDebrief | null;
}

export interface ExportedMistake {
  trackId: string;
  chapterId: string;
  exerciseId: string | null;
  cardId: string | null;
  round: number;
  step: string;
  missedOn: string;
  dueOn: string;
  closedAt: Time | null;
  createdAt: Time;
  recalls: {
    round: number;
    step: string;
    recalled: boolean;
    answeredOn: string;
  }[];
}

export interface ExportedReview {
  trackId: string;
  chapterId: string;
  cardId: string;
  cardVersion: number;
  /** 1 Again, 2 Hard, 3 Good, 4 Easy */
  rating: number;
  answeredAt: Time;
  durationMs: number | null;
  /** Taken back with Undo, so it no longer counts */
  undone: boolean;
}

export interface LearnerExport {
  exportedAt: Time;
  format: typeof EXPORT_FORMAT;
  account: { name: string; email: string };
  settings: LearnerSettings & {
    timeZone: string;
    interviewDate: string | null;
  };
  practiceSessions: ExportedPracticeSession[];
  mistakes: ExportedMistake[];
  recallReviews: ExportedReview[];
}

export interface DataExport {
  /** Everything the learner made, or null when the account is gone */
  export(userId: string, now: Date): Promise<LearnerExport | null>;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function createDataExport(db: Database["db"]): DataExport {
  return {
    async export(userId, now) {
      // One snapshot, so a review saved partway through can't land half in
      return db.transaction(
        async (tx) => {
          const [user] = await tx
            .select({
              name: users.name,
              email: users.email,
              timeZone: users.timeZone,
              interviewDate: users.interviewDate,
              own: learnerSettings,
            })
            .from(users)
            .leftJoin(learnerSettings, eq(learnerSettings.userId, users.id))
            .where(eq(users.id, userId));
          if (!user) return null;

          const sessionRows = await tx
            .select()
            .from(practiceSessions)
            .where(eq(practiceSessions.userId, userId))
            .orderBy(asc(practiceSessions.startedAt));
          const ids = sessionRows.map((row) => row.id);
          const mistakeRows = await tx
            .select()
            .from(mistakes)
            .where(eq(mistakes.userId, userId))
            .orderBy(asc(mistakes.createdAt));
          const mistakeIds = mistakeRows.map((row) => row.id);

          const [scores, runs, recalls, reviews] = await Promise.all([
            ids.length
              ? tx
                  .select()
                  .from(practiceScores)
                  .where(inArray(practiceScores.sessionId, ids))
              : [],
            ids.length
              ? tx
                  .select()
                  .from(practiceRuns)
                  .where(inArray(practiceRuns.sessionId, ids))
                  .orderBy(asc(practiceRuns.ranAt))
              : [],
            mistakeIds.length
              ? tx
                  .select()
                  .from(mistakeRecalls)
                  .where(inArray(mistakeRecalls.mistakeId, mistakeIds))
                  .orderBy(asc(mistakeRecalls.createdAt))
              : [],
            tx
              .select()
              .from(recallReviews)
              .where(eq(recallReviews.userId, userId))
              .orderBy(asc(recallReviews.acceptedAt)),
          ]);

          const undone = new Set(reviews.flatMap((row) => row.undoes ?? []));

          return {
            exportedAt: now.toISOString(),
            format: EXPORT_FORMAT,
            account: { name: user.name, email: user.email },
            settings: {
              ...readSettings(user.own ?? undefined),
              timeZone: user.timeZone ?? DEFAULT_TIME_ZONE,
              interviewDate: user.interviewDate,
            },
            practiceSessions: sessionRows.map((row) => ({
              trackId: row.trackId,
              chapterId: row.chapterId,
              exerciseId: row.exerciseId,
              exerciseVersion: row.exerciseVersion,
              kind: row.kind,
              mode: row.mode,
              mixed: row.mixed,
              rubricId: row.rubricId,
              rubricVersion: row.rubricVersion,
              startedAt: row.startedAt.toISOString(),
              endsAt: iso(row.endsAt),
              lockedAt: iso(row.lockedAt),
              finishedAt: iso(row.finishedAt),
              activeSeconds: row.activeSeconds,
              firstPassSeconds: row.firstPassSeconds,
              answer: row.answer,
              runs: runs
                .filter((run) => run.sessionId === row.id)
                .map((run) => ({
                  language: run.language,
                  status: run.status,
                  passed: run.passed,
                  total: run.total,
                  tests: run.tests.map(({ name, status }) => ({
                    name,
                    status,
                  })),
                  code: run.code,
                  durationMs: run.durationMs,
                  ranAt: run.ranAt.toISOString(),
                })),
              debrief: row.finishedAt
                ? {
                    total: row.total,
                    max: row.max,
                    passed: row.passed,
                    scores: Object.fromEntries(
                      scores
                        .filter((score) => score.sessionId === row.id)
                        .map((score) => [score.criterionId, score.level]),
                    ),
                    cause: row.cause,
                    lesson: row.lesson,
                    lookedUp: row.lookedUp,
                    explained: row.explained,
                  }
                : null,
            })),
            mistakes: mistakeRows.map((row) => ({
              trackId: row.trackId,
              chapterId: row.chapterId,
              exerciseId: row.exerciseId,
              cardId: row.cardId,
              round: row.round,
              step: row.step,
              missedOn: row.missedOn,
              dueOn: row.dueOn,
              closedAt: iso(row.closedAt),
              createdAt: row.createdAt.toISOString(),
              recalls: recalls
                .filter((item) => item.mistakeId === row.id)
                .map((item) => ({
                  round: item.round,
                  step: item.step,
                  recalled: item.recalled,
                  answeredOn: item.answeredOn,
                })),
            })),
            // An undo is its own row, shown here as the review it took back
            recallReviews: reviews.flatMap((row) =>
              row.rating === null
                ? []
                : [
                    {
                      trackId: row.trackId,
                      chapterId: row.chapterId,
                      cardId: row.cardId,
                      cardVersion: row.cardVersion,
                      rating: row.rating,
                      answeredAt: (
                        row.answeredAt ?? row.acceptedAt
                      ).toISOString(),
                      durationMs: row.durationMs,
                      undone: undone.has(row.id),
                    },
                  ],
            ),
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },
  };
}
