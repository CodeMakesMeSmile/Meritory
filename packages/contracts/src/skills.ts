import { ID_PATTERN } from "@meritory/content";
import Type, { type Static } from "typebox";

const Count = Type.Integer({ minimum: 0 });
/** The learner's own calendar day */
const Day = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const OptionalDay = Type.Union([Day, Type.Null()]);

export const SkillLevel = Type.Union([
  Type.Literal("unseen"),
  Type.Literal("learning"),
  Type.Literal("independent"),
  Type.Literal("retained"),
]);
export type SkillLevel = Static<typeof SkillLevel>;

export const TrackParams = Type.Object({
  trackId: Type.String({ pattern: ID_PATTERN, maxLength: 80 }),
});
export type TrackParams = Static<typeof TrackParams>;

export const SkillPass = Type.Object({
  exerciseId: Type.String(),
  /** Rehearsals are listed but never change a level */
  as: Type.Union([
    Type.Literal("practice"),
    Type.Literal("transfer-check"),
    Type.Literal("rehearsal"),
  ]),
  scoredBy: Type.Union([Type.Literal("tests"), Type.Literal("self")]),
  passedOn: Day,
});
export type SkillPass = Static<typeof SkillPass>;

export const SkillProgress = Type.Object({
  chapterId: Type.String(),
  skillId: Type.String(),
  level: SkillLevel,
  /** The level held before a missed card lowered it */
  downFrom: Type.Union([SkillLevel, Type.Null()]),
  /** The skill has no exercise yet, so its level uses recall alone */
  recallOnly: Type.Boolean(),
  recall: Type.Object({
    cards: Count,
    unanswered: Count,
    /** Cards recalled on enough different days to be Independent */
    steady: Count,
    /** The fewest days any of its cards was recalled on */
    days: Count,
    /** Cards missed and not recalled on a later day */
    missed: Count,
    missedOn: OptionalDay,
    /** The first day the skill could be Retained, for an Independent skill */
    retainedFrom: OptionalDay,
  }),
  /** The latest pass of each exercise, newest first */
  passes: Type.Array(SkillPass),
});
export type SkillProgress = Static<typeof SkillProgress>;

/** Every skill in a track, in the track's own order */
export const SkillsResponse = Type.Object(
  { skills: Type.Array(SkillProgress) },
  { $id: "SkillsResponse" },
);
export type SkillsResponse = Static<typeof SkillsResponse>;
