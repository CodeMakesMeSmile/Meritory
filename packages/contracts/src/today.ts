import Type, { type Static } from "typebox";
import { CheckDate, ExerciseRef } from "./practice.ts";

const Count = Type.Integer({ minimum: 0 });

/** A transfer check, one item each */
const CheckItem = Type.Object(
  {
    kind: Type.Literal("check"),
    id: Type.String(),
    ...ExerciseRef.properties,
    exerciseKind: Type.Union([Type.Literal("coding"), Type.Literal("design")]),
    /** The title of what the check is for */
    forTitle: Type.String(),
    dueOn: CheckDate,
  },
  { additionalProperties: false },
);

/** Every mistake a recall sitting asks about today, as one item */
const MistakesItem = Type.Object(
  {
    kind: Type.Literal("mistakes"),
    /** Their titles, longest due first */
    titles: Type.Array(Type.String(), { minItems: 1 }),
    /** The earliest day among them that was missed */
    missedOn: CheckDate,
    /** Whether they were missed on more than one day */
    severalDays: Type.Boolean(),
    dueOn: CheckDate,
  },
  { additionalProperties: false },
);

/** A started chapter with cards to recall today */
const RecallItem = Type.Object(
  {
    kind: Type.Literal("recall"),
    trackId: Type.String(),
    chapterId: Type.String(),
    due: Count,
    /** New cards today's allowance lets in */
    offered: Count,
  },
  { additionalProperties: false },
);

/** A job's company cards to recall today, one item for each job */
const CompanyItem = Type.Object(
  {
    kind: Type.Literal("company"),
    jobId: Type.String(),
    company: Type.String(),
    due: Count,
    /** New cards today's allowance lets in */
    offered: Count,
  },
  { additionalProperties: false },
);

/** A timed rehearsal, once a week inside the interview weeks */
const RehearsalItem = Type.Object(
  {
    kind: Type.Literal("rehearsal"),
    trackId: Type.String(),
    chapterId: Type.String(),
    exerciseId: Type.String(),
    /** The clock, from the learner's rehearsal minutes */
    minutes: Type.Integer({ minimum: 1, maximum: 90 }),
    /** Whole days until the interview, so 0 on the day */
    daysLeft: Count,
  },
  { additionalProperties: false },
);

/** Mixed practice, once a day while it has patterns to mix */
const MixedItem = Type.Object(
  {
    kind: Type.Literal("mixed"),
    /** Joined chapters with a joined look-alike */
    patterns: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);

/** The weakest skill studied but not shown yet, and the exercise to show it with */
const PriorityItem = Type.Object(
  {
    kind: Type.Literal("priority"),
    trackId: Type.String(),
    chapterId: Type.String(),
    skillId: Type.String(),
    exerciseId: Type.String(),
    exerciseKind: Type.Union([Type.Literal("coding"), Type.Literal("design")]),
  },
  { additionalProperties: false },
);

export const TodayItem = Type.Union([
  CheckItem,
  MistakesItem,
  RecallItem,
  CompanyItem,
  RehearsalItem,
  MixedItem,
  PriorityItem,
]);
export type TodayItem = Static<typeof TodayItem>;

/** How many items Today shows before "N more today" */
export const TODAY_SHOWN = 3;

/** Today's work in one ranked list, and the chapter to start next */
export const TodayResponse = Type.Object(
  {
    /** The learner's own calendar day */
    today: CheckDate,
    top: Type.Array(TodayItem, { maxItems: TODAY_SHOWN }),
    more: Type.Array(TodayItem),
    /** The active job's next chapter, or else the first in content order that isn't started, kept off the list */
    next: Type.Union([
      Type.Object(
        { trackId: Type.String(), chapterId: Type.String() },
        { additionalProperties: false },
      ),
      Type.Null(),
    ]),
  },
  { $id: "TodayResponse", additionalProperties: false },
);
export type TodayResponse = Static<typeof TodayResponse>;
