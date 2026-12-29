import type { ProgressCounts } from "@meritory/contracts";
import {
  isResetWord,
  RESET_WORDS,
  type ResetScope,
} from "@meritory/contracts/reset-words";

export { isResetWord, RESET_WORDS };

/** One track, or everything, with the name shown for it */
export type ResetTarget =
  { scope: "track"; trackId: string; name: string } | { scope: "everything" };

export const RESET_PROGRESS = "Reset progress";
export const RESET_PROGRESS_INTRO =
  "Start again in one track, or in all of them. This clears your recall history, exercise answers, mistakes, and marks for good.";
export const RESET_PROGRESS_FIELD = "What to reset";
export const RESET_PROGRESS_PICK = "Choose a track";
export const RESET_EVERYTHING = "Everything";
export const RESET_CAP_HINT =
  "Too many reviews waiting? A cap under Reviews a day spreads them out, and you keep what you've learned.";
export const RESET_NOT_PICKED = "Pick a track, or Everything.";
export const RESET_FINAL = "This can't be undone.";
export const RESET_KEEP = "Keep my progress";
export const RESET_FAILED =
  "Nothing was reset, and your progress is all still here. Try again in a minute.";
export const RESET_OFFLINE = "You're offline. A reset needs a connection.";
export const RESET_EMPTY_INTRO = "Start again in one track, or in all of them.";
export const RESET_EMPTY =
  "You haven't started a track yet, so there's nothing to reset.";

/** The dialog's words for what was picked */
export function resetDialog(target: ResetTarget) {
  return target.scope === "track"
    ? {
        title: `Reset ${target.name}?`,
        clears: "This clears for good:",
        stays:
          "Days on record that came only from this track go too. Your stamps, rank, settings, saved jobs, and other tracks stay.",
        button: "Reset this track",
      }
    : {
        title: "Reset all your progress?",
        clears: "This clears for good, in every track:",
        stays:
          "Your days on record go back to 0. Your stamps, ranks, settings, and saved jobs stay.",
        button: "Reset everything",
      };
}

/** What goes, with how many of each. A kind with none is left out. */
export function resetRows(counts: ProgressCounts) {
  return [
    { label: "Recall cards, with their reviews", count: counts.cards },
    { label: "Exercise attempts, with your answers", count: counts.attempts },
    { label: "Mistakes", count: counts.mistakes },
    { label: "Marks", count: counts.marks },
  ].filter(({ count }) => count > 0);
}

export const resetTypeLabel = (scope: ResetScope) =>
  `Type "${RESET_WORDS[scope]}" to confirm`;

/** Shown when the typed words don't match */
export const resetMismatch = (scope: ResetScope) =>
  `Type "${RESET_WORDS[scope]}" to clear ${scope === "track" ? "this track" : "every track"}.`;

/** Said when a reset was sent, but nothing tells whether it happened */
export const resetUnsure = (target: ResetTarget, next: string) =>
  `We didn't hear back, so we can't tell yet if ${target.scope === "track" ? `${target.name} is` : "every track is"} reset. ${next}`;

export const resetDone = (target: ResetTarget) =>
  `${target.scope === "track" ? `${target.name} is` : "Every track is"} reset. Start a chapter whenever you're ready.`;
