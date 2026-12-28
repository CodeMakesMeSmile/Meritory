import { describe, expect, it } from "vitest";
import { offlineNotice, sessionEnd, signedOutNotice } from "./session-end";

const check = {
  signedIn: false,
  pending: false,
  hadSession: false,
  choseSignOut: false,
};

describe("the end of a session", () => {
  it("keeps everything while signed in or still checking", () => {
    const nothing = { forget: false, removeHeld: false, endedElsewhere: false };
    for (const during of [
      { signedIn: true, hadSession: true },
      { pending: true },
      { pending: true, hadSession: true },
      { pending: true, hadSession: true, choseSignOut: true },
    ]) {
      expect(sessionEnd({ ...check, ...during })).toEqual(nothing);
    }
  });

  it("clears the lessons but keeps held reviews when the app opens with no session", () => {
    expect(sessionEnd(check)).toEqual({
      forget: true,
      removeHeld: false,
      endedElsewhere: false,
    });
  });

  it("keeps held reviews and says so when the session ends without this phone asking", () => {
    // The same after a 401, since endSession doesn't mark it as chosen
    expect(sessionEnd({ ...check, hadSession: true })).toEqual({
      forget: true,
      removeHeld: false,
      endedElsewhere: true,
    });
  });

  it("removes held reviews quietly when this phone signed out", () => {
    expect(
      sessionEnd({ ...check, hadSession: true, choseSignOut: true }),
    ).toEqual({ forget: true, removeHeld: true, endedElsewhere: false });
  });
});

describe("what Sign in says after a session ended", () => {
  it("says nothing after a chosen sign-out or a first open", () => {
    expect(signedOutNotice({ endedElsewhere: false, kept: 0 })).toBeNull();
  });

  it("says the session ended when nothing is held", () => {
    expect(signedOutNotice({ endedElsewhere: true, kept: 0 })).toBe(
      "You were signed out. Sign in to continue.",
    );
  });

  it("says how many reviews wait for the same account", () => {
    expect(signedOutNotice({ endedElsewhere: true, kept: 1 })).toBe(
      "You were signed out. 1 review is waiting to sync on this phone. Sign in to the same account to save it.",
    );
    // Also when the app opened with the session already gone
    expect(signedOutNotice({ endedElsewhere: false, kept: 2 })).toBe(
      "You were signed out. 2 reviews are waiting to sync on this phone. Sign in to the same account to save them.",
    );
  });
});

describe("what Sign in says with no connection", () => {
  it("says signing in needs a connection", () => {
    expect(offlineNotice({ weekOver: false, kept: 0 })).toBe(
      "You're offline. Signing in needs a connection.",
    );
  });

  it("says why the saved week closed", () => {
    expect(offlineNotice({ weekOver: true, kept: 0 })).toBe(
      "You've been offline for 7 days, so you'll need to sign in again once you're connected.",
    );
  });

  it("says how many reviews are kept, with either reason", () => {
    expect(offlineNotice({ weekOver: true, kept: 8 })).toBe(
      "You've been offline for 7 days, so you'll need to sign in again once you're connected. 8 reviews are kept on this phone.",
    );
    expect(offlineNotice({ weekOver: false, kept: 1 })).toBe(
      "You're offline. Signing in needs a connection. 1 review is kept on this phone.",
    );
  });
});
