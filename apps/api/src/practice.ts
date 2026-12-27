import rateLimit from "@fastify/rate-limit";
import { scoreResult, selfCriteria, testScores } from "@meritory/content/score";
import {
  ApproachBody,
  CODE_ERRORS,
  CODING_REHEARSAL_MINUTES,
  CodingRehearsalQuery,
  CodingRehearsalResponse,
  type ErrorResponse,
  FinishPracticeBody,
  LockPracticeBody,
  MixedPracticeResponse,
  PRACTICE_ERRORS,
  PracticeListQuery,
  PracticeListResponse,
  PracticeParams,
  PracticeSession,
  PracticeTimeBody,
  PracticeTimeResponse,
  parseRecord,
  type RehearsalBlock,
  RehearsalCodeBody,
  recordGaps,
  StartPracticeBody,
  TransferChecksResponse,
} from "@meritory/contracts";
import { addDays, isKnowledgeGap, TRANSFER_DAYS } from "@meritory/learning";
import {
  type FinishedPractice,
  type MistakeStore,
  type PracticeStore,
  rehearsalWork,
  type ScheduledCheck,
  type StoredMistake,
  type StoredPracticeSession,
  type StoredRun,
} from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  briefPaused,
  type ExerciseKey,
  findExercise,
  type ServedChapter,
  type ServedExercise,
} from "./content.ts";
import {
  dueMistakeChecks,
  leftUncheckable,
  missedTitle,
  setByMiss,
} from "./mistakes.ts";
import { mixedPool, pickMixed } from "./mixed.ts";
import type { CurrentSession } from "./session.ts";
import type { View } from "./view.ts";

export interface PracticeDependencies {
  store: PracticeStore;
  mistakes: MistakeStore;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
  /** The learner's own calendar day, as YYYY-MM-DD */
  today: (userId: string) => Promise<string>;
  /** Raises a track's rank and awards stamps after its evidence changes */
  afterCheck: (userId: string, trackId: string) => Promise<void>;
  /** Whether a code runner is set up, which a coding rehearsal needs to finish */
  hasRunner: boolean;
}

/** What reading practice needs, which Today shares */
type PracticeReads = Omit<PracticeDependencies, "afterCheck" | "hasRunner">;

/** Requests each user may make in a minute */
export const PRACTICE_LIMITS = {
  starts: 20,
  reads: 60,
  changes: 20,
  // Sent every few seconds while a rehearsal answer changes
  drafts: 30,
  // Saved each time the page hides, which can be often
  times: 60,
} as const;

/** An answer of 20,000 characters can take up to 80 KB as UTF-8 */
const ANSWER_BODY_LIMIT = 96 * 1024;

/** Rehearsal code of 12,000 characters can take up to 48 KB as UTF-8 */
const CODE_BODY_LIMIT = 64 * 1024;

const NOT_FOUND: ErrorResponse = {
  code: "not_found",
  message: "That practice session doesn't exist.",
};

const FINISHED: ErrorResponse = {
  code: PRACTICE_ERRORS.finished,
  message: "This session is finished, so it can't change. Start a new one.",
};

const CODING_REHEARSAL: ErrorResponse = {
  code: PRACTICE_ERRORS.codingRehearsal,
  message: "A coding rehearsal locks when its code is submitted.",
};

export const NOT_CODING_REHEARSAL: ErrorResponse = {
  code: PRACTICE_ERRORS.notCodingRehearsal,
  message: "Only a coding rehearsal has an approach and hidden tests.",
};

export const REHEARSAL_CODE_TOO_LONG: ErrorResponse = {
  code: CODE_ERRORS.codeTooLarge,
  message:
    "Your code and approach together are too long to keep. Shorten the code, then try again.",
};

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

const iso = (date: Date | null) => (date ? date.toISOString() : null);

export function runJson(run: StoredRun) {
  return { ...run, ranAt: run.ranAt.toISOString() };
}

/** A coding rehearsal's approach and code, read from where its answer keeps them */
function workJson(session: StoredPracticeSession) {
  const timedCoding = session.kind === "coding" && session.mode === "rehearsal";
  const work = timedCoding ? rehearsalWork(session.answer) : null;
  return {
    answer: timedCoding ? null : session.answer,
    approach: work?.plan ? { plan: work.plan, cost: work.cost } : null,
    code:
      work?.language && work.code !== undefined
        ? { language: work.language, text: work.code }
        : null,
  };
}

function sessionJson(
  session: StoredPracticeSession,
): Omit<PracticeSession, "checkFor" | "nextCheck" | "ifMissed"> {
  return {
    id: session.id,
    trackId: session.trackId,
    chapterId: session.chapterId,
    exerciseId: session.exerciseId,
    exerciseVersion: session.exerciseVersion,
    rubricVersion: session.rubricVersion,
    mode: session.mode,
    mixed: session.mixed,
    startedAt: session.startedAt.toISOString(),
    endsAt: iso(session.endsAt),
    lockedAt: iso(session.lockedAt),
    finishedAt: iso(session.finishedAt),
    ...workJson(session),
    scores: session.scores,
    total: session.total,
    max: session.max,
    passed: session.passed,
    cause: session.cause,
    lesson: session.lesson,
    lookedUp: session.lookedUp,
    explained: session.explained,
    runs: session.runs.map(runJson),
  };
}

/** The sibling to check, or nothing when it isn't in the content */
function siblingOf(chapters: ServedChapter[], key: ExerciseKey) {
  const exercise = findExercise(chapters, key);
  if (!exercise) return undefined;
  return findExercise(chapters, { ...key, exerciseId: exercise.sibling });
}

/**
 * The result from the rubric the session started on, with the criteria tests
 * score set from the last run. When the rubric has changed since, the server
 * no longer has it, so the scores are kept as given and there's no pass mark.
 */
function resultOf(
  exercise: ServedExercise | undefined,
  session: StoredPracticeSession,
  given: Record<string, number>,
) {
  if (exercise && exercise.rubric.version === session.rubricVersion) {
    const ids = selfCriteria(exercise.rubric).map((c) => c.id);
    const keys = Object.keys(given);
    if (keys.length !== ids.length || !ids.every((id) => keys.includes(id))) {
      return null;
    }
    const scores = {
      ...given,
      ...testScores(exercise.rubric, session.runs.at(-1)),
    };
    const result = scoreResult(exercise.rubric, exercise.requires, scores);
    return {
      scores,
      total: result.total,
      max: result.max,
      passed: result.passed,
    };
  }
  const levels = Object.values(given);
  return {
    scores: given,
    total: levels.reduce((sum, level) => sum + level, 0),
    max: levels.length * 4,
    passed: null,
  };
}

/** The session with what it means for transfer checks and mistakes */
async function described(
  deps: PracticeReads,
  userId: string,
  session: StoredPracticeSession,
): Promise<PracticeSession> {
  const { mistakes, chapters } = deps;
  const open = session.finishedAt ? [] : await mistakes.open(userId);
  const json = {
    ...sessionJson(session),
    ifMissed: session.finishedAt
      ? null
      : await setByMiss(
          mistakes,
          chapters,
          userId,
          session,
          open,
          await deps.today(userId),
        ),
  };
  const titled = (check: ScheduledCheck) => {
    const exercise = findExercise(deps.chapters, check);
    return exercise ? { ...check, title: exercise.title } : null;
  };
  if (session.checkFor || session.checkForCard) {
    const original = {
      trackId: session.trackId,
      chapterId: session.chapterId,
      exerciseId: session.checkFor,
      cardId: session.checkForCard,
    };
    const title = missedTitle(deps.chapters, original);
    return {
      ...json,
      checkFor: title === undefined ? null : { ...original, title },
      nextCheck: null,
    };
  }
  if (session.setCheck) {
    return { ...json, checkFor: null, nextCheck: titled(session.setCheck) };
  }
  const sibling = siblingOf(deps.chapters, session);
  if (!sibling) return { ...json, checkFor: null, nextCheck: null };
  const waiting = await deps.store.openCheck(
    userId,
    session.trackId,
    sibling.id,
  );
  if (waiting) return { ...json, checkFor: null, nextCheck: titled(waiting) };
  // A finish sets no check while the exercise has an open mistake
  if (session.finishedAt || hasMistake(open, session)) {
    return { ...json, checkFor: null, nextCheck: null };
  }
  return {
    ...json,
    checkFor: null,
    nextCheck: titled(await nextCheckFor(deps, userId, session)),
  };
}

const hasMistake = (
  open: StoredMistake[],
  { trackId, exerciseId }: ExerciseKey,
) =>
  open.some(
    (mistake) =>
      mistake.trackId === trackId && mistake.exerciseId === exerciseId,
  );

/** Every transfer check due today, set by a Debrief or by a mistake */
/** A transfer check that's due, with what it's for while the content still has it */
interface TitledCheck extends ScheduledCheck {
  id: string;
  forTitle: string | undefined;
}

async function checksDue(
  {
    store,
    mistakes,
    chapters,
  }: Pick<PracticeReads, "store" | "mistakes" | "chapters">,
  userId: string,
  today: string,
): Promise<TitledCheck[]> {
  const [set, forMistakes] = await Promise.all([
    store.dueChecks(userId, today),
    dueMistakeChecks(mistakes, chapters, userId, today),
  ]);
  const checks = forMistakes.map(({ mistake, exercise }) => ({
    id: mistake.id,
    trackId: mistake.trackId,
    chapterId: mistake.chapterId,
    exerciseId: exercise.id,
    dueOn: mistake.dueOn,
    forTitle: missedTitle(chapters, mistake),
  }));
  // One session does both when a Debrief and a mistake wait on the same exercise
  const others = set
    .filter(
      (check) =>
        !checks.some(
          ({ trackId, exerciseId }) =>
            trackId === check.trackId && exerciseId === check.exerciseId,
        ),
    )
    .map(({ forExerciseId, ...check }) => ({
      ...check,
      forTitle: missedTitle(chapters, { ...check, exerciseId: forExerciseId }),
    }));
  return [...others, ...checks].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

// Later than any day a check can be set for
const ANY_DAY = "9999-12-31";

/** The exercise each open check waits on, whether or not its day has come */
export async function checkedExercises(
  deps: Pick<PracticeReads, "store" | "mistakes" | "chapters">,
  userId: string,
): Promise<ExerciseKey[]> {
  const open = await checksDue(deps, userId, ANY_DAY);
  return open.map(({ trackId, chapterId, exerciseId }) => ({
    trackId,
    chapterId,
    exerciseId,
  }));
}

/** Transfer checks due on or before the learner's day, whose exercises are still in the content */
export async function transferChecks(
  deps: PracticeReads,
  userId: string,
): Promise<TransferChecksResponse> {
  const due = await checksDue(deps, userId, await deps.today(userId));
  // A check whose exercise left the content can't be done, so it's left out
  const checks = due.flatMap((check) => {
    const exercise = findExercise(deps.chapters, check);
    if (!exercise || check.forTitle === undefined) return [];
    return [
      {
        id: check.id,
        trackId: check.trackId,
        chapterId: check.chapterId,
        exerciseId: check.exerciseId,
        title: exercise.title,
        kind: exercise.kind,
        forTitle: check.forTitle,
        dueOn: check.dueOn,
      },
    ];
  });
  return { checks } satisfies TransferChecksResponse;
}

/** The exercise mixed practice serves next, and how many patterns it mixes */
export async function mixedPractice(
  deps: Pick<PracticeDependencies, "store" | "chapters" | "now">,
  userId: string,
): Promise<MixedPracticeResponse> {
  const [finished, open] = await Promise.all([
    deps.store.finished(userId),
    deps.store.openMixed(userId),
  ]);
  return {
    pick: pickMixed(deps.chapters, finished, open, deps.now()),
    patterns: mixedPool(deps.chapters, finished).length,
  };
}

/**
 * Why a coding rehearsal can't start here. It's for a problem the learner
 * hasn't solved, from a chapter they've finished a session in.
 */
export function rehearsalBlock(
  finished: readonly Pick<
    FinishedPractice,
    "trackId" | "chapterId" | "exerciseId" | "passed"
  >[],
  { trackId, chapterId, exerciseId }: ExerciseKey,
): RehearsalBlock | null {
  const inTrack = finished.filter((session) => session.trackId === trackId);
  if (
    inTrack.some(
      (session) => session.exerciseId === exerciseId && session.passed === true,
    )
  ) {
    return "solved";
  }
  return inTrack.some((session) => session.chapterId === chapterId)
    ? null
    : "chapter-not-practised";
}

const BLOCKED: Record<RehearsalBlock, string> = {
  solved:
    "You've already passed this one. A rehearsal is for a problem you haven't solved.",
  "chapter-not-practised":
    "Finish a practice session in this chapter first. Then its problems open for rehearsal.",
  "runner-offline":
    "The code runner isn't running, and a rehearsal needs it for its hidden tests. Start it in Ubuntu, then try again.",
};

/** Why a new coding rehearsal can't start, with the learner's own reasons first */
async function startBlock(
  deps: Pick<PracticeDependencies, "store" | "hasRunner">,
  userId: string,
  key: ExerciseKey,
): Promise<RehearsalBlock | null> {
  const own = rehearsalBlock(await deps.store.finished(userId), key);
  // Without a runner the hidden tests never run, and the rehearsal could never finish
  return own ?? (deps.hasRunner ? null : "runner-offline");
}

/** The check a finish today would set */
async function nextCheckFor(
  deps: PracticeReads,
  userId: string,
  session: Pick<StoredPracticeSession, "trackId" | "chapterId" | "exerciseId">,
): Promise<ScheduledCheck> {
  const sibling = siblingOf(deps.chapters, session);
  return {
    trackId: session.trackId,
    chapterId: session.chapterId,
    exerciseId: sibling?.id ?? "",
    dueOn: addDays(await deps.today(userId), TRANSFER_DAYS),
  };
}

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

export async function registerPracticeRoutes(
  scope: FastifyInstance,
  view: View<PracticeDependencies>,
) {
  await scope.register(rateLimit, {
    global: false,
    // After the session check, so each user has their own count
    hook: "preHandler",
    keyGenerator: (request) => request.user?.id ?? request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Too many requests. Try again in ${context.after}.`,
    }),
  });

  scope.post<{ Body: StartPracticeBody }>(
    "/practice/sessions",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Start a practice session, or get back the open one for this exercise",
        tags: ["practice"],
        body: StartPracticeBody,
        response: { 200: PracticeSession, 201: PracticeSession },
      },
      config: perMinute(PRACTICE_LIMITS.starts, "practice-starts"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const { id, trackId, chapterId, exerciseId, mode, minutes, mixed } =
        request.body;
      const exercise = findExercise(deps.chapters, request.body);
      if (!exercise) {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That exercise doesn't exist.",
        });
      }
      const timed = mode === "rehearsal";
      const coding = exercise.kind === "coding";
      // The server sets a coding rehearsal's clock, so only a written one sends minutes
      if ((timed && !coding) !== (minutes !== undefined)) {
        return refuse(reply, 400, {
          code: "validation_failed",
          message:
            timed && !coding
              ? "A written rehearsal needs its minutes."
              : "Only a written rehearsal has minutes.",
        });
      }
      if (exercise.brief && timed) {
        return refuse(reply, 400, {
          code: "validation_failed",
          message: "A decision record isn't rehearsed against the clock.",
        });
      }
      if (exercise.brief && briefPaused(exercise.brief, deps.now())) {
        return refuse(reply, 409, {
          code: PRACTICE_ERRORS.paused,
          message:
            "One of this scenario's facts is due for a recheck, so it's off until that's done.",
        });
      }
      if (mixed) {
        if (timed) {
          return refuse(reply, 400, {
            code: "validation_failed",
            message: "Mixed practice is untimed.",
          });
        }
        const pool = mixedPool(
          deps.chapters,
          await deps.store.finished(user.id),
        );
        if (
          !pool.some(
            ({ chapter }) =>
              chapter.trackId === trackId && chapter.chapterId === chapterId,
          )
        ) {
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.notMixed,
            message:
              "Mixed practice doesn't serve that exercise yet. Open mixed practice again for one it does.",
          });
        }
      }
      const now = deps.now();
      if (timed && coding) {
        // An open rehearsal is picked up again whatever has happened since it started
        const open = await deps.store.openRehearsal(
          user.id,
          trackId,
          exerciseId,
          now,
        );
        const blocked = open
          ? null
          : await startBlock(deps, user.id, request.body);
        if (blocked === "runner-offline") {
          return refuse(reply, 503, {
            code: CODE_ERRORS.runnerOffline,
            message: BLOCKED[blocked],
          });
        }
        if (blocked) {
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.rehearsalNotOpen,
            message: BLOCKED[blocked],
          });
        }
      }
      const clock = coding ? CODING_REHEARSAL_MINUTES : (minutes ?? 0);
      const today = await deps.today(user.id);
      const checks = await dueMistakeChecks(
        deps.mistakes,
        deps.chapters,
        user.id,
        today,
      );
      const checking = checks.find(
        ({ mistake, exercise }) =>
          mistake.trackId === trackId && exercise.id === exerciseId,
      );
      const result = await deps.store.start(
        {
          id,
          userId: user.id,
          trackId,
          chapterId,
          exerciseId,
          exerciseVersion: exercise.version,
          kind: exercise.kind,
          rubricId: exercise.rubric.id,
          rubricVersion: exercise.rubric.version,
          mode,
          mixed: mixed ?? false,
          startedAt: now,
          endsAt: timed ? new Date(now.getTime() + clock * 60_000) : null,
        },
        today,
        checking?.mistake.id,
      );
      if (result.kind === "id_reused") {
        return refuse(reply, 409, {
          code: PRACTICE_ERRORS.idReused,
          message: "That session id is taken. Start again with a new one.",
        });
      }
      return reply
        .code(result.kind === "started" ? 201 : 200)
        .send(await described(deps, user.id, result.session));
    },
  );

  scope.get<{ Querystring: PracticeListQuery }>(
    "/practice/sessions",
    {
      schema: {
        summary: "An exercise's open sessions and its finished ones",
        tags: ["practice"],
        querystring: PracticeListQuery,
        response: { 200: PracticeListResponse },
      },
      config: perMinute(PRACTICE_LIMITS.reads, "practice-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const { trackId, exerciseId } = request.query;
      const listed = await deps.store.list(user.id, trackId, exerciseId);
      return {
        open: await Promise.all(
          listed.open.map((session) => described(deps, user.id, session)),
        ),
        finished: listed.finished.map((s) => ({
          ...s,
          startedAt: s.startedAt.toISOString(),
          finishedAt: s.finishedAt.toISOString(),
        })),
      };
    },
  );

  scope.get<{ Params: PracticeParams }>(
    "/practice/sessions/:id",
    {
      schema: {
        summary: "One practice session with its scores and runs",
        tags: ["practice"],
        params: PracticeParams,
        response: { 200: PracticeSession },
      },
      config: perMinute(PRACTICE_LIMITS.reads, "practice-reads"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const session = await deps.store.session(user.id, request.params.id);
      if (!session) return refuse(reply, 404, NOT_FOUND);
      return described(deps, user.id, session);
    },
  );

  scope.post<{ Params: PracticeParams; Body: LockPracticeBody }>(
    "/practice/sessions/:id/lock",
    {
      bodyLimit: ANSWER_BODY_LIMIT,
      schema: {
        summary: "Lock a rehearsal answer at the end of the clock",
        tags: ["practice"],
        params: PracticeParams,
        body: LockPracticeBody,
        response: { 200: PracticeSession },
      },
      config: perMinute(PRACTICE_LIMITS.changes, "practice-changes"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const result = await deps.store.lock(
        user.id,
        request.params.id,
        request.body.answer,
        deps.now(),
      );
      switch (result.kind) {
        case "locked":
          return described(deps, user.id, result.session);
        case "too_late":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.deadlinePassed,
            message:
              "The clock ran out before your answer reached us, and no earlier draft was saved.",
          });
        case "not_rehearsal":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.notRehearsal,
            message: "Only a rehearsal locks its answer.",
          });
        case "coding":
          return refuse(reply, 409, CODING_REHEARSAL);
        case "already_finished":
          return refuse(reply, 409, FINISHED);
        default:
          return refuse(reply, 404, NOT_FOUND);
      }
    },
  );

  scope.post<{ Params: PracticeParams; Body: LockPracticeBody }>(
    "/practice/sessions/:id/draft",
    {
      bodyLimit: ANSWER_BODY_LIMIT,
      schema: {
        summary: "Keep a rehearsal answer as written so far",
        tags: ["practice"],
        params: PracticeParams,
        body: LockPracticeBody,
      },
      config: perMinute(PRACTICE_LIMITS.drafts, "practice-drafts"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const result = await deps.store.saveDraft(
        user.id,
        request.params.id,
        request.body.answer,
        deps.now(),
      );
      switch (result.kind) {
        case "saved":
          return reply.code(204).send();
        case "locked":
        case "too_late":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.deadlinePassed,
            message: "The clock ran out, so the answer can't change.",
          });
        case "not_rehearsal":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.notRehearsal,
            message: "Only a rehearsal keeps a draft.",
          });
        case "coding":
          return refuse(reply, 409, CODING_REHEARSAL);
        case "already_finished":
          return refuse(reply, 409, FINISHED);
        default:
          return refuse(reply, 404, NOT_FOUND);
      }
    },
  );

  scope.get<{ Querystring: CodingRehearsalQuery }>(
    "/practice/coding-rehearsal",
    {
      schema: {
        summary: "Whether a coding rehearsal can start on an exercise",
        tags: ["practice"],
        querystring: CodingRehearsalQuery,
        response: { 200: CodingRehearsalResponse },
      },
      config: perMinute(PRACTICE_LIMITS.reads, "practice-reads"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const exercise = findExercise(deps.chapters, request.query);
      if (exercise?.kind !== "coding") {
        return refuse(reply, 404, {
          code: "not_found",
          message: "That coding exercise doesn't exist.",
        });
      }
      const { trackId, exerciseId } = request.query;
      const open = await deps.store.openRehearsal(
        user.id,
        trackId,
        exerciseId,
        deps.now(),
      );
      return {
        minutes: CODING_REHEARSAL_MINUTES,
        blocked: open ? null : await startBlock(deps, user.id, request.query),
      };
    },
  );

  scope.post<{ Params: PracticeParams; Body: ApproachBody }>(
    "/practice/sessions/:id/approach",
    {
      bodyLimit: 16 * 1024,
      schema: {
        summary:
          "Keep a coding rehearsal's plan and cost, which opens its editor",
        tags: ["practice"],
        params: PracticeParams,
        body: ApproachBody,
        response: { 200: PracticeSession },
      },
      config: perMinute(PRACTICE_LIMITS.changes, "practice-changes"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const result = await deps.store.saveApproach(
        user.id,
        request.params.id,
        request.body,
        deps.now(),
      );
      switch (result.kind) {
        case "saved":
          return described(deps, user.id, result.session);
        case "already_given":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.approachLocked,
            message: "Your approach locked when the editor opened.",
          });
        case "locked":
        case "too_late":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.deadlinePassed,
            message: "The clock ran out, so the approach can't change.",
          });
        case "not_coding_rehearsal":
          return refuse(reply, 409, NOT_CODING_REHEARSAL);
        case "already_finished":
          return refuse(reply, 409, FINISHED);
        default:
          return refuse(reply, 404, NOT_FOUND);
      }
    },
  );

  scope.post<{ Params: PracticeParams; Body: RehearsalCodeBody }>(
    "/practice/sessions/:id/code",
    {
      bodyLimit: CODE_BODY_LIMIT,
      schema: {
        summary: "Keep a coding rehearsal's code as written so far",
        tags: ["practice"],
        params: PracticeParams,
        body: RehearsalCodeBody,
      },
      config: perMinute(PRACTICE_LIMITS.drafts, "practice-drafts"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const result = await deps.store.saveCodeDraft(
        user.id,
        request.params.id,
        request.body,
        deps.now(),
      );
      switch (result.kind) {
        case "saved":
          return reply.code(204).send();
        case "locked":
        case "too_late":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.deadlinePassed,
            message: "The clock ran out, so the code can't change.",
          });
        case "no_approach":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.approachNeeded,
            message: "Give your approach before you write code.",
          });
        case "too_long":
          return refuse(reply, 413, REHEARSAL_CODE_TOO_LONG);
        case "not_coding_rehearsal":
          return refuse(reply, 409, NOT_CODING_REHEARSAL);
        case "already_finished":
          return refuse(reply, 409, FINISHED);
        default:
          return refuse(reply, 404, NOT_FOUND);
      }
    },
  );

  scope.get(
    "/practice/mixed",
    {
      schema: {
        summary:
          "The exercise mixed practice serves next, without starting a session",
        tags: ["practice"],
        response: { 200: MixedPracticeResponse },
      },
      config: perMinute(PRACTICE_LIMITS.reads, "practice-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      return mixedPractice(deps, user.id);
    },
  );

  scope.get(
    "/practice/transfer-checks",
    {
      schema: {
        summary: "Transfer checks due on or before your day",
        tags: ["practice"],
        response: { 200: TransferChecksResponse },
      },
      config: perMinute(PRACTICE_LIMITS.reads, "practice-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      return transferChecks(deps, user.id);
    },
  );

  scope.post<{ Params: PracticeParams; Body: PracticeTimeBody }>(
    "/practice/sessions/:id/time",
    {
      bodyLimit: 1024,
      schema: {
        summary: "Add time in use to an open session, as the page hides",
        tags: ["practice"],
        params: PracticeParams,
        body: PracticeTimeBody,
        response: { 200: PracticeTimeResponse },
      },
      config: perMinute(PRACTICE_LIMITS.times, "practice-times"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const result = await deps.store.addTime(
        user.id,
        request.params.id,
        request.body,
        deps.now(),
      );
      switch (result.kind) {
        case "saved":
          return { activeSeconds: result.activeSeconds };
        case "already_finished":
          return refuse(reply, 409, FINISHED);
        default:
          return refuse(reply, 404, NOT_FOUND);
      }
    },
  );

  scope.post<{ Params: PracticeParams; Body: FinishPracticeBody }>(
    "/practice/sessions/:id/finish",
    {
      bodyLimit: ANSWER_BODY_LIMIT,
      schema: {
        summary:
          "Save the scores and debrief. A finished session can't change.",
        tags: ["practice"],
        params: PracticeParams,
        body: FinishPracticeBody,
        response: { 200: PracticeSession },
      },
      config: perMinute(PRACTICE_LIMITS.changes, "practice-changes"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const session = await deps.store.session(user.id, request.params.id);
      if (!session) return refuse(reply, 404, NOT_FOUND);
      if (session.finishedAt) return refuse(reply, 409, FINISHED);
      const body = request.body;
      if (body.answer !== undefined && session.mode === "rehearsal") {
        return refuse(reply, 400, {
          code: "validation_failed",
          message: "A rehearsal sends its answer when it locks.",
        });
      }
      const coding = session.kind === "coding";
      if (
        body.firstPassSeconds !== undefined &&
        (!coding ||
          (body.activeSeconds !== undefined &&
            body.firstPassSeconds > body.activeSeconds))
      ) {
        return refuse(reply, 400, {
          code: "validation_failed",
          message:
            "Only coding has a first passing run, and it can't come after the session's time.",
        });
      }
      // Correctness comes from a run, so coding needs one
      if (coding && session.runs.length === 0) {
        return refuse(reply, 409, {
          code: PRACTICE_ERRORS.noRun,
          message:
            session.mode === "rehearsal"
              ? "The hidden tests haven't run yet. Run them before you finish."
              : "Run the tests before you finish.",
        });
      }
      const exercise = findExercise(deps.chapters, session);
      if (exercise?.brief) {
        const record = parseRecord(body.answer ?? "");
        if (!record || recordGaps(record, exercise.brief.patterns).length > 0) {
          return refuse(reply, 400, {
            code: PRACTICE_ERRORS.recordIncomplete,
            message:
              "Finish the record first: two named options with every cell filled, a pick, and all three parts.",
          });
        }
      }
      const result = resultOf(exercise, session, body.scores);
      if (!result) {
        return refuse(reply, 400, {
          code: PRACTICE_ERRORS.scoresDontMatch,
          message: "Score every criterion you score yourself, and only those.",
        });
      }
      // The cause is asked only on a miss, and a miss always has one
      if ((result.passed === false) !== (body.cause !== undefined)) {
        return refuse(reply, 400, {
          code: PRACTICE_ERRORS.causeDoesntFit,
          message:
            result.passed === false
              ? "Pick the main cause of the miss."
              : "Only a miss has a cause.",
        });
      }
      // The next day's recall asks for the line, so a miss it can fix needs one
      if (isKnowledgeGap(body.cause) && !body.lesson?.trim()) {
        return refuse(reply, 400, {
          code: PRACTICE_ERRORS.lineNeeded,
          message:
            "Write one line to remember. The recall tomorrow asks for it.",
        });
      }
      const next = siblingOf(deps.chapters, session)
        ? await nextCheckFor(deps, user.id, session)
        : null;
      const turn = {
        today: await deps.today(user.id),
        uncheckable: result.passed
          ? await leftUncheckable(
              deps.mistakes,
              deps.chapters,
              user.id,
              session,
            )
          : [],
      };
      const finished = await deps.store.finish(
        user.id,
        session.id,
        { ...body, ...result, runs: session.runs.length },
        deps.now(),
        next,
        turn,
      );
      switch (finished.kind) {
        case "run_added":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.runAdded,
            message: "A test run just finished. Save your Debrief again.",
          });
        case "finished":
          await deps.afterCheck(user.id, finished.session.trackId);
          return described(deps, user.id, finished.session);
        case "not_locked":
          return refuse(reply, 409, {
            code: PRACTICE_ERRORS.notLocked,
            message: "Lock the rehearsal answer before you finish.",
          });
        case "already_finished":
          return refuse(reply, 409, FINISHED);
        default:
          return refuse(reply, 404, NOT_FOUND);
      }
    },
  );
}
