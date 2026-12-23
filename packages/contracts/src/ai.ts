import Type, { type Static } from "typebox";

/** Whether AI features are open to this account, and why not when they aren't */
export const AiStatusResponse = Type.Object(
  {
    status: Type.Union([
      Type.Literal("ready"),
      // Only the owner's account may use AI
      Type.Literal("not_allowed"),
      // This month's spending cap is used up
      Type.Literal("cap_reached"),
      // No owner is set on this server
      Type.Literal("off"),
    ]),
  },
  { additionalProperties: false },
);
export type AiStatusResponse = Static<typeof AiStatusResponse>;
