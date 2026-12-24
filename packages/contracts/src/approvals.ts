import Type, { type Static } from "typebox";
import { CheckDate, UUID } from "./practice.ts";

/** The longest an email address can be */
export const MAX_EMAIL = 254;

/** Something before and after one @, with a dot after it and no spaces */
const EMAIL_PATTERN = "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$";

/** An email address the owner lets have the lessons */
export const ApprovedAccount = Type.Object(
  {
    id: Type.String(),
    email: Type.String(),
    /** The owner's own day it was approved */
    approvedOn: CheckDate,
  },
  { additionalProperties: false },
);
export type ApprovedAccount = Static<typeof ApprovedAccount>;

export const ApprovalsResponse = Type.Object(
  {
    /** Whether lessons are held back for approved accounts. Off, every account gets them. */
    on: Type.Boolean(),
    /** The newest first */
    approved: Type.Array(ApprovedAccount),
  },
  { $id: "ApprovalsResponse", additionalProperties: false },
);
export type ApprovalsResponse = Static<typeof ApprovalsResponse>;

export const ApproveBody = Type.Object(
  {
    email: Type.String({
      minLength: 3,
      maxLength: MAX_EMAIL,
      pattern: EMAIL_PATTERN,
    }),
  },
  { $id: "ApproveBody", additionalProperties: false },
);
export type ApproveBody = Static<typeof ApproveBody>;

export const ApprovalParams = Type.Object({
  id: Type.String({ pattern: UUID }),
});
export type ApprovalParams = Static<typeof ApprovalParams>;

export const APPROVAL_ERRORS = {
  ownerOnly: "approvals_owner_only",
  full: "approvals_full",
  /** Job prep is built from the lessons, so it waits for them */
  lessonsNotOpen: "lessons_not_open",
} as const;
