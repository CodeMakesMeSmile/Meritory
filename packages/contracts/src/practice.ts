import { ID_PATTERN } from "@meritory/content";
import Type, { type Static } from "typebox";
import {
  CODE_ERRORS,
  CODE_LANGUAGES,
  type CodeLanguage,
  CodeRunResponse,
} from "./code.ts";

export const UUID =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

const ContentId = Type.String({ pattern: ID_PATTERN, maxLength: 80 });
const Time = Type.String({ format: "date-time" });

/** The longest answer a design session keeps, the same as a browser draft */
export const MAX_PRACTICE_ANSWER = 20000;

/** A lesson is one line */
export const MAX_LESSON = 140;

/** Saved runs in one session, so a session stays a few megabytes at most */
export const MAX_RUNS = 100;

/** Rehearsal answers still count this long after the clock runs out, for a slow connection */
export const DEADLINE_GRACE_MS = 30_000;

/** The clock on a coding rehearsal, which the server sets */
export const CODING_REHEARSAL_MINUTES = 30;

/** A rehearsal plan is a few sentences */
export const MAX_PLAN = 2000;

/** The time and space cost is one line */
export const MAX_COST = 200;

/** A rehearsal's code is kept with its approach, so it's shorter than practice code */
export const MAX_REHEARSAL_CODE = 12000;

/** What went wrong, one pick, asked only on a miss */
export const PRACTICE_CAUSES = [
  "unknown-approach",
  "wrong-invariant",
  "code-bug",
  "missed-edge-case",
  "unsure-language",
  "cant-explain",
  "out-of-time",
  "froze",
] as const;
export type PracticeCause = (typeof PRACTICE_CAUSES)[number];

// Postgres text can't hold a NUL
const Answer = Type.String({
  maxLength: MAX_PRACTICE_ANSWER,
  pattern: "^[^\\x00]*$",
});
const Lesson = Type.String({
  maxLength: MAX_LESSON,
  pattern: "^[^\\u0000-\\u001f\\u007f]*$",
});

// At least one character that isn't a space
const NOT_BLANK = "(?=\\s*\\S)";
const Plan = Type.String({
  maxLength: MAX_PLAN,
  pattern: `^${NOT_BLANK}[^\\x00]*$`,
});
const Cost = Type.String({
  maxLength: MAX_COST,
  pattern: `^${NOT_BLANK}[^\\u0000-\\u001f\\u007f]*$`,
});
const Language = Type.Unsafe<CodeLanguage>(
  Type.String({ pattern: `^(${CODE_LANGUAGES.join("|")})$` }),
);
const RehearsalCode = Type.String({
  maxLength: MAX_REHEARSAL_CODE,
  pattern: "^[^\\x00]*$",
});

export const PracticeMode = Type.Union([
  Type.Literal("practice"),
  Type.Literal("rehearsal"),
]);
export type PracticeMode = Static<typeof PracticeMode>;

export const StartPracticeBody = Type.Object(
  {
    /** Made by the app, so a retried start makes one session */
    id: Type.String({ pattern: UUID }),
    trackId: ContentId,
    chapterId: ContentId,
    exerciseId: ContentId,
    mode: PracticeMode,
    /** Served by mixed practice, which only offers its own pick */
    mixed: Type.Optional(Type.Boolean()),
    /** The clock for a written rehearsal. A coding rehearsal's is set by the server. */
    minutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 90 })),
  },
  { additionalProperties: false },
);
export type StartPracticeBody = Static<typeof StartPracticeBody>;

export const PracticeParams = Type.Object({
  id: Type.String({ pattern: UUID }),
});
export type PracticeParams = Static<typeof PracticeParams>;

export const PracticeListQuery = Type.Object(
  { trackId: ContentId, exerciseId: ContentId },
  { additionalProperties: false },
);
export type PracticeListQuery = Static<typeof PracticeListQuery>;

const Status = Type.Union([
  Type.Literal("pass"),
  Type.Literal("fail"),
  Type.Literal("error"),
]);

export const PracticeRun = Type.Object({
  id: Type.String(),
  language: Language,
  status: Status,
  passed: Type.Integer({ minimum: 0 }),
  total: Type.Integer({ minimum: 0 }),
  tests: Type.Array(Type.Object({ name: Type.String(), status: Status })),
  durationMs: Type.Integer({ minimum: 0 }),
  ranAt: Time,
});
export type PracticeRun = Static<typeof PracticeRun>;

export const Nullable = <T extends Parameters<typeof Type.Union>[0][number]>(
  schema: T,
) => Type.Union([schema, Type.Null()]);

/** An exercise named by its title, which is empty once it leaves the content */
export const ExerciseRef = Type.Object({
  trackId: Type.String(),
  chapterId: Type.String(),
  exerciseId: Type.String(),
  title: Type.String(),
});

/** What a mistake is about: an exercise missed in a Debrief, or a card missed on 3 days */
export const MissedRef = Type.Object({
  trackId: Type.String(),
  chapterId: Type.String(),
  exerciseId: Nullable(Type.String()),
  cardId: Nullable(Type.String()),
  /** The exercise's title, or the card's question as plain words */
  title: Type.String(),
});

export const CheckDate = Type.String({ format: "date" });

export const PracticeSession = Type.Object(
  {
    id: Type.String(),
    trackId: Type.String(),
    chapterId: Type.String(),
    exerciseId: Type.String(),
    exerciseVersion: Type.Integer(),
    rubricVersion: Type.Integer(),
    mode: PracticeMode,
    /** Served by mixed practice, which hides the chapter until the Debrief */
    mixed: Type.Boolean(),
    startedAt: Time,
    endsAt: Nullable(Time),
    lockedAt: Nullable(Time),
    finishedAt: Nullable(Time),
    answer: Nullable(Type.String()),
    /** What a coding rehearsal's learner planned before the editor opened */
    approach: Nullable(
      Type.Object({ plan: Type.String(), cost: Type.String() }),
    ),
    /** A coding rehearsal's code as last kept, which is what locks */
    code: Nullable(Type.Object({ language: Language, text: Type.String() })),
    scores: Type.Record(Type.String(), Type.Integer()),
    total: Nullable(Type.Integer()),
    max: Nullable(Type.Integer()),
    /** Empty when the rubric changed during the session */
    passed: Nullable(Type.Boolean()),
    cause: Nullable(Type.String()),
    lesson: Nullable(Type.String()),
    lookedUp: Nullable(Type.Boolean()),
    explained: Nullable(Type.Boolean()),
    runs: Type.Array(PracticeRun),
    /** When this session is a transfer check, the exercise whose Debrief set it */
    checkFor: Nullable(MissedRef),
    /** The transfer check a finish sets or set, or the one already waiting */
    nextCheck: Nullable(
      Type.Object({ ...ExerciseRef.properties, dueOn: CheckDate }),
    ),
    /** What missing this session would set, empty once it's finished */
    ifMissed: Nullable(
      Type.Object({
        /** The day of Recall 1, for a cause that recall can fix */
        recallOn: CheckDate,
        /** Whether an unsolved exercise is left for a transfer check after both recalls */
        check: Type.Boolean(),
        /** When this transfer check comes back for any other cause, set only when it's for a mistake */
        checkAgainOn: Nullable(CheckDate),
      }),
    ),
  },
  { $id: "PracticeSession" },
);
export type PracticeSession = Static<typeof PracticeSession>;

/** The runner's answer, and the run as saved, which is empty if it couldn't be saved */
export const CodeRunResult = Type.Object(
  { ...CodeRunResponse.properties, run: Nullable(PracticeRun) },
  { $id: "CodeRunResult" },
);
export type CodeRunResult = Static<typeof CodeRunResult>;

/** A finished session in a list, without its answer and runs */
export const PracticeSummary = Type.Object({
  id: Type.String(),
  mode: PracticeMode,
  startedAt: Time,
  finishedAt: Time,
  total: Nullable(Type.Integer()),
  max: Nullable(Type.Integer()),
  passed: Nullable(Type.Boolean()),
});
export type PracticeSummary = Static<typeof PracticeSummary>;

/** The most finished sessions a list holds */
export const LISTED_SESSIONS = 20;

export const PracticeListResponse = Type.Object(
  {
    /** The session the page resumes, for each mode */
    open: Type.Array(PracticeSession),
    /** Newest first */
    finished: Type.Array(PracticeSummary),
  },
  { $id: "PracticeListResponse" },
);
export type PracticeListResponse = Static<typeof PracticeListResponse>;

export const LockPracticeBody = Type.Object(
  { answer: Answer },
  { additionalProperties: false },
);
export type LockPracticeBody = Static<typeof LockPracticeBody>;

export const ApproachBody = Type.Object(
  { plan: Plan, cost: Cost },
  { additionalProperties: false },
);
export type ApproachBody = Static<typeof ApproachBody>;

export const RehearsalCodeBody = Type.Object(
  { language: Language, code: RehearsalCode },
  { additionalProperties: false },
);
export type RehearsalCodeBody = Static<typeof RehearsalCodeBody>;

const ExerciseQuery = {
  trackId: ContentId,
  chapterId: ContentId,
  exerciseId: ContentId,
};

export const CodingRehearsalQuery = Type.Object(ExerciseQuery, {
  additionalProperties: false,
});
export type CodingRehearsalQuery = Static<typeof CodingRehearsalQuery>;

/** Why a coding rehearsal can't start on an exercise */
export const REHEARSAL_BLOCKS = [
  "chapter-not-practised",
  "solved",
  "runner-offline",
] as const;
export type RehearsalBlock = (typeof REHEARSAL_BLOCKS)[number];

/** Whether a coding rehearsal can start on an exercise, and how long it runs */
export const CodingRehearsalResponse = Type.Object(
  {
    minutes: Type.Integer({ minimum: 1 }),
    /** Empty when it can start, or when one is already open */
    blocked: Nullable(
      Type.Unsafe<RehearsalBlock>(
        Type.String({ pattern: `^(${REHEARSAL_BLOCKS.join("|")})$` }),
      ),
    ),
  },
  { $id: "CodingRehearsalResponse", additionalProperties: false },
);
export type CodingRehearsalResponse = Static<typeof CodingRehearsalResponse>;

/** Why a locked rehearsal's tests haven't run yet */
export const NOT_RUN_REASONS = [
  CODE_ERRORS.runnerOffline,
  CODE_ERRORS.runnerBusy,
  CODE_ERRORS.runnerFailed,
  CODE_ERRORS.runInProgress,
] as const;
export type NotRunReason = (typeof NOT_RUN_REASONS)[number];

/** A coding rehearsal once it's locked, with its one run when the tests have run */
export const SubmitRehearsalResponse = Type.Object(
  {
    lockedAt: Time,
    /** The code that locked, which is the last one kept in time when the lock came late */
    code: Type.Object({ language: Language, text: Type.String() }),
    run: Nullable(PracticeRun),
    /** The runner's answer with its messages, only from the request that ran the tests */
    result: Nullable(CodeRunResponse),
    notRun: Nullable(
      Type.Unsafe<NotRunReason>(
        Type.String({ pattern: `^(${NOT_RUN_REASONS.join("|")})$` }),
      ),
    ),
  },
  { $id: "SubmitRehearsalResponse", additionalProperties: false },
);
export type SubmitRehearsalResponse = Static<typeof SubmitRehearsalResponse>;

export const FinishPracticeBody = Type.Object(
  {
    /** A design answer, which a rehearsal sends when it locks instead */
    answer: Type.Optional(Answer),
    /** The criteria the learner scores, since the last run's tests set the rest */
    scores: Type.Record(
      Type.String({ pattern: ID_PATTERN, maxLength: 80 }),
      Type.Integer({ minimum: 1, maximum: 4 }),
      { maxProperties: 10, additionalProperties: false },
    ),
    cause: Type.Optional(
      Type.Unsafe<PracticeCause>(
        Type.String({ pattern: `^(${PRACTICE_CAUSES.join("|")})$` }),
      ),
    ),
    lesson: Type.Optional(Lesson),
    lookedUp: Type.Boolean(),
    explained: Type.Boolean(),
    activeSeconds: Type.Optional(Type.Integer({ minimum: 0, maximum: 86400 })),
    /** Time in use before the first run that passed every case, for coding */
    firstPassSeconds: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 86400 }),
    ),
  },
  { additionalProperties: false },
);
export type FinishPracticeBody = Static<typeof FinishPracticeBody>;

/** Transfer checks due on or before the learner's day, oldest first */
export const TransferChecksResponse = Type.Object(
  {
    checks: Type.Array(
      Type.Object({
        id: Type.String(),
        ...ExerciseRef.properties,
        kind: Type.Union([Type.Literal("coding"), Type.Literal("design")]),
        /** The title of the exercise whose Debrief set it */
        forTitle: Type.String(),
        dueOn: CheckDate,
      }),
    ),
  },
  { additionalProperties: false },
);
export type TransferChecksResponse = Static<typeof TransferChecksResponse>;

const ChapterRef = Type.Object(
  { trackId: Type.String(), chapterId: Type.String() },
  { additionalProperties: false },
);

/** The exercise mixed practice serves next, and how many patterns it mixes */
export const MixedPracticeResponse = Type.Object(
  {
    pick: Nullable(
      Type.Object(
        {
          trackId: Type.String(),
          chapterId: Type.String(),
          exerciseId: Type.String(),
          /** A joined chapter it's easy to mix up with, named in the Debrief */
          lookAlike: ChapterRef,
        },
        { additionalProperties: false },
      ),
    ),
    /** Joined chapters with a joined look-alike, which the pick comes from */
    patterns: Type.Integer({ minimum: 0 }),
  },
  { $id: "MixedPracticeResponse", additionalProperties: false },
);
export type MixedPracticeResponse = Static<typeof MixedPracticeResponse>;

/** Time in use since the last save, sent as the page hides */
export const PracticeTimeBody = Type.Object(
  {
    /** Made by the app, so a retried save counts once */
    id: Type.String({ pattern: UUID }),
    seconds: Type.Integer({ minimum: 1, maximum: 86400 }),
  },
  { additionalProperties: false },
);
export type PracticeTimeBody = Static<typeof PracticeTimeBody>;

export const PracticeTimeResponse = Type.Object(
  { activeSeconds: Type.Integer({ minimum: 0, maximum: 86400 }) },
  { additionalProperties: false },
);
export type PracticeTimeResponse = Static<typeof PracticeTimeResponse>;

/** Error codes the practice routes answer with */
export const PRACTICE_ERRORS = {
  idReused: "practice_id_reused",
  notMixed: "practice_not_mixed",
  finished: "practice_finished",
  notCoding: "practice_not_coding",
  notRehearsal: "practice_not_rehearsal",
  deadlinePassed: "practice_deadline_passed",
  runAdded: "practice_run_added",
  notLocked: "practice_not_locked",
  runLimit: "practice_run_limit",
  scoresDontMatch: "practice_scores_dont_match",
  noRun: "practice_no_run",
  causeDoesntFit: "practice_cause_doesnt_fit",
  lineNeeded: "practice_line_needed",
  rehearsalNotOpen: "practice_rehearsal_not_open",
  testsHidden: "practice_tests_hidden",
  notCodingRehearsal: "practice_not_coding_rehearsal",
  codingRehearsal: "practice_coding_rehearsal",
  approachNeeded: "practice_approach_needed",
  approachLocked: "practice_approach_locked",
  paused: "practice_paused",
  recordIncomplete: "practice_record_incomplete",
} as const;
