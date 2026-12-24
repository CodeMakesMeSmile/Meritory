import type { JobSkillChoice } from "@meritory/contracts";
import type { StoredRequirement } from "@meritory/server";
import { describe, expect, it } from "vitest";
import type { ServedChapter } from "./content.ts";
import { daysBetween, planNext, planSkills } from "./plan.ts";

const choice = (chapterId: string, skillId: string): JobSkillChoice => ({
  trackId: "design",
  chapterId,
  skillId,
  name: skillId,
  track: "System design",
});

const CHOICES = [
  choice("apis", "api-design"),
  choice("apis", "idempotency"),
  choice("queues", "delivery"),
  choice("data", "indexes"),
];

const need = (
  skillId: string | null,
  required = true,
  chapterId = "apis",
): StoredRequirement => ({
  quote: `needs ${skillId}`,
  required,
  skill: skillId ? { trackId: "design", chapterId, skillId } : null,
  added: false,
});

const chapter = (
  chapterId: string,
  prerequisites: string[] = [],
): ServedChapter => ({
  trackId: "design",
  chapterId,
  prerequisites,
  cards: [],
});

const CHAPTERS = [
  chapter("apis"),
  chapter("data"),
  chapter("queues", ["data"]),
];

describe("job plan order", () => {
  it("puts the most asked for first, and required before nice to have", () => {
    const { learnFirst } = planSkills({
      match: [
        need("api-design", false),
        need("delivery", true, "queues"),
        need("idempotency"),
        need("idempotency"),
      ],
      choices: CHOICES,
      levels: new Map(),
    });
    expect(learnFirst.map((skill) => [skill.skillId, skill.asked])).toEqual([
      ["idempotency", 2],
      ["delivery", 1],
      ["api-design", 1],
    ]);
  });

  it("moves skills already held to the end, where reviews keep them", () => {
    const { learnFirst } = planSkills({
      match: [need("api-design"), need("api-design"), need("idempotency")],
      choices: CHOICES,
      levels: new Map([["design/apis/api-design", "independent"]]),
    });
    expect(learnFirst.map((skill) => [skill.skillId, skill.level])).toEqual([
      ["idempotency", "unseen"],
      ["api-design", "independent"],
    ]);
  });

  it("lists what no lesson covers, and drops skills that left the lessons", () => {
    const { learnFirst, notCovered } = planSkills({
      match: [need(null), need("gone")],
      choices: CHOICES,
      levels: new Map(),
    });
    expect(learnFirst).toEqual([]);
    expect(notCovered.map((item) => item.quote)).toEqual(["needs null"]);
  });
});

describe("next chapter for the plan", () => {
  const plan = (skills: [string, string, "unseen" | "independent"][]) =>
    planSkills({
      match: skills.map(([chapterId, skillId]) =>
        need(skillId, true, chapterId),
      ),
      choices: CHOICES,
      levels: new Map(
        skills.map(([chapterId, skillId, level]) => [
          `design/${chapterId}/${skillId}`,
          level,
        ]),
      ),
    }).learnFirst;

  it("starts a chapter's prerequisite before it", () => {
    const next = planNext(
      plan([["queues", "delivery", "unseen"]]),
      CHAPTERS,
      new Set(),
    );
    expect(next).toEqual({ trackId: "design", chapterId: "data" });
  });

  it("skips chapters already started and skills already held", () => {
    const learnFirst = plan([
      ["apis", "api-design", "independent"],
      ["queues", "delivery", "unseen"],
    ]);
    expect(planNext(learnFirst, CHAPTERS, new Set(["design/data"]))).toEqual({
      trackId: "design",
      chapterId: "queues",
    });
    expect(
      planNext(learnFirst, CHAPTERS, new Set(["design/data", "design/queues"])),
    ).toBeNull();
  });

  it("has nothing to start when nothing is covered", () => {
    expect(planNext([], CHAPTERS, new Set())).toBeNull();
  });
});

describe("days between", () => {
  it("counts calendar days, past dates included", () => {
    expect(daysBetween("2026-12-23", "2027-01-12")).toBe(20);
    expect(daysBetween("2026-12-23", "2026-12-20")).toBe(-3);
  });
});
