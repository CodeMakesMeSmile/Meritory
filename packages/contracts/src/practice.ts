import { ID_PATTERN } from "@meritory/content";
import Type, { type Static } from "typebox";
import { CODE_LANGUAGES, type CodeLanguage, CodeRunResponse } from "./code.ts";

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
    /** The rehearsal clock, only for a rehearsal */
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
  language: Type.Unsafe<CodeLanguage>(
    Type.String({ pattern: `^(${CODE_LANGUAGES.join("|")})$` }),
  ),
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
  paused: "practice_paused",
  recordIncomplete: "practice_record_incomplete",
} as const;
