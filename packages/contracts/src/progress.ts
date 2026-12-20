import Type, { type Static } from "typebox";

const Count = Type.Integer({ minimum: 0 });

/** How many were finished, and how many of those passed */
const Passes = Type.Object({ finished: Count, passed: Count });

/** A count that stops at its goal */
const Gate = Type.Object({ passed: Count, goal: Count });

export const TrackProgress = Type.Object({
  trackId: Type.String(),
  /** Different exercises, without rehearsals */
  exercises: Passes,
  transferChecks: Passes,
  scoredBy: Type.Union([
    Type.Literal("tests"),
    Type.Literal("self"),
    Type.Literal("both"),
  ]),
});
export type TrackProgress = Static<typeof TrackProgress>;

/** Recall and practice over the last 30 days, and the goals over all time */
export const ProgressResponse = Type.Object(
  {
    recall: Type.Object({
      /** First answers each day to cards that were due for review */
      answered: Count,
      recalled: Count,
      /** Of those answers, the ones missed since Monday */
      missedThisWeek: Count,
      /** Cards waiting in Recall today, without new ones */
      dueToday: Count,
      /** Today's recall target as a whole percent */
      target: Type.Integer({ minimum: 0, maximum: 100 }),
    }),
    /** Only tracks with something finished, in the content's own order */
    tracks: Type.Array(TrackProgress),
    gates: Type.Object({
      /** Medium coding exercises passed in their first session */
      firstTries: Gate,
      /** Design rehearsals passed, each on a different exercise */
      rehearsals: Gate,
    }),
  },
  { $id: "ProgressResponse" },
);
export type ProgressResponse = Static<typeof ProgressResponse>;
