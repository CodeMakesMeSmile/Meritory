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

/**
 * What Sign in says after a session ended without this phone asking, with any
 * answers that went with it. A chosen sign-out was already asked about them.
 */
export function signedOutNotice(end: {
  endedElsewhere: boolean;
  /** Held reviews removed when the account's files were cleared */
  removed: number;
}): string | null {
  if (end.removed > 0) {
    const gone =
      end.removed === 1
        ? "1 review that hadn't synced was"
        : `${end.removed} reviews that hadn't synced were`;
    return `You were signed out. ${gone} removed from this phone. Sign in to continue.`;
  }
  return end.endedElsewhere
    ? "You were signed out. Sign in to continue."
    : null;
}
