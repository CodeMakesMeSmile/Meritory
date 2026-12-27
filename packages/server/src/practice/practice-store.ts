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
  max,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import {
  mistakes,
  practiceRuns,
  practiceScores,
  practiceSessions,
  practiceTime,
  transferChecks,
} from "../db/schema.ts";
import { awardFinished, awardRevision } from "../marks/mark-store.ts";
import {
  closeUncheckable,
  dueForCheck,
  type MistakeTurn,
  settleMistake,
} from "./mistake-store.ts";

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
  /** Served by mixed practice, false unless set */
  mixed?: boolean;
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
  /** When this session is a transfer check, the exercise it's for */
  checkFor: string | null;
  /** Or the card, for a card's mistake */
  checkForCard: string | null;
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

/** A finished session, as evidence for its exercise's skills and for Progress */
export interface FinishedPractice {
  trackId: string;
  chapterId: string;
  exerciseId: string;
  kind: PracticeKind;
  mode: PracticeMode;
  mixed: boolean;
  rubricId: string;
  /** The rehearsal deadline, null for untimed practice */
  endsAt: Date | null;
  /** When a rehearsal answer locked */
  lockedAt: Date | null;
  finishedAt: Date;
  total: number | null;
  max: number | null;
  /** Null when the rubric changed during the session */
  passed: boolean | null;
  lookedUp: boolean | null;
  /** Whether the last run passed every test, always false for design */
  testsPassed: boolean;
  transferCheck: boolean;
}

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
  /** The runs the scores were worked out from, so a run saved since is noticed */
  runs?: number;
}

export type StartResult =
  | { kind: "started" | "resumed"; session: StoredPracticeSession }
  | { kind: "id_reused" };

type Closed = { kind: "not_found" } | { kind: "already_finished" };

export type RunResult =
  /** Marked when the run earned a revision mark */
  | { kind: "saved"; run: StoredRun; marked: boolean }
  | Closed
  | { kind: "not_coding" | "rehearsal" }
  | { kind: "full" };

export type DraftResult =
  | { kind: "saved" | "locked" | "too_late" }
  | Closed
  | { kind: "not_rehearsal" | "coding" };

export type LockResult =
  | { kind: "locked" | "too_late"; session: StoredPracticeSession }
  | Closed
  | { kind: "not_rehearsal" | "coding" };

/** A coding rehearsal's approach and code, kept together as JSON in the session's answer */
export interface RehearsalWork {
  /** Empty when the clock ran out before the editor opened */
  plan: string;
  cost: string;
  language?: StoredRun["language"];
  code?: string;
}

export interface RehearsalCode {
  language: StoredRun["language"];
  code: string;
}

type NotCodingRehearsal = { kind: "not_coding_rehearsal" };

export type ApproachResult =
  | { kind: "saved"; session: StoredPracticeSession }
  | Closed
  | NotCodingRehearsal
  | { kind: "locked" | "too_late" | "already_given" };

export type CodeDraftResult =
  | { kind: "saved" | "locked" | "too_late" | "no_approach" | "too_long" }
  | Closed
  | NotCodingRehearsal;

export type CodeLockResult =
  /** With the code that locked, which is the last one kept in time when the lock came late */
  | { kind: "locked"; session: StoredPracticeSession; code: RehearsalCode }
  | Closed
  | NotCodingRehearsal
  | { kind: "too_long" | "no_approach" };

export type HiddenRunResult =
  | { kind: "saved" | "already_ran"; run: StoredRun }
  | Closed
  | { kind: "not_locked" };

/** The most the answer column holds */
const MAX_STORED_ANSWER = 20000;

const LANGUAGES: readonly string[] = ["typescript", "python"];

/** Reads what a coding rehearsal kept in its answer, or nothing when it kept none */
export function rehearsalWork(answer: string | null): RehearsalWork | null {
  if (answer === null) return null;
  try {
    const value: unknown = JSON.parse(answer);
    if (typeof value !== "object" || value === null) return null;
    const { plan, cost, language, code } = value as Record<string, unknown>;
    if (typeof plan !== "string" || typeof cost !== "string") return null;
    return {
      plan,
      cost,
      ...(typeof language === "string" && LANGUAGES.includes(language)
        ? { language: language as StoredRun["language"] }
        : {}),
      ...(typeof code === "string" ? { code } : {}),
    };
  } catch {
    return null;
  }
}

const isCodingRehearsal = (
  session: SessionRow,
): session is SessionRow & { endsAt: Date } =>
  session.kind === "coding" &&
  session.mode === "rehearsal" &&
  session.endsAt !== null;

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
  | { kind: "not_locked" | "run_added" };

export interface PracticeLimits {
  /** Saved runs in one session */
  maxRuns: number;
  /** How long after the deadline a rehearsal answer still counts */
  deadlineGraceMs: number;
  /** Finished sessions in a list */
  listed: number;
}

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

type RunRow = Omit<StoredRun, "language" | "status"> & {
  sessionId: string;
  language: string;
  status: string;
};

function storedRun({ sessionId: _session, ...run }: RunRow): StoredRun {
  return {
    ...run,
    language: run.language as StoredRun["language"],
    status: run.status as RunStatus,
  };
}

/** Adds each session's scores and runs, leaving the code of each run in the database */
async function withDetails(
  db: Reader,
  rows: SessionRow[],
): Promise<StoredPracticeSession[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const mistakeIds = rows.flatMap((row) => row.mistakeId ?? []);
  const [scores, runs, checking, set, missed] = await Promise.all([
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
    db
      .select({
        id: mistakes.id,
        exerciseId: mistakes.exerciseId,
        cardId: mistakes.cardId,
      })
      .from(mistakes)
      .where(inArray(mistakes.id, mistakeIds)),
  ]);
  return rows.map(({ userId: _user, updatedAt: _at, ...row }) => ({
    ...row,
    kind: row.kind as PracticeKind,
    mode: row.mode as PracticeMode,
    scores: Object.fromEntries(
      scores
        .filter((score) => score.sessionId === row.id)
        .map((score) => [score.criterionId, score.level]),
    ),
    runs: runs.filter((run) => run.sessionId === row.id).map(storedRun),
    checkFor:
      missed.find((mistake) => mistake.id === row.mistakeId)?.exerciseId ??
      checking.find((check) => check.sessionId === row.id)?.exerciseId ??
      null,
    checkForCard:
      missed.find((mistake) => mistake.id === row.mistakeId)?.cardId ?? null,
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
      "userId" | "trackId" | "exerciseId" | "mode" | "mixed"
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
          eq(practiceSessions.mixed, input.mixed ?? false),
          isNull(practiceSessions.finishedAt),
        ),
      );
    return row;
  }

  /**
   * Makes a session the exercise's open transfer check, once the check is due.
   * A coding rehearsal never is one, so the check waits for a practice session.
   */
  async function attachCheck(
    writer: Reader,
    input: Pick<NewPracticeSession, "userId" | "trackId" | "exerciseId">,
    session: SessionRow,
    today: string,
    mistakeId?: string,
  ): Promise<SessionRow> {
    if (session.kind === "coding" && session.mode === "rehearsal")
      return session;
    const checked =
      mistakeId && (await dueForCheck(writer, input.userId, mistakeId, today));
    if (checked) {
      await writer
        .update(practiceSessions)
        .set({ mistakeId: checked })
        .where(eq(practiceSessions.id, session.id));
    }
    await writer
      .update(transferChecks)
      .set({ checkSessionId: session.id })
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
    return checked ? { ...session, mistakeId: checked } : session;
  }

  /** The learner's finished sessions with their last run, newest first */
  async function finishedSessions(
    userId: string,
    inTrack?: SQL,
  ): Promise<FinishedPractice[]> {
    const lastRun = db
      .select({ status: practiceRuns.status })
      .from(practiceRuns)
      .where(eq(practiceRuns.sessionId, practiceSessions.id))
      .orderBy(desc(practiceRuns.ranAt))
      .limit(1)
      .as("last_run");
    const rows = await db
      .select({
        trackId: practiceSessions.trackId,
        chapterId: practiceSessions.chapterId,
        exerciseId: practiceSessions.exerciseId,
        kind: practiceSessions.kind,
        mode: practiceSessions.mode,
        mixed: practiceSessions.mixed,
        rubricId: practiceSessions.rubricId,
        endsAt: practiceSessions.endsAt,
        lockedAt: practiceSessions.lockedAt,
        finishedAt: practiceSessions.finishedAt,
        total: practiceSessions.total,
        max: practiceSessions.max,
        passed: practiceSessions.passed,
        lookedUp: practiceSessions.lookedUp,
        lastRun: lastRun.status,
        checkId: transferChecks.id,
        mistakeId: practiceSessions.mistakeId,
      })
      .from(practiceSessions)
      .leftJoinLateral(lastRun, sql`true`)
      .leftJoin(
        transferChecks,
        eq(transferChecks.checkSessionId, practiceSessions.id),
      )
      .where(
        and(
          eq(practiceSessions.userId, userId),
          inTrack,
          isNotNull(practiceSessions.finishedAt),
        ),
      )
      .orderBy(desc(practiceSessions.finishedAt));
    return rows.map(({ lastRun, checkId, mistakeId, ...row }) => ({
      ...row,
      kind: row.kind as PracticeKind,
      mode: row.mode as PracticeMode,
      finishedAt: row.finishedAt as Date,
      testsPassed: lastRun === "pass",
      transferCheck: checkId !== null || mistakeId !== null,
    }));
  }

  return {
    /**
     * Starts a session, or hands back the open one for this exercise and mode.
     * A session started or picked up again on or after a transfer check's day is that check,
     * and the check for the mistake given when that one is due. A coding rehearsal is neither.
     */
    async start(
      input: NewPracticeSession,
      today?: string,
      mistakeId?: string,
    ): Promise<StartResult> {
      const open = await openSession(db, input);
      if (open) {
        // Opened before the check's day and picked up on it, so it's the check
        const row = today
          ? await attachCheck(db, input, open, today, mistakeId)
          : open;
        return { kind: "resumed", session: await detailsOf(db, row) };
      }
      // Together, so a session can't be left without the check it should be
      const made = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(practiceSessions)
          .values(input)
          .onConflictDoNothing()
          .returning();
        return row && today
          ? attachCheck(tx, input, row, today, mistakeId)
          : row;
      });
      if (made) return { kind: "started", session: await detailsOf(db, made) };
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

    /** Changes whenever a session in the track finishes, since a finished one can't change */
    async finishedStamp(userId: string, trackId: string): Promise<string> {
      const [row] = await db
        .select({ rows: count(), latest: max(practiceSessions.finishedAt) })
        .from(practiceSessions)
        .where(
          and(
            eq(practiceSessions.userId, userId),
            eq(practiceSessions.trackId, trackId),
            isNotNull(practiceSessions.finishedAt),
          ),
        );
      return `${row?.rows ?? 0}:${row?.latest?.getTime() ?? 0}`;
    },

    /** Every finished session in a track, newest first */
    finishedIn(userId: string, trackId: string): Promise<FinishedPractice[]> {
      return finishedSessions(userId, eq(practiceSessions.trackId, trackId));
    },

    /** The open mixed practice sessions, newest first */
    async openMixed(userId: string): Promise<StoredPracticeSession[]> {
      const rows = await db
        .select()
        .from(practiceSessions)
        .where(
          and(
            eq(practiceSessions.userId, userId),
            eq(practiceSessions.mixed, true),
            isNull(practiceSessions.finishedAt),
          ),
        )
        .orderBy(desc(practiceSessions.startedAt));
      return withDetails(db, rows);
    },

    /** Every finished session in every track, newest first */
    finished(userId: string): Promise<FinishedPractice[]> {
      return finishedSessions(userId);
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
        // A rehearsal's tests run once, from its lock
        if (session.mode === "rehearsal") return { kind: "rehearsal" };
        const [saved] = await tx
          .select({ runs: count() })
          .from(practiceRuns)
          .where(eq(practiceRuns.sessionId, sessionId));
        if ((saved?.runs ?? 0) >= limits.maxRuns) return { kind: "full" };
        const passed = run.tests.filter((t) => t.status === "pass").length;
        const [best] = await tx
          .select({ passed: max(practiceRuns.passed) })
          .from(practiceRuns)
          .where(eq(practiceRuns.sessionId, sessionId));
        const [row] = await tx
          .insert(practiceRuns)
          .values({ ...run, sessionId, passed, total: run.tests.length })
          .returning(RUN_COLUMNS);
        const stored = storedRun(row as RunRow);
        // Only a revision can rise, so the session's first run earns nothing
        const before = best?.passed ?? null;
        const marked =
          before !== null &&
          passed > before &&
          (await awardRevision(tx, session, stored.id, stored.ranAt));
        return { kind: "saved", marked, run: stored };
      });
    },

    /** The open rehearsal on an exercise, and whether its clock is still running */
    async openRehearsal(
      userId: string,
      trackId: string,
      exerciseId: string,
      now: Date,
    ): Promise<{ id: string; running: boolean } | null> {
      const row = await openSession(db, {
        userId,
        trackId,
        exerciseId,
        mode: "rehearsal",
      });
      if (!row?.endsAt) return null;
      return {
        id: row.id,
        running:
          row.lockedAt === null &&
          now.getTime() <= row.endsAt.getTime() + limits.deadlineGraceMs,
      };
    },

    /** Keeps a coding rehearsal's plan and cost, once, which opens its editor */
    async saveApproach(
      userId: string,
      id: string,
      approach: { plan: string; cost: string },
      now: Date,
    ): Promise<ApproachResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (!isCodingRehearsal(session))
          return { kind: "not_coding_rehearsal" };
        const plan = approach.plan.trim();
        const cost = approach.cost.trim();
        const work = rehearsalWork(session.answer);
        if (work?.plan) {
          // A retry of the save that opened the editor gets the same answer
          return work.plan === plan && work.cost === cost
            ? { kind: "saved", session: await detailsOf(tx, session) }
            : { kind: "already_given" };
        }
        if (session.lockedAt) return { kind: "locked" };
        if (now.getTime() > session.endsAt.getTime() + limits.deadlineGraceMs)
          return { kind: "too_late" };
        const [row] = await tx
          .update(practiceSessions)
          .set({ answer: JSON.stringify({ plan, cost }) })
          .where(eq(practiceSessions.id, id))
          .returning();
        return {
          kind: "saved",
          session: await detailsOf(tx, row as SessionRow),
        };
      });
    },

    /** Keeps a coding rehearsal's code as written so far, so a late lock still has it */
    async saveCodeDraft(
      userId: string,
      id: string,
      sent: RehearsalCode,
      now: Date,
    ): Promise<CodeDraftResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (!isCodingRehearsal(session))
          return { kind: "not_coding_rehearsal" };
        if (session.lockedAt) return { kind: "locked" };
        if (now.getTime() > session.endsAt.getTime() + limits.deadlineGraceMs)
          return { kind: "too_late" };
        const work = rehearsalWork(session.answer);
        if (!work?.plan) return { kind: "no_approach" };
        const answer = JSON.stringify({ ...work, ...sent });
        if (answer.length > MAX_STORED_ANSWER) return { kind: "too_long" };
        await tx
          .update(practiceSessions)
          .set({ answer })
          .where(eq(practiceSessions.id, id));
        return { kind: "saved" };
      });
    },

    /**
     * Locks a coding rehearsal's code, which counts only up to the deadline
     * and its grace, and only once the approach is in. Before the deadline a
     * lock with no approach is refused, and from then on it locks with no code.
     * Its tests run on what this keeps, never on anything sent later.
     */
    async lockCode(
      userId: string,
      id: string,
      sent: RehearsalCode,
      now: Date,
    ): Promise<CodeLockResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (!isCodingRehearsal(session))
          return { kind: "not_coding_rehearsal" };
        const work = rehearsalWork(session.answer);
        if (session.lockedAt) {
          return {
            kind: "locked",
            session: await detailsOf(tx, session),
            code: {
              language: work?.language ?? sent.language,
              code: work?.code ?? "",
            },
          };
        }
        // With time left the approach can still come, so nothing locks without it
        if (!work?.plan && now.getTime() < session.endsAt.getTime())
          return { kind: "no_approach" };
        const late =
          now.getTime() > session.endsAt.getTime() + limits.deadlineGraceMs;
        const drafted = {
          language: work?.language ?? sent.language,
          code: work?.code ?? "",
        };
        // A late lock keeps the last draft, and no approach means no code yet
        const code = !work?.plan
          ? { language: sent.language, code: "" }
          : late
            ? drafted
            : sent;
        const answer = JSON.stringify({
          plan: work?.plan ?? "",
          cost: work?.cost ?? "",
          ...code,
        });
        if (answer.length > MAX_STORED_ANSWER) return { kind: "too_long" };
        const [row] = await tx
          .update(practiceSessions)
          .set({
            lockedAt: late ? session.endsAt : lesserOf(now, session.endsAt),
            answer,
          })
          .where(eq(practiceSessions.id, id))
          .returning();
        return {
          kind: "locked",
          session: await detailsOf(tx, row as SessionRow),
          code,
        };
      });
    },

    /** Saves a locked rehearsal's one run, which earns no marks */
    async addHiddenRun(
      userId: string,
      sessionId: string,
      run: NewRun,
    ): Promise<HiddenRunResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, sessionId);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (!isCodingRehearsal(session) || !session.lockedAt)
          return { kind: "not_locked" };
        const [earlier] = await tx
          .select(RUN_COLUMNS)
          .from(practiceRuns)
          .where(eq(practiceRuns.sessionId, sessionId))
          .limit(1);
        if (earlier) return { kind: "already_ran", run: storedRun(earlier) };
        const passed = run.tests.filter((t) => t.status === "pass").length;
        const [row] = await tx
          .insert(practiceRuns)
          .values({ ...run, sessionId, passed, total: run.tests.length })
          .returning(RUN_COLUMNS);
        return { kind: "saved", run: storedRun(row as RunRow) };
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
        if (session.kind === "coding") return { kind: "coding" };
        if (session.lockedAt)
          return { kind: "locked", session: await detailsOf(tx, session) };
        const late =
          now.getTime() > session.endsAt.getTime() + limits.deadlineGraceMs;
        // A late lock keeps the last draft, which was saved inside the time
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
          kind: late && session.answer === null ? "too_late" : "locked",
          session: await detailsOf(tx, row as SessionRow),
        };
      });
    },

    /** Keeps a rehearsal answer as written so far, so a late lock still has it */
    async saveDraft(
      userId: string,
      id: string,
      answer: string,
      now: Date,
    ): Promise<DraftResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (session.mode !== "rehearsal" || !session.endsAt)
          return { kind: "not_rehearsal" };
        if (session.kind === "coding") return { kind: "coding" };
        if (session.lockedAt) return { kind: "locked" };
        if (now.getTime() > session.endsAt.getTime() + limits.deadlineGraceMs)
          return { kind: "too_late" };
        await tx
          .update(practiceSessions)
          .set({ answer })
          .where(eq(practiceSessions.id, id));
        return { kind: "saved" };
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
     * next one unless that exercise already has one open. A session that a
     * mistake has in hand sets no check.
     */
    async finish(
      userId: string,
      id: string,
      input: FinishInput,
      now: Date,
      next: ScheduledCheck | null,
      turn: MistakeTurn,
    ): Promise<FinishResult> {
      return db.transaction(async (tx) => {
        const session = await ownSessionForUpdate(tx, userId, id);
        if (!session) return { kind: "not_found" };
        if (session.finishedAt) return { kind: "already_finished" };
        if (session.mode === "rehearsal" && !session.lockedAt)
          return { kind: "not_locked" };
        if (input.runs !== undefined) {
          const [saved] = await tx
            .select({ runs: count() })
            .from(practiceRuns)
            .where(eq(practiceRuns.sessionId, id));
          // A run that saved after the scores were worked out would be the last run
          if ((saved?.runs ?? 0) !== input.runs) return { kind: "run_added" };
        }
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
        const inHand = await settleMistake(
          tx,
          row as SessionRow,
          turn.today,
          now,
        );
        await closeUncheckable(tx, userId, turn.uncheckable, now);
        await awardFinished(tx, row as SessionRow, turn.today, now);
        if (!checking && !inHand && next) {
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
