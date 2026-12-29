import Type, { type Static } from "typebox";
import {
  CheckDate,
  ExerciseRef,
  MissedRef,
  Nullable,
  UUID,
} from "./practice.ts";

const RecallStep = Type.Union([
  Type.Literal("recall-1"),
  Type.Literal("recall-2"),
]);

export const MistakeStep = Type.Union([RecallStep, Type.Literal("check")]);
export type MistakeStep = Static<typeof MistakeStep>;

export const Mistake = Type.Object({
  id: Type.String(),
  ...MissedRef.properties,
  /** The day of the latest miss, on the learner's own calendar like every date here */
  missedOn: CheckDate,
  cause: Nullable(Type.String()),
  /** The learner's own line to remember */
  line: Nullable(Type.String()),
  /**
   * The exercise the line was written for, which is another one after a missed
   * check. None while a card's recalls happen in Recall.
   */
  lineFor: Nullable(ExerciseRef),
  recall1On: Nullable(CheckDate),
  recall2On: Nullable(CheckDate),
  step: MistakeStep,
  dueOn: CheckDate,
  due: Type.Boolean(),
  /** The exercise to start, once the transfer check is due */
  check: Nullable(ExerciseRef),
});
export type Mistake = Static<typeof Mistake>;

/** Open mistakes, the longest due first */
export const MistakesResponse = Type.Object(
  { mistakes: Type.Array(Mistake) },
  { $id: "MistakesResponse" },
);
export type MistakesResponse = Static<typeof MistakesResponse>;

export const MistakeParams = Type.Object({
  id: Type.String({ pattern: UUID }),
});
export type MistakeParams = Static<typeof MistakeParams>;

export const MistakeRecallBody = Type.Object(
  {
    /** Made by the app, so a retried save counts once */
    id: Type.String({ pattern: UUID }),
    step: RecallStep,
    rating: Type.Union([Type.Literal("missed"), Type.Literal("got-it")]),
    /**
     * When it was given, for an answer the app held without a connection.
     * Leave it out for one sent right away, which counts as now.
     */
    answeredAt: Type.Optional(Type.String({ format: "date-time" })),
  },
  { additionalProperties: false },
);
export type MistakeRecallBody = Static<typeof MistakeRecallBody>;

export const MistakeRecallResponse = Type.Object(
  {
    /** The step to do next, or null when the mistake just closed */
    next: Nullable(Type.Object({ step: MistakeStep, dueOn: CheckDate })),
  },
  { $id: "MistakeRecallResponse" },
);
export type MistakeRecallResponse = Static<typeof MistakeRecallResponse>;

/** Error codes the mistake routes answer with */
export const MISTAKE_ERRORS = {
  notDue: "mistake_not_due",
  /** Cleared by a reset, unlike the plain not_found an address that doesn't exist answers */
  gone: "mistake_gone",
  idReused: "mistake_recall_id_reused",
} as const;
