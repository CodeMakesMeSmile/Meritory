import type { ProgressCounts, ResetCountsResponse } from "@meritory/contracts";
import { waitMessage } from "@meritory/contracts/sign-in-messages";
import {
  isResetWord,
  RESET_EVERYTHING,
  RESET_FAILED,
  type ResetTarget,
  resetMismatch,
  resetRows,
  resetUnsure,
} from "@meritory/recall-client";
import { SESSION_ERRORS } from "./account-api";
import { clearProgress } from "./device-storage";
import { loadResetCounts, resetProgress } from "./recall-api";

/** Stands for every track in the field, and can't be a track's id */
const EVERYTHING = "*";

/** One line in the field, with what picking it would clear */
export interface ResetOption {
  value: string;
  label: string;
  target: ResetTarget;
  counts: ProgressCounts;
}

/** The started tracks by title, then Everything. Empty when there's nothing to reset. */
export function resetOptions(
  counts: ResetCountsResponse,
  tracks: readonly { id: string; name: string }[],
): ResetOption[] {
  const names = new Map(tracks.map(({ id, name }) => [id, name]));
  const started = counts.tracks.flatMap(
    ({ trackId, counts }): ResetOption[] => {
      const name = names.get(trackId);
      return name === undefined
        ? []
        : [
            {
              value: trackId,
              label: name,
              target: { scope: "track", trackId, name },
              counts,
            },
          ];
    },
  );
  if (started.length === 0 && resetRows(counts.everything).length === 0) {
    return [];
  }
  return [
    ...started,
    {
      value: EVERYTHING,
      label: RESET_EVERYTHING,
      target: { scope: "everything" },
      counts: counts.everything,
    },
  ];
}

/** The reset to ask about again after "Confirm it's you", if this account still has it */
export function resumedReset(
  saved: { trackId: string | null } | null,
  confirmed: boolean,
  options: readonly ResetOption[],
): ResetOption | null {
  if (!saved || !confirmed) return null;
  const value = saved.trackId ?? EVERYTHING;
  return options.find((option) => option.value === value) ?? null;
}

/** What's wrong with the typed words, or null when the reset can go ahead */
export function typedProblem(
  typed: string,
  target: ResetTarget,
  owner: boolean,
): string | null {
  return owner || isResetWord(typed, target.scope)
    ? null
    : resetMismatch(target.scope);
}

/** The counts once a reset has gone through, for when they can't be asked for again */
export function countsAfter(
  counts: ResetCountsResponse,
  target: ResetTarget,
): ResetCountsResponse {
  const gone =
    target.scope === "track"
      ? counts.tracks.find(({ trackId }) => trackId === target.trackId)?.counts
      : counts.everything;
  if (!gone) return counts;
  const all = counts.everything;
  return {
    tracks:
      target.scope === "track"
        ? counts.tracks.filter(({ trackId }) => trackId !== target.trackId)
        : [],
    everything: {
      cards: Math.max(0, all.cards - gone.cards),
      attempts: Math.max(0, all.attempts - gone.attempts),
      mistakes: Math.max(0, all.mistakes - gone.mistakes),
      marks: Math.max(0, all.marks - gone.marks),
    },
  };
}

function hasProgress(counts: ResetCountsResponse, target: ResetTarget) {
  return target.scope === "track"
    ? counts.tracks.some(({ trackId }) => trackId === target.trackId)
    : resetRows(counts.everything).length > 0;
}

export type ResetOutcome =
  | { kind: "done" }
  /** The sign-in is over a day old */
  | { kind: "confirm" }
  | { kind: "signed_out" }
  | { kind: "failed"; text: string };

export const RELOAD_TO_CHECK = "Reload in a minute to check.";
const RATE_LIMITED = "rate_limited";
/** The limit counts by the minute, so waiting one is always enough */
const LIMIT_SECONDS = "60";

/** Asks the server for the reset, then forgets this browser's copy. The owner types nothing. */
export async function runReset(
  target: ResetTarget,
  typed: string | null,
): Promise<ResetOutcome> {
  const result = await resetProgress(target, typed?.trim());
  let done = result.ok;
  if (!result.ok) {
    if (result.reason === "signed_out") return { kind: "signed_out" };
    if (result.code === SESSION_ERRORS.confirmPassword) {
      return { kind: "confirm" };
    }
    if (result.code === RATE_LIMITED) {
      return { kind: "failed", text: waitMessage(LIMIT_SECONDS) };
    }
    // An answer can get lost on its way back, so the counts say whether it went through
    if (!result.refused) {
      const counts = await loadResetCounts();
      if (!counts.ok) {
        return { kind: "failed", text: resetUnsure(target, RELOAD_TO_CHECK) };
      }
      done = !hasProgress(counts.data, target);
    }
  }
  if (!done) return { kind: "failed", text: RESET_FAILED };
  clearProgress(target.scope === "track" ? target.trackId : null);
  return { kind: "done" };
}
