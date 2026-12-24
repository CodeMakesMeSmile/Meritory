import Type, { type Static } from "typebox";

export const StampKind = Type.Union([
  Type.Literal("first-entry"),
  Type.Literal("first-mock-loop"),
  Type.Literal("retained"),
  Type.Literal("rank"),
  Type.Literal("on-record"),
  Type.Literal("back-on-record"),
]);
export type StampKind = Static<typeof StampKind>;

/** A milestone reached, with only the details its kind has */
export const Stamp = Type.Object(
  {
    kind: StampKind,
    /** For Retained and Rank reached */
    trackId: Type.Optional(Type.String()),
    /** For Retained */
    skillId: Type.Optional(Type.String()),
    /** For Rank reached */
    rank: Type.Optional(
      Type.Union([
        Type.Literal("checked"),
        Type.Literal("approved"),
        Type.Literal("signed-off"),
      ]),
    ),
    /** For On record, the run's length in weeks */
    weeks: Type.Optional(Type.Integer({ minimum: 1 })),
    earnedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type Stamp = Static<typeof Stamp>;

/** Only the stamps earned, newest first */
export const StampsResponse = Type.Object(
  { stamps: Type.Array(Stamp) },
  { $id: "StampsResponse", additionalProperties: false },
);
export type StampsResponse = Static<typeof StampsResponse>;
