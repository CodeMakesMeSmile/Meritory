import { SIGN_IN_MESSAGES } from "@meritory/contracts/sign-in-messages";

/** What the phone knows when a session check comes back */
export interface SessionCheck {
  signedIn: boolean;
  pending: boolean;
  /** A session was seen earlier in this run */
  hadSession: boolean;
  /** This phone asked to sign out */
  choseSignOut: boolean;
}

/**
 * A phone with no session keeps no lessons, including a copy an earlier run
 * left behind. Reviews that haven't synced stay for the same account's next
 * sign-in, and only a chosen sign-out removes them.
 */
export function sessionEnd(check: SessionCheck): {
  forget: boolean;
  removeHeld: boolean;
  endedElsewhere: boolean;
} {
  if (check.signedIn || check.pending) {
    return { forget: false, removeHeld: false, endedElsewhere: false };
  }
  return {
    forget: true,
    removeHeld: check.choseSignOut,
    endedElsewhere: check.hadSession && !check.choseSignOut,
  };
}

const keptHere = (kept: number) =>
  kept === 1
    ? "1 review is kept on this phone."
    : `${kept} reviews are kept on this phone.`;

/** What Sign in says with no connection, since signing in needs one */
export function offlineNotice(end: {
  /** The week saved for offline use ran out, which is what ended the session */
  weekOver: boolean;
  kept: number;
}): string {
  const why = end.weekOver
    ? "You've been offline for 7 days, so you'll need to sign in again once you're connected."
    : SIGN_IN_MESSAGES.offline;
  return end.kept > 0 ? `${why} ${keptHere(end.kept)}` : why;
}

/**
 * What Sign in says after a session ended without this phone asking, with any
 * reviews still waiting for that account
 */
export function signedOutNotice(end: {
  endedElsewhere: boolean;
  /** Reviews kept on the phone until the same account signs in */
  kept: number;
}): string | null {
  if (end.kept > 0) {
    const [held, them] =
      end.kept === 1
        ? ["1 review is", "it"]
        : [`${end.kept} reviews are`, "them"];
    return `You were signed out. ${held} waiting to sync on this phone. Sign in to the same account to save ${them}.`;
  }
  return end.endedElsewhere
    ? "You were signed out. Sign in to continue."
    : null;
}
