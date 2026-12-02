import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  practiceRuns,
  practiceScores,
  practiceSessions,
  practiceTime,
  transferChecks,
} from "../db/schema.ts";

type SessionRow = typeof practiceSessions.$inferSelect;

export type PracticeKind = "coding" | "design";
export type PracticeMode = "practice" | "rehearsal";
export type RunStatus = "pass" | "fail" | "error";

export interface NewPracticeSession {
  /** Made by the app, so a retried start makes one session */
  id: string;
  userId: string;
  trackId: string;
  chapterId: string;
  exerciseId: string;
  exerciseVersion: number;
  kind: PracticeKind;
  rubricId: string;
  rubricVersion: number;
  mode: PracticeMode;
  startedAt: Date;
  /** The rehearsal deadline, null for untimed practice */
  endsAt: Date | null;
}

export interface StoredRun {
  id: string;
  language: "typescript" | "python";
  status: RunStatus;
  passed: number;
  total: number;
  tests: { name: string; status: RunStatus }[];
  durationMs: number;
  ranAt: Date;
}

export interface ScheduledCheck {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  /** The learner's own calendar day, as YYYY-MM-DD */
  dueOn: string;
}

export interface StoredPracticeSession
  extends Omit<SessionRow, "userId" | "updatedAt" | "kind" | "mode"> {
  kind: PracticeKind;
  mode: PracticeMode;
  scores: Record<string, number>;
  runs: StoredRun[];
  /** When this session is a transfer check, the exercise whose Debrief set it */
  checkFor: string | null;
  /** The transfer check this session's Debrief set */
  setCheck: ScheduledCheck | null;
}

export interface DueCheck extends ScheduledCheck {
  id: string;
  /** The exercise whose Debrief set it */
  forExerciseId: string;
}

export type StoredPracticeSummary = Pick<
  StoredPracticeSession,
  "id" | "mode" | "startedAt" | "total" | "max" | "passed"
> & { finishedAt: Date };

export interface NewRun {
  language: StoredRun["language"];
  status: RunStatus;
  tests: { name: string; status: RunStatus }[];
  code: string;
  durationMs: number;
  ranAt: Date;
}

export interface FinishInput {
  /** Only for untimed practice, since a rehearsal keeps the answer it locked */
  answer?: string;
  scores: Record<string, number>;
  total: number;
  max: number;
  passed: boolean | null;
  cause?: string;
  lesson?: string;
  lookedUp?: boolean;
  explained?: boolean;
  activeSeconds?: number;
  firstPassSeconds?: number;
}

export type StartResult =
  | { kind: "started" | "resumed"; session: StoredPracticeSession }
  | { kind: "id_reused" };

type Closed = { kind: "not_found" } | { kind: "already_finished" };

export type RunResult =
  | { kind: "saved"; run: StoredRun }
  | Closed
  | { kind: "not_coding" }
  | { kind: "full" };

export type LockResult =
  | { kind: "locked" | "too_late"; session: StoredPracticeSession }
  | Closed
  | { kind: "not_rehearsal" };

/** The most time one session can hold, a whole day */
export const MAX_ACTIVE_SECONDS = 86_400;

export interface TimePart {
  /** Made by the app, so a retried save counts once */
  id: string;
  seconds: number;
}

export type TimeResult = { kind: "saved"; activeSeconds: number } | Closed;

export type FinishResult =
  | { kind: "finished"; session: StoredPracticeSession }
  | Closed
  | { kind: "not_locked" };

export interface PracticeLimits {
  /** Saved runs in one session */
  maxRuns: number;
  /** How long after the deadline a rehearsal answer still counts */
  deadlineGraceMs: number;
  /** Finished sessions in a list */
  listed: number;
}

type Tx = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];
type Reader = Database["db"] | Tx;

const RUN_COLUMNS = {
  id: practiceRuns.id,
  sessionId: practiceRuns.sessionId,
  language: practiceRuns.language,
  status: practiceRuns.status,
  passed: practiceRuns.passed,
  total: practiceRuns.total,
  tests: practiceRuns.tests,
  durationMs: practiceRuns.durationMs,
  ranAt: practiceRuns.ranAt,
};

const CHECK_COLUMNS = {
  id: transferChecks.id,
  fromSessionId: transferChecks.fromSessionId,
  trackId: transferChecks.trackId,
  chapterId: transferChecks.chapterId,
  exerciseId: transferChecks.exerciseId,
  dueOn: transferChecks.dueOn,
};

function scheduled(row: ScheduledCheck | undefined): ScheduledCheck | null {
  return row
    ? {
        trackId: row.trackId,
        chapterId: row.chapterId,
        exerciseId: row.exerciseId,
        dueOn: row.dueOn,
      }
    : null;
}

const lesserOf = (a: Date, b: Date) => (a.getTime() < b.getTime() ? a : b);

/** Adds each session's scores and runs, leaving the code of each run in the database */
async function withDetails(
  db: Reader,
  rows: SessionRow[],
): Promise<StoredPracticeSession[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [scores, runs, checking, set] = await Promise.all([
    db
      .select()
      .from(practiceScores)
      .where(inArray(practiceScores.sessionId, ids)),
    db
      .select(RUN_COLUMNS)
      .from(practiceRuns)
      .where(inArray(practiceRuns.sessionId, ids))
      .orderBy(asc(practiceRuns.ranAt)),
    db
      .select({
        sessionId: transferChecks.checkSessionId,
        exerciseId: practiceSessions.exerciseId,
      })
      .from(transferChecks)
      .innerJoin(
        practiceSessions,
        eq(practiceSessions.id, transferChecks.fromSessionId),
      )
      .where(inArray(transferChecks.checkSessionId, ids)),
    db
      .select(CHECK_COLUMNS)
      .from(transferChecks)
      .where(inArray(transferChecks.fromSessionId, ids)),
  ]);
  return rows.map(({ userId: _user, updatedAt: _updated, ...row }) => ({
    ...row,
    kind: row.kind as PracticeKind,
    mode: row.mode as PracticeMode,
    scores: Object.fromEntries(
      scores
        .filter((score) => score.sessionId === row.id)
        .map((score) => [score.criterionId, score.level]),
    ),
    runs: runs
      .filter((run) => run.sessionId === row.id)
      .map(({ sessionId: _session, ...run }) => ({
        ...run,
        language: run.language as StoredRun["language"],
        status: run.status as RunStatus,
      })),
    checkFor:
      checking.find((check) => check.sessionId === row.id)?.exerciseId ?? null,
    setCheck: scheduled(set.find((check) => check.fromSessionId === row.id)),
  }));
}

/** The learner's own session, locked for the rest of the transaction */
async function ownSessionForUpdate(tx: Tx, userId: string, id: string) {
  const [row] = await tx
    .select()
    .from(practiceSessions)
    .where(
      and(eq(practiceSessions.id, id), eq(practiceSessions.userId, userId)),
    )
    .for("update");
  return row;
}

async function timeOf(db: Reader, sessionId: string) {
  const [row] = await db
    .select({
      seconds: sql<number>`coalesce(sum(${practiceTime.seconds}), 0)::int`,
    })
    .from(practiceTime)
    .where(eq(practiceTime.sessionId, sessionId));
  return row?.seconds ?? 0;
}

async function detailsOf(db: Reader, row: SessionRow) {
  const [session] = await withDetails(db, [row]);
  return session as StoredPracticeSession;
}

export function createPracticeStore(
  db: Database["db"],
  limits: PracticeLimits,
) {
  async function openSession(
    reader: Reader,
    input: Pick<
      NewPracticeSession,
      "userId" | "trackId" | "exerciseId" | "mode"
    >,
  ) {
    const [row] = await reader
      .select()
      .from(practiceSessions)
      .where(
        and(
          eq(practiceSessions.userId, input.userId),
          eq(practiceSessions.trackId, input.trackId),
          eq(practiceSessions.exerciseId, input.exerciseId),
          eq(practiceSessions.mode, input.mode),
          isNull(practiceSessions.finishedAt),
        ),
      );
    return row;
  }

  return {
    /**
     * Starts a session, or hands back the open one for this exercise and mode.
     * A new session on or after a transfer check's day is that check.
     */
    async start(
      input: NewPracticeSession,
      today?: string,
    ): Promise<StartResult> {
      const open = await openSession(db, input);
      if (open) return { kind: "resumed", session: await detailsOf(db, open) };
      const [made] = await db
        .insert(practiceSessions)
        .values(input)
        .onConflictDoNothing()
        .returning();
      if (made) {
        if (today) {
          await db
            .update(transferChecks)
            .set({ checkSessionId: made.id })
            .where(
              and(
                eq(transferChecks.userId, input.userId),
                eq(transferChecks.trackId, input.trackId),
                eq(transferChecks.exerciseId, input.exerciseId),
                isNull(transferChecks.doneAt),
                isNull(transferChecks.checkSessionId),
                lte(transferChecks.dueOn, today),
              ),
            );
        }
        return { kind: "started", session: await detailsOf(db, made) };
      }
      // Another request opened one first, or the id is already taken
      const raced = await openSession(db, input);
      if (raced)
        return { kind: "resumed", session: await detailsOf(db, raced) };
      return { kind: "id_reused" };
    },

    async session(
      userId: string,
      id: string,
    ): Promise<StoredPracticeSession | null> {
      const [row] = await db
        .select()
        .from(practiceSessions)
        .where(
          and(eq(practiceSessions.id, id), eq(practiceSessions.userId, userId)),
        );
      return row ? detailsOf(db, row) : null;
    },

    /** Open sessions for an exercise, and its finished ones newest first */
    async list(userId: string, trackId: string, exerciseId: string) {
      const mine = and(
        eq(practiceSessions.userId, userId),
        eq(practiceSessions.trackId, trackId),
        eq(practiceSessions.exerciseId, exerciseId),
      );
      const [open, finished] = await Promise.all([
        db
          .select()
          .from(practiceSessions)
          .where(and(mine, isNull(practiceSessions.finishedAt))),
        db
          .select({
            id: practiceSessions.id,
            mode: practiceSessions.mode,
            startedAt: practiceSessions.startedAt,
            finishedAt: practiceSessions.finishedAt,
            total: practiceSessions.total,
            max: practiceSessions.max,
            passed: practiceSessions.passed,
          })
          .from(practiceSessions)
          .where(and(mine, isNotNull(practiceSessions.finishedAt)))
          .orderBy(desc(practiceSessions.startedAt))
          .limit(limits.listed),
      ]);
      return {
        open: await withDetails(db, open),
        finished: finished.map((row) => ({
          ...row,
          mode: row.mode as PracticeMode,
          finishedAt: row.finishedAt as Date,
        })) satisfies StoredPracticeSummary[],
      };
    },

    /** Saves a checked run with its code */
    async addRun(
      userId: string,
      sessionId: string,
      run: NewRun,
    ): Promise<RunResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, sessionId);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (session.kind !== "coding") return { kind: "not_coding" };
        const [saved] = await tx
          .select({ runs: count() })
          .from(practiceRuns)
          .where(eq(practiceRuns.sessionId, sessionId));
        if ((saved?.runs ?? 0) >= limits.maxRuns) return { kind: "full" };
        const passed = run.tests.filter((t) => t.status === "pass").length;
        const [row] = await tx
          .insert(practiceRuns)
          .values({ ...run, sessionId, passed, total: run.tests.length })
          .returning(RUN_COLUMNS);
        const { sessionId: _session, ...stored } = row as typeof row & object;
        return {
          kind: "saved",
          run: {
            ...stored,
            language: stored.language as StoredRun["language"],
            status: stored.status as RunStatus,
          },
        };
      });
    },

    /** Locks a rehearsal answer, which counts only up to the deadline and its grace */
    async lock(
      userId: string,
      id: string,
      answer: string,
      now: Date,
    ): Promise<LockResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (session.mode !== "rehearsal" || !session.endsAt)
          return { kind: "not_rehearsal" };
        if (session.lockedAt)
          return { kind: "locked", session: await detailsOf(tx, session) };
        const late =
          now.getTime() > session.endsAt.getTime() + limits.deadlineGraceMs;
        const [row] = await tx
          .update(practiceSessions)
          .set(
            late
              ? { lockedAt: session.endsAt }
              : { lockedAt: lesserOf(now, session.endsAt), answer },
          )
          .where(eq(practiceSessions.id, id))
          .returning();
        return {
          kind: late ? "too_late" : "locked",
          session: await detailsOf(tx, row as SessionRow),
        };
      });
    },

    /** Adds time in use to an open session, up to a day in all */
    async addTime(
      userId: string,
      sessionId: string,
      part: TimePart,
      now: Date,
    ): Promise<TimeResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, sessionId);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        const counted = await timeOf(tx, sessionId);
        const seconds = Math.min(part.seconds, MAX_ACTIVE_SECONDS - counted);
        if (seconds <= 0) return { kind: "saved", activeSeconds: counted };
        const [added] = await tx
          .insert(practiceTime)
          .values({ id: part.id, sessionId, userId, seconds, savedAt: now })
          .onConflictDoNothing()
          .returning({ seconds: practiceTime.seconds });
        return {
          kind: "saved",
          activeSeconds: counted + (added?.seconds ?? 0),
        };
      });
    },

    /** The exercise's open transfer check, if it has one */
    async openCheck(
      userId: string,
      trackId: string,
      exerciseId: string,
    ): Promise<ScheduledCheck | null> {
      const [row] = await db
        .select(CHECK_COLUMNS)
        .from(transferChecks)
        .where(
          and(
            eq(transferChecks.userId, userId),
            eq(transferChecks.trackId, trackId),
            eq(transferChecks.exerciseId, exerciseId),
            isNull(transferChecks.doneAt),
          ),
        );
      return scheduled(row);
    },

    /** Open transfer checks due on or before the learner's day, oldest first */
    async dueChecks(userId: string, today: string): Promise<DueCheck[]> {
      const rows = await db
        .select({
          ...CHECK_COLUMNS,
          forExerciseId: practiceSessions.exerciseId,
        })
        .from(transferChecks)
        .innerJoin(
          practiceSessions,
          eq(practiceSessions.id, transferChecks.fromSessionId),
        )
        .where(
          and(
            eq(transferChecks.userId, userId),
            isNull(transferChecks.doneAt),
            lte(transferChecks.dueOn, today),
          ),
        )
        .orderBy(asc(transferChecks.dueOn), asc(transferChecks.createdAt));
      return rows.map(({ fromSessionId: _from, ...row }) => row);
    },

    /** Practice time in use saved since a moment, across every session */
    async timeSince(userId: string, since: Date): Promise<number> {
      const [row] = await db
        .select({
          seconds: sql<number>`coalesce(sum(${practiceTime.seconds}), 0)::int`,
        })
        .from(practiceTime)
        .where(
          and(
            eq(practiceTime.userId, userId),
            gte(practiceTime.savedAt, since),
          ),
        );
      return row?.seconds ?? 0;
    },

    /**
     * Saves the scores and debrief, after which the session can't change.
     * Finishing a transfer check completes it, and any other session sets the
     * next one unless that exercise already has one open.
     */
    async finish(
      userId: string,
      id: string,
      input: FinishInput,
      now: Date,
      next?: ScheduledCheck | null,
    ): Promise<FinishResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (session.mode === "rehearsal" && !session.lockedAt)
          return { kind: "not_locked" };
        // The finish carries the time since the last save, so it tops up the parts
        const counted = await timeOf(tx, id);
        const active = Math.min(
          Math.max(input.activeSeconds ?? 0, counted),
          MAX_ACTIVE_SECONDS,
        );
        if (active > counted) {
          await tx.insert(practiceTime).values({
            id: randomUUID(),
            sessionId: id,
            userId,
            seconds: active - counted,
            savedAt: now,
          });
        }
        const scores = Object.entries(input.scores);
        if (scores.length > 0) {
          await tx.insert(practiceScores).values(
            scores.map(([criterionId, level]) => ({
              sessionId: id,
              criterionId,
              level,
            })),
          );
        }
        const [row] = await tx
          .update(practiceSessions)
          .set({
            ...(session.mode === "practice" && {
              answer: input.answer ?? null,
            }),
            total: input.total,
            max: input.max,
            passed: input.passed,
            cause: input.cause ?? null,
            lesson: input.lesson?.trim() || null,
            lookedUp: input.lookedUp ?? null,
            explained: input.explained ?? null,
            activeSeconds:
              input.activeSeconds === undefined && active === 0 ? null : active,
            firstPassSeconds: input.firstPassSeconds ?? null,
            finishedAt: now,
          })
          .where(eq(practiceSessions.id, id))
          .returning();
        const [checking] = await tx
          .update(transferChecks)
          .set({ doneAt: now })
          .where(
            and(
              eq(transferChecks.checkSessionId, id),
              isNull(transferChecks.doneAt),
            ),
          )
          .returning({ id: transferChecks.id });
        if (!checking && next) {
          await tx
            .insert(transferChecks)
            .values({ ...next, userId, fromSessionId: id })
            .onConflictDoNothing();
        }
        return {
          kind: "finished",
          session: await detailsOf(tx, row as SessionRow),
        };
      });
    },
  };
}

export type PracticeStore = ReturnType<typeof createPracticeStore>;
