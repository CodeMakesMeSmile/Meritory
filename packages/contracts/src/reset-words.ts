/** What a learner types to confirm a reset. A longer one clears everything, so it isn't typed out of habit. */
export const RESET_WORDS = {
  track: "reset",
  everything: "reset everything",
} as const;

export type ResetScope = keyof typeof RESET_WORDS;

/** Capital letters and spaces around the words are fine */
export const isResetWord = (typed: string, scope: ResetScope): boolean =>
  typed.trim().toLowerCase() === RESET_WORDS[scope];
