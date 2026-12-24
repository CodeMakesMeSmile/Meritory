import Type, { type Static } from "typebox";

/** Finished weeks the average covers, before this one */
export const MARK_AVERAGE_WEEKS = 8;

export const MarkWeek = Type.Object(
  {
    /** The Monday the week is named for, in the learner's time zone */
    start: Type.String({ format: "date" }),
    marks: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type MarkWeek = Static<typeof MarkWeek>;

/** Marks from checked work, by the learner's weeks */
export const MarksResponse = Type.Object(
  {
    /** The finished weeks the average covers, then this week, oldest first */
    weeks: Type.Array(MarkWeek, {
      minItems: MARK_AVERAGE_WEEKS + 1,
      maxItems: MARK_AVERAGE_WEEKS + 1,
    }),
    thisWeek: Type.Integer({ minimum: 0 }),
    /** The mean of the finished weeks, to one decimal, with empty weeks as 0 */
    average: Type.Number({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type MarksResponse = Static<typeof MarksResponse>;
