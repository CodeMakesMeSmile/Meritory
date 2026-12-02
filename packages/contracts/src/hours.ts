import Type, { type Static } from "typebox";

/** Practice and recall time in use since the learner's week began */
export const WeekHoursResponse = Type.Object(
  {
    /** Monday at the start of the learner's day */
    weekStart: Type.String({ format: "date-time" }),
    practiceSeconds: Type.Integer({ minimum: 0 }),
    recallSeconds: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type WeekHoursResponse = Static<typeof WeekHoursResponse>;
