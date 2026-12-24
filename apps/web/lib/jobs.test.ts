import { JOB_ERRORS, type JobSummary } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  addCardsLabel,
  askedLine,
  cardsScheduleLine,
  companyProblem,
  factsShownLine,
  foundLine,
  foundOnLine,
  interviewDay,
  jobProblem,
  matchLine,
  planIntro,
  savedLine,
  saveFactsLabel,
  sourceLabel,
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

describe("plan words", () => {
  const dated = job({ interviewOn: "2027-01-12" });

  it("says how long until the interview, or that it has passed", () => {
    expect(planIntro(dated, 20)).toBe(
      "Backend Developer at Larkspur Payments. Interview on Tuesday, January 12, in 20 days.",
    );
    expect(planIntro(dated, 1)).toContain("tomorrow.");
    expect(planIntro(dated, 0)).toContain("Interview today.");
    expect(planIntro(dated, -3)).toContain("has passed.");
    expect(planIntro(job(), null)).toContain("No interview date yet.");
  });

  it("says why a skill is where it is", () => {
    const skill = {
      trackId: "design",
      chapterId: "apis",
      skillId: "idempotency",
      name: "Idempotency keys",
      track: "System design",
      level: "unseen" as const,
      asked: 2,
      required: true,
    };
    expect(askedLine(skill)).toBe("Asked for twice. Unseen.");
    expect(askedLine({ ...skill, asked: 3, required: false })).toBe(
      "Asked for 3 times. Nice to have. Unseen.",
    );
    expect(askedLine({ ...skill, asked: 1, level: "independent" })).toBe(
      "Asked for once. Already Independent, so it stays in your reviews.",
    );
  });
});

describe("company facts copy", () => {
  it("shows a source as host and path", () => {
    expect(sourceLabel("https://www.larkspur.example/blog/stack/")).toBe(
      "larkspur.example/blog/stack",
    );
    expect(sourceLabel("https://larkspur.example/")).toBe("larkspur.example");
    expect(sourceLabel("not a link")).toBe("not a link");
  });

  it("counts the ticked facts on the Save button", () => {
    expect(saveFactsLabel(0)).toBe("Save");
    expect(saveFactsLabel(1)).toBe("Save 1 fact");
    expect(saveFactsLabel(3)).toBe("Save 3 facts");
    expect(factsShownLine(1)).toBe(
      "1 fact. Facts start unticked, and nothing is used until you tick it.",
    );
  });

  it("explains a refused look-up in its own words", () => {
    expect(
      companyProblem({
        ok: false,
        reason: "failed",
        code: JOB_ERRORS.badWebsite,
      }),
    ).toContain("starting with https://");
    expect(
      companyProblem({
        ok: false,
        reason: "failed",
        code: JOB_ERRORS.notesFull,
      }),
    ).toContain("20 notes");
    expect(companyProblem({ ok: false, reason: "offline" })).toContain(
      "offline",
    );
  });
});

describe("company cards", () => {
  it("names the day a fact was found and what the button does", () => {
    expect(foundOnLine("2026-12-23")).toBe("Found December 23");
    expect(addCardsLabel(0)).toBe("Save cards");
    expect(addCardsLabel(1)).toBe("Add 1 card");
    expect(addCardsLabel(3)).toBe("Add 3 cards");
  });

  it("says when company cards stop", () => {
    expect(cardsScheduleLine("2027-01-12")).toBe(
      "Company cards follow your usual schedule and daily limits. They stop after your interview on January 12, and never change a skill level or Progress.",
    );
    expect(cardsScheduleLine(null)).toContain(
      "They stop when you delete the job",
    );
  });
});
