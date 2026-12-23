import { describe, expect, it } from "vitest";
import { sessionEnd } from "./session-end";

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
});
