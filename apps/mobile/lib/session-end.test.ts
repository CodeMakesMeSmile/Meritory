import { describe, expect, it } from "vitest";
import { sessionEnd, signedOutNotice } from "./session-end";

const check = {
  signedIn: false,
  pending: false,
  hadSession: false,
  choseSignOut: false,
};

describe("the end of a session", () => {
  it("keeps everything while signed in or still checking", () => {
    const kept = { forget: false, endedElsewhere: false };
    expect(sessionEnd({ ...check, signedIn: true, hadSession: true })).toEqual(
      kept,
    );
    expect(sessionEnd({ ...check, pending: true })).toEqual(kept);
    expect(sessionEnd({ ...check, pending: true, hadSession: true })).toEqual(
      kept,
    );
  });

  it("clears files an earlier run left when the app opens with no session", () => {
    expect(sessionEnd(check)).toEqual({ forget: true, endedElsewhere: false });
  });

  it("clears the account and says so when the session ends elsewhere", () => {
    expect(sessionEnd({ ...check, hadSession: true })).toEqual({
      forget: true,
      endedElsewhere: true,
    });
  });

  it("clears the account quietly when this phone signed out", () => {
    expect(
      sessionEnd({ ...check, hadSession: true, choseSignOut: true }),
    ).toEqual({ forget: true, endedElsewhere: false });
  });

  it("ends a session the API stopped accepting the same way, since nothing marked it as chosen", () => {
    // What endSession leaves behind after a 401: a session was seen, and no one asked
    const end = sessionEnd({ ...check, hadSession: true, choseSignOut: false });
    expect(end).toEqual({ forget: true, endedElsewhere: true });
    expect(signedOutNotice({ ...end, removed: 0 })).toBe(
      "You were signed out. Sign in to continue.",
    );
  });
});

describe("what Sign in says after a session ended", () => {
  it("says nothing after a chosen sign-out or a first open", () => {
    expect(signedOutNotice({ endedElsewhere: false, removed: 0 })).toBeNull();
  });

  it("says how many answers were removed with the session", () => {
    expect(signedOutNotice({ endedElsewhere: true, removed: 1 })).toBe(
      "You were signed out. 1 review that hadn't synced was removed from this phone. Sign in to continue.",
    );
    expect(signedOutNotice({ endedElsewhere: true, removed: 2 })).toBe(
      "You were signed out. 2 reviews that hadn't synced were removed from this phone. Sign in to continue.",
    );
  });

  it("still says so when the app opened with the session already gone", () => {
    expect(signedOutNotice({ endedElsewhere: false, removed: 3 })).toBe(
      "You were signed out. 3 reviews that hadn't synced were removed from this phone. Sign in to continue.",
    );
  });
});
