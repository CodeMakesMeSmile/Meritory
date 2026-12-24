import type { JobSummary, PlanSkill } from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  askedLine,
  foundOnLine,
  planIntro,
  REQUEST_STATUS,
  requestedLine,
  sourceLabel,
} from "./jobs.ts";

const job: JobSummary = {
  id: "j1",
  title: "Backend Developer",
  company: "Larkspur Payments",
  interviewOn: "2027-01-12",
  status: "confirmed",
  active: true,
  total: 3,
  covered: 2,
};

describe("job prep words shared by the web and the phone", () => {
  it("says the job and how long until its interview", () => {
    expect(planIntro(job, 20)).toBe(
      "Backend Developer at Larkspur Payments. Interview on Tuesday, January 12, in 20 days.",
    );
    expect(planIntro({ ...job, interviewOn: null }, null)).toBe(
      "Backend Developer at Larkspur Payments. No interview date yet.",
    );
  });

  it("says why a skill is in the plan and where a request stands", () => {
    const skill = {
      asked: 2,
      required: false,
      level: "learning",
    } as PlanSkill;
    expect(askedLine(skill)).toBe("Asked for twice. Nice to have. Learning.");
    expect(requestedLine("2026-12-23")).toBe(
      "You asked for this on December 23.",
    );
    expect(REQUEST_STATUS.not_planned).toBe("Not planned");
  });

  it("names a source by host and path, and the day it was found", () => {
    expect(sourceLabel("https://www.larkspur.example/about/")).toBe(
      "larkspur.example/about",
    );
    expect(sourceLabel("not a link")).toBe("not a link");
    expect(foundOnLine("2026-12-23")).toBe("Found December 23");
  });
});
