import Type, { type Static } from "typebox";
import { ID_PATTERN } from "./fact.ts";

/** The longest sentence a point can hold */
export const POINT_LENGTH = 200;

/** The most points one exercise can have, since each is checked on its own */
export const MAX_POINTS = 40;

/**
 * Text on one line, with no control characters. That leaves out the C1
 * controls, the Unicode line and paragraph breaks, and the marks that change
 * the direction text reads in.
 */
export const LINE_PATTERN =
  // biome-ignore lint/security/noSecrets: a pattern, not a secret
  "^[^\\u0000-\\u001F\\u007F-\\u009F\\u061C\\u200E\\u200F\\u2028-\\u202E\\u2066-\\u2069]*$";

const Id = Type.String({ pattern: ID_PATTERN, maxLength: 80 });

const Line = (maxLength: number) =>
  Type.String({ minLength: 1, maxLength, pattern: LINE_PATTERN });

/** One thing a good answer to a design exercise covers */
export const ChecklistPoint = Type.Object(
  {
    id: Id,
    /** One plain sentence */
    text: Line(POINT_LENGTH),
    /** A skill the exercise names */
    skill: Id,
    /** A criterion of the exercise's rubric */
    criterion: Id,
    /** The heading of the part of the model answer that explains it */
    answer: Line(200),
  },
  { additionalProperties: false },
);
export type ChecklistPoint = Static<typeof ChecklistPoint>;

export const Checklist = Type.Array(ChecklistPoint, {
  minItems: 1,
  maxItems: MAX_POINTS,
});
export type Checklist = Static<typeof Checklist>;

/** The points a design exercise's answer is checked against, which learners are never sent */
export const CHECKLIST_FILE = "checklist.yaml";
