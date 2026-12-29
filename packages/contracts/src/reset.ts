import { ID_PATTERN } from "@meritory/content";
import Type, { type Static } from "typebox";

const Count = Type.Integer({ minimum: 0 });

/** What a reset would clear */
export const ProgressCounts = Type.Object({
  /** Recall cards, with their reviews */
  cards: Count,
  /** Exercise sessions, finished or not */
  attempts: Count,
  mistakes: Count,
  marks: Count,
});
export type ProgressCounts = Static<typeof ProgressCounts>;

export const ResetCountsResponse = Type.Object(
  {
    /** Only tracks with something to clear, in the content's own order */
    tracks: Type.Array(
      Type.Object({ trackId: Type.String(), counts: ProgressCounts }),
    ),
    /** Also counts what no listed track has, such as company cards */
    everything: ProgressCounts,
  },
  { $id: "ResetCountsResponse" },
);
export type ResetCountsResponse = Static<typeof ResetCountsResponse>;

// Left out only by the owner, who confirms without typing
const Confirm = Type.Optional(Type.String({ maxLength: 100 }));

/** Names a track or everything, so a body missing its track can't clear them all */
export const ResetProgressBody = Type.Union([
  Type.Object(
    {
      trackId: Type.String({ pattern: ID_PATTERN, maxLength: 80 }),
      confirm: Confirm,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { everything: Type.Literal(true), confirm: Confirm },
    { additionalProperties: false },
  ),
]);
export type ResetProgressBody = Static<typeof ResetProgressBody>;

/** Error codes the reset answers with */
export const RESET_ERRORS = {
  /** The typed words are missing or don't match */
  confirm: "confirm_reset",
} as const;
