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
 * A phone with no session keeps nothing of an account. That includes files an
 * earlier run left behind, so the next account never reads or sends them.
 */
export function sessionEnd(check: SessionCheck): {
  forget: boolean;
  endedElsewhere: boolean;
} {
  if (check.signedIn || check.pending) {
    return { forget: false, endedElsewhere: false };
  }
  return {
    forget: true,
    endedElsewhere: check.hadSession && !check.choseSignOut,
  };
}
