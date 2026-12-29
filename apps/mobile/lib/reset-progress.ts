import type { ProgressCounts, ResetCountsResponse } from "@meritory/contracts";
import {
  PASSWORD_REQUIRED,
  waitMessage,
} from "@meritory/contracts/sign-in-messages";
import {
  isResetWord,
  RESET_EVERYTHING,
  RESET_FAILED,
  RESET_NOT_PICKED,
  type RecallResult,
  type ResetTarget,
  resetDone,
  resetMismatch,
  resetUnsure,
} from "@meritory/recall-client";
import type { ConfirmPassword } from "./confirm-password";
import type { SavedWeeks } from "./saved-week";
import type { TrackName } from "./track-names";
import { type WaitingReviews, within } from "./waiting-reviews";

// Copied so the phone doesn't bundle the schema library. A test keeps them equal.
export const RESET_CODES = {
  /** The sign-in is over a day old */
  password: "confirm_password",
  /** The typed words are missing or don't match */
  words: "confirm_reset",
} as const;

/** The sheet's value for every track, which no track id can be */
export const EVERYTHING = "*";

/** How long a reset may take before the counts are asked instead */
export const RESET_WAIT_MS = 30_000;
/** The same for the counts, and for a password check */
export const CHECK_WAIT_MS = 15_000;

export const PROGRESS_LOADING = "Loading your progress";
export const PROGRESS_FAILED =
  "Your progress didn't load. Check your connection and try again.";
export const WRONG_PASSWORD_TEXT = "That isn't your password.";
export const PASSWORD_FAILED =
  "Something went wrong. Check your connection and try again.";

export const CHECK_AGAIN = "Check again in a minute.";

export const confirmText = (when: string) =>
  `You last signed in ${when}. Enter your password to keep going.`;

/** An account that signs in another way has nothing to type here */
export const noPasswordText = (when: string) =>
  `You last signed in ${when}, and your account has no password to enter here. Sign in on the website and reset your progress from Settings there.`;

const DAY_MS = 86_400_000;

/** "yesterday" or "3 days ago", by the phone's own calendar */
export function signedInWhen(
  at: Date | string | null | undefined,
  now: Date,
): string {
  const midnight = (date: Date) => new Date(date).setHours(0, 0, 0, 0);
  const days = at
    ? Math.round((midnight(now) - midnight(new Date(at))) / DAY_MS)
    : Number.NaN;
  // This is only asked a day after a sign-in, so anything less is a wrong clock
  if (!(days >= 1)) return "over a day ago";
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export interface ResetAccount {
  /** Confirms without typing the words */
  owner: boolean;
  hasPassword: boolean;
}

/** What a reset needs from the phone and the server */
export interface ResetParts {
  loadCounts: () => Promise<RecallResult<ResetCountsResponse>>;
  /** Null when the lessons didn't load */
  loadTracks: () => Promise<TrackName[] | null>;
  loadAccount: () => Promise<ResetAccount | null>;
  reset: (
    target: ResetTarget,
    confirm?: string,
  ) => Promise<RecallResult<undefined>>;
  confirmPassword: ConfirmPassword;
  /** Drops what the phone kept from before the reset, of one track or of all with null */
  forget: (trackId: string | null) => Promise<unknown>;
  /** Brings the offline copy up to date */
  sync: () => Promise<unknown>;
  onSignedOut: () => void;
}

export type ResetStep =
  | "closed"
  /** The dialog with what goes and what stays */
  | "asking"
  | "sending"
  /** "Confirm it's you", for an old sign-in */
  | "confirming"
  | "checking";

export interface ResetState {
  load: "loading" | "failed" | "ready";
  counts: ResetCountsResponse | null;
  tracks: TrackName[];
  account: ResetAccount | null;
  /** A track's id, or EVERYTHING */
  picked: string | null;
  step: ResetStep;
  /** What the open dialog is about, which a load behind it can't change */
  asked: { target: ResetTarget; counts: ProgressCounts } | null;
  notice: { tone: "success" | "danger"; text: string } | null;
  /** The last reset's reply was lost, so the counts have to be asked again */
  unsure: "no" | "yes" | "checking";
  pickError: string | null;
  wordError: string | null;
  passwordError: string | null;
  /** About the password check itself, not what was typed */
  formError: string | null;
}

export const RESET_START: ResetState = {
  load: "loading",
  counts: null,
  tracks: [],
  account: null,
  picked: null,
  step: "closed",
  asked: null,
  notice: null,
  unsure: "no",
  pickError: null,
  wordError: null,
  passwordError: null,
  formError: null,
};

const NOTHING: ProgressCounts = {
  cards: 0,
  attempts: 0,
  mistakes: 0,
  marks: 0,
};

const isNothing = (counts: ProgressCounts) =>
  Object.values(counts).every((count) => count === 0);

/** Whether the account has nothing a reset would clear */
export const nothingToReset = ({ everything }: ResetCountsResponse) =>
  isNothing(everything);

/** Each started track by its title, then Everything */
export function resetOptions({
  counts,
  tracks,
}: Pick<ResetState, "counts" | "tracks">): { value: string; label: string }[] {
  const names = new Map(tracks.map(({ id, name }) => [id, name]));
  return [
    ...(counts?.tracks ?? []).flatMap(({ trackId }) => {
      const label = names.get(trackId);
      return label === undefined ? [] : [{ value: trackId, label }];
    }),
    { value: EVERYTHING, label: RESET_EVERYTHING },
  ];
}

function clearsFor(
  counts: ResetCountsResponse,
  target: ResetTarget,
): ProgressCounts {
  if (target.scope === "everything") return counts.everything;
  const { trackId } = target;
  return (
    counts.tracks.find((one) => one.trackId === trackId)?.counts ?? NOTHING
  );
}

/** The counts as they are once the target is cleared, until the server's own load */
function without(
  counts: ResetCountsResponse,
  target: ResetTarget,
): ResetCountsResponse {
  if (target.scope === "everything") return { tracks: [], everything: NOTHING };
  const gone = clearsFor(counts, target);
  const { everything } = counts;
  return {
    tracks: counts.tracks.filter(({ trackId }) => trackId !== target.trackId),
    everything: {
      cards: everything.cards - gone.cards,
      attempts: everything.attempts - gone.attempts,
      mistakes: everything.mistakes - gone.mistakes,
      marks: everything.marks - gone.marks,
    },
  };
}

const trackOf = (target: ResetTarget) =>
  target.scope === "track" ? target.trackId : null;

const same = (one: ResetTarget, other: ResetTarget) =>
  trackOf(one) === trackOf(other);

/** Drops the saved week's part and the held answers from before a reset */
export function forgetProgress(
  week: Pick<SavedWeeks, "forget">,
  waiting: Pick<WaitingReviews, "forget">,
  userId: string,
  trackId: string | null,
): Promise<boolean> {
  // Both start in the same tick, so a reply that comes in now is kept by neither
  return waiting.forget(userId, trackId, week.forget(userId, trackId));
}

/**
 * Everything the Reset progress section does, from picking a track to clearing
 * the phone. The phone's own copy goes only once the reset is known to have
 * happened, and nothing but the dialog's own button sends one.
 */
export function createResetFlow(
  parts: ResetParts,
  onChange: (state: ResetState) => void,
) {
  let state = RESET_START;
  // Goes up with each load and each reset, so older counts never show after newer ones
  let loads = 0;
  // Goes up when the password step closes, so a check still out opens nothing
  let checks = 0;
  /** The reset whose reply was lost, until the counts settle it */
  let lost: ResetTarget | null = null;

  function set(change: Partial<ResetState>) {
    state = { ...state, ...change };
    onChange(state);
  }

  const closed = {
    step: "closed",
    asked: null,
    wordError: null,
    passwordError: null,
    formError: null,
  } as const;

  function signedOut() {
    set(closed);
    parts.onSignedOut();
  }

  const targetOf = (value: string): ResetTarget | null => {
    if (value === EVERYTHING) return { scope: "everything" };
    const name = state.tracks.find(({ id }) => id === value)?.name;
    return name === undefined ? null : { scope: "track", trackId: value, name };
  };

  /** Shows newer counts, and lets go of a pick that has nothing left to clear */
  function show(counts: ResetCountsResponse) {
    const { picked } = state;
    const stays =
      picked === null ||
      picked === EVERYTHING ||
      counts.tracks.some(({ trackId }) => trackId === picked);
    set({ load: "ready", counts, picked: stays ? picked : null });
  }

  async function account() {
    const loaded = await parts.loadAccount().catch(() => null);
    if (loaded) set({ account: loaded });
  }

  async function refreshCounts() {
    loads += 1;
    const mine = loads;
    const counts = await within(parts.loadCounts(), CHECK_WAIT_MS, null);
    if (mine === loads && counts?.ok) await applyCounts(counts.data);
  }

  /** Newer counts, which can also settle a reset whose reply was lost */
  async function applyCounts(counts: ResetCountsResponse) {
    if (lost && isNothing(clearsFor(counts, lost))) await finish(lost, counts);
    show(counts);
  }

  /** The reset happened, so the phone lets go of everything from before it */
  async function finish(
    target: ResetTarget,
    counts: ResetCountsResponse | null,
  ) {
    // Asking again makes a new target, so the same track counts as the same reset
    if (lost && (target.scope === "everything" || same(lost, target))) {
      lost = null;
    }
    loads += 1;
    await parts.forget(trackOf(target)).catch(() => {});
    const own = target.scope === "track" ? target.trackId : EVERYTHING;
    set({
      // A dialog opened since is about another reset, so it stays
      ...(state.asked === null || state.asked.target === target ? closed : {}),
      ...(state.picked === own ? { picked: null, pickError: null } : {}),
      counts: counts ?? (state.counts && without(state.counts, target)),
      notice: { tone: "success", text: resetDone(target) },
      unsure: "no",
    });
    // Nothing on this screen waits for it
    parts.sync().catch(() => {});
    if (counts === null) await refreshCounts();
  }

  function failed() {
    set({
      ...closed,
      unsure: "no",
      notice: { tone: "danger", text: RESET_FAILED },
    });
  }

  /** No answer came, so the counts say whether it happened */
  async function settle(
    target: ResetTarget,
    /** The request may still be on its way, so counts that haven't moved prove nothing */
    maybeLater: boolean,
  ) {
    lost = target;
    loads += 1;
    const counts = await within(parts.loadCounts(), CHECK_WAIT_MS, null);
    // Its reply came after all
    if (lost !== target) return;
    if (counts?.ok) {
      if (isNothing(clearsFor(counts.data, target))) {
        await finish(target, counts.data);
        return;
      }
      show(counts.data);
      if (!maybeLater) {
        lost = null;
        failed();
        return;
      }
    } else if (counts?.reason === "signed_out") {
      signedOut();
      return;
    }
    set({
      ...closed,
      unsure: "yes",
      notice: { tone: "danger", text: resetUnsure(target, CHECK_AGAIN) },
    });
  }

  return {
    state: () => state,

    /** Safe to call again, such as when the connection comes back */
    async load(): Promise<void> {
      loads += 1;
      const mine = loads;
      if (state.load === "failed") set({ load: "loading" });
      const [counts, tracks] = await Promise.all([
        within(parts.loadCounts(), CHECK_WAIT_MS, null),
        within(parts.loadTracks(), CHECK_WAIT_MS, null),
        state.account ? null : within(account(), CHECK_WAIT_MS, undefined),
      ]);
      if (mine !== loads) return;
      if (counts && !counts.ok && counts.reason === "signed_out") {
        signedOut();
        return;
      }
      if (tracks) set({ tracks });
      const named = state.tracks.length > 0;
      if (!counts?.ok || (!named && counts.data.tracks.length > 0)) {
        // Older counts are still worth showing
        if (state.counts === null) set({ load: "failed" });
        return;
      }
      await applyCounts(counts.data);
    },

    pick(value: string): void {
      if (state.step !== "closed" || state.unsure === "checking") return;
      set({ picked: value, pickError: null, notice: null, unsure: "no" });
    },

    /** Opens the dialog, or says what's missing */
    ask(online: boolean): void {
      if (state.step !== "closed" || state.unsure !== "no") return;
      if (!state.counts) return;
      const target = state.picked === null ? null : targetOf(state.picked);
      if (!target) {
        set({ pickError: RESET_NOT_PICKED });
        return;
      }
      // The section already says that a reset needs a connection
      if (!online) return;
      const counts = clearsFor(state.counts, target);
      set({ step: "asking", asked: { target, counts }, notice: null });
    },

    /** A reset that's been sent can't be called back, so its dialog stays */
    close(): void {
      if (state.step === "sending") return;
      checks += 1;
      set(closed);
    },

    /** Typing takes the error away, so the same mistake is read out again */
    edit(): void {
      if (state.wordError || state.passwordError) {
        set({ wordError: null, passwordError: null });
      }
    },

    /** The dialog's own button, and the only thing that sends a reset */
    async confirm(typed: string, online: boolean): Promise<void> {
      if (state.step !== "asking" || !state.asked) return;
      const { target } = state.asked;
      const owner = state.account?.owner === true;
      if (!owner && !isResetWord(typed, target.scope)) {
        set({ wordError: resetMismatch(target.scope) });
        return;
      }
      if (!online) {
        set(closed);
        return;
      }
      set({ step: "sending", wordError: null });
      // Counts asked for before this can't be shown after it
      loads += 1;
      const request = owner ? parts.reset(target) : parts.reset(target, typed);
      const result = await within(request, RESET_WAIT_MS, null);
      if (result === null) {
        // Heard later than we waited for, and the counts may not have settled it
        request.then(
          (late) => {
            if (late.ok && lost === target) void finish(target, null);
          },
          () => {},
        );
        await settle(target, true);
      } else if (result.ok) {
        await finish(target, null);
      } else if (result.reason === "signed_out") {
        signedOut();
      } else if (result.code === RESET_CODES.password) {
        // Whether there's a password decides what the step shows
        if (!state.account) await within(account(), CHECK_WAIT_MS, undefined);
        set({ step: "confirming" });
      } else if (result.code === RESET_CODES.words) {
        // Only an account the server doesn't count as the owner's gets this
        set({
          step: "asking",
          account: state.account && { ...state.account, owner: false },
          wordError: resetMismatch(target.scope),
        });
      } else if (result.code !== undefined || result.refused) {
        // The server's own answer, so nothing was cleared
        failed();
        await refreshCounts();
      } else {
        await settle(target, false);
      }
    },

    /** Asks the reset again once it's right, and never sends it */
    async checkPassword(password: string): Promise<void> {
      if (state.step !== "confirming") return;
      if (!password) {
        set({ passwordError: PASSWORD_REQUIRED, formError: null });
        return;
      }
      set({ step: "checking", passwordError: null, formError: null });
      checks += 1;
      const mine = checks;
      const result = await within(
        parts.confirmPassword(password),
        CHECK_WAIT_MS,
        { ok: false, reason: "failed" } as const,
      );
      if (mine !== checks) return;
      if (result.ok) set({ step: "asking" });
      else if (result.reason === "signed_out") signedOut();
      else if (result.reason === "wrong") {
        set({ step: "confirming", passwordError: WRONG_PASSWORD_TEXT });
      } else {
        const text =
          result.reason === "limited"
            ? waitMessage(result.retryAfter)
            : PASSWORD_FAILED;
        set({ step: "confirming", formError: text });
      }
    },

    /** Asks the counts again about a reset whose reply was lost */
    async checkAgain(): Promise<void> {
      if (!lost || state.unsure !== "yes") return;
      set({ unsure: "checking" });
      await settle(lost, false);
    },
  };
}

export type ResetFlow = ReturnType<typeof createResetFlow>;
