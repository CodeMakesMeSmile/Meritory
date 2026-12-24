import { JOB_ERRORS, type JobSummary } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  foundLine,
  interviewDay,
  jobProblem,
  matchLine,
  savedLine,
} from "./jobs";

const job = (change: Partial<JobSummary> = {}): JobSummary => ({
  id: "j1",
  title: "Backend Developer",
  company: "Larkspur Payments",
  interviewOn: null,
  status: "confirmed",
  active: false,
  total: 12,
  covered: 9,
  ...change,
});

describe("job words", () => {
  it("names the interview day without moving it across time zones", () => {
    expect(interviewDay("2027-01-12")).toBe("Tuesday, January 12");
    expect(interviewDay(null)).toBe("No date yet");
  });

  it("counts saved jobs", () => {
    expect(savedLine(0)).toBe("Nothing saved yet");
    expect(savedLine(3)).toBe(
      "3 saved. The active job sets the order of new lessons.",
    );
  });

  it("says where each job's match stands", () => {
    expect(matchLine(job())).toBe("9 of 12 requirements covered");
    expect(matchLine(job({ total: 1, covered: 1 }))).toBe(
      "1 of 1 requirement covered",
    );
    expect(matchLine(job({ status: "checking" }))).toBe(
      "Match not checked yet",
    );
    expect(matchLine(job({ status: "reading" }))).toBe("Reading the posting");
  });

  it("sums up what the read found", () => {
    expect(foundLine(6, 5)).toBe(
      "6 requirements found. 5 match a lesson, and 1 isn't covered yet.",
    );
    expect(foundLine(0, 0)).toBe("0 requirements found. Add any it missed.");
  });

  it("explains a failed request in the page's words", () => {
    expect(
      jobProblem({
        ok: false,
        reason: "failed",
        code: JOB_ERRORS.aiCapReached,
      }),
    ).toContain("resets on the 1st");
    expect(jobProblem({ ok: false, reason: "offline" })).toContain("offline");
    expect(jobProblem({ ok: false, reason: "failed" })).toBe(
      "The posting couldn't be read just now. Your text is still here, so try again in a minute.",
    );
  });
});
