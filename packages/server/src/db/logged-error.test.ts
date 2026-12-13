import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { loggedError } from "./logged-error.ts";

describe("loggedError", () => {
  it("keeps a failed query and its cause, without the values", () => {
    const cause = Object.assign(
      new Error('duplicate key value violates unique constraint "users_email"'),
      { code: "23505", detail: "Key (email)=(SECRET@example.com) exists." },
    );
    const logged = loggedError(
      new DrizzleQueryError(
        'insert into "users" values ($1, $2)',
        ["SECRET@example.com", "SECRET\n    at SECRET"],
        cause,
      ),
    );
    expect(logged).toMatchObject({
      type: "DrizzleQueryError",
      message: 'Failed query: insert into "users" values ($1, $2)',
      stack: expect.stringMatching(/^at /),
      cause: {
        code: "23505",
        message: expect.stringContaining("duplicate key value"),
      },
    });
    expect(JSON.stringify(logged)).not.toContain("SECRET");
  });

  it("keeps any other error's message, code, and stack", () => {
    const err = Object.assign(new TypeError("Nope"), { code: "ENOPE" });
    expect(loggedError(err)).toEqual({
      type: "TypeError",
      message: "Nope",
      code: "ENOPE",
      stack: expect.stringMatching(/^at /),
    });
  });

  it("leaves anything that isn't an error alone", () => {
    expect(loggedError("text")).toBe("text");
    expect(loggedError(undefined)).toBeUndefined();
  });
});
