import { APPROVAL_ERRORS } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import { approvalProblem, emailProblem } from "./approvals";

describe("emailProblem", () => {
  it("lets through what the API would take", () => {
    expect(emailProblem("  Rowan.Ellis@Example.com ")).toBeNull();
  });

  it("names what's wrong before anything is sent", () => {
    expect(emailProblem("   ")).toBe("Enter an email address.");
    for (const email of [
      "rowan",
      "rowan@example",
      "rowan ellis@example.com",
      "a@b@example.com",
      `${"a".repeat(250)}@example.com`,
    ]) {
      expect(emailProblem(email), email).toContain(
        "doesn't look like an email address",
      );
    }
  });
});

describe("approvalProblem", () => {
  it("says what happened in plain words", () => {
    expect(approvalProblem({ ok: false, reason: "offline" })).toContain(
      "offline",
    );
    expect(approvalProblem({ ok: false, reason: "signed_out" })).toContain(
      "signed out",
    );
    expect(
      approvalProblem({
        ok: false,
        reason: "failed",
        code: APPROVAL_ERRORS.full,
      }),
    ).toContain("The list is full");
    expect(approvalProblem({ ok: false, reason: "failed" })).toBe(
      "That didn't save. Try again in a minute.",
    );
  });
});
