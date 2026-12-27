import type { ContentResponse } from "@meritory/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  content: null as unknown,
  checks: null as unknown,
  rehearsal: null as unknown,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({ id: "1", name: "Rowan", email: "a@b.test" }),
  getContent: async () => api.content,
  getSettings: async () => null,
  getTransferChecks: async () => {
    if (api.checks === "down") throw new Error("GET failed");
    return api.checks;
  },
  getCodingRehearsal: async () => {
    if (api.rehearsal === "down") throw new Error("GET failed");
    return api.rehearsal;
  },
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "abc" }),
}));

const { default: ExercisePage } = await import("./page.tsx");

const levels = ["Weak.", "Thin.", "Solid.", "Strong."];

function content() {
  return {
    hash: "h",
    tracks: [
      {
        id: "system-design",
        title: "System design",
        rubrics: [
          {
            id: "design-review",
            title: "Design review",
            criteria: [
              {
                id: "requirements",
                name: "Requirements",
                scoredBy: "self",
                levels,
              },
            ],
            pass: { total: 3, lowest: 2 },
            hash: "h",
            version: 1,
          },
          {
            id: "story-review",
            title: "Story review",
            criteria: [
              { id: "result", name: "Result", scoredBy: "self", levels },
            ],
            pass: { total: 3, lowest: 2 },
            hash: "h",
            version: 1,
          },
          {
            id: "quick-check",
            title: "Quick check",
            criteria: [{ id: "idea", name: "Idea", scoredBy: "self", levels }],
            pass: { total: 3, lowest: 2 },
            hash: "h",
            version: 1,
          },
        ],
        chapters: [
          {
            id: "design-basics",
            title: "Design basics",
            order: 10,
            skills: [{ id: "s", name: "Skill" }],
            explanation: "# Basics",
            cards: [],
            exercises: [
              {
                id: "trip-costs",
                kind: "design",
                title: "Trip costs",
                difficulty: "hard",
                skills: ["s"],
                sibling: "server-bill",
                rubric: "design-review",
                statement:
                  "Design an app that splits costs. <script>x</script>",
                answer: "THE MODEL ANSWER",
                hash: "h",
                version: 1,
              },
              {
                id: "first-story",
                kind: "design",
                title: "A first story",
                difficulty: "medium",
                skills: ["s"],
                sibling: "second-story",
                rubric: "story-review",
                statement: "Tell me about a project.",
                answer: "THE STORY ANSWER",
                hash: "h",
                version: 1,
              },
              {
                id: "quick-idea",
                kind: "design",
                title: "A quick idea",
                difficulty: "easy",
                skills: ["s"],
                sibling: "other-idea",
                rubric: "quick-check",
                statement: "Sketch an idea.",
                answer: "THE IDEA ANSWER",
                hash: "h",
                version: 1,
              },
              {
                id: "pair-sum",
                kind: "coding",
                title: "Pair sum",
                difficulty: "easy",
                skills: ["s"],
                sibling: "other",
                rubric: "design-review",
                statement: "Find two numbers.",
                signature: {
                  function: "pairSum",
                  params: [
                    { name: "nums", type: "int[]" },
                    { name: "target", type: "int" },
                  ],
                  returns: "int[]",
                },
                cases: [],
                hash: "h",
                version: 1,
              },
            ],
          },
        ],
      },
    ],
  } as unknown as ContentResponse;
}

async function render(exerciseId: string, mode?: string) {
  const params = Promise.resolve({
    trackId: "system-design",
    chapterId: "design-basics",
    exerciseId,
  });
  const searchParams = Promise.resolve(mode ? { mode } : {});
  return renderToStaticMarkup(await ExercisePage({ params, searchParams }));
}

const PATH = "/tracks/system-design/chapters/design-basics/exercises";

/** Where the current answer mode tab points */
function currentTab(html: string) {
  const nav = html.slice(html.indexOf('aria-label="Answer mode"'));
  return /<a aria-current="page"[^>]*href="([^"]*)"/.exec(nav)?.[1];
}

describe("exercise page", () => {
  beforeEach(() => {
    api.content = content();
    api.checks = { checks: [] };
    api.rehearsal = { minutes: 30, blocked: null };
  });

  const due = (exerciseId: string) => ({
    checks: [
      {
        id: "c1",
        trackId: "system-design",
        chapterId: "design-basics",
        exerciseId,
        title: "Trip costs",
        kind: "design",
        forTitle: "Webhooks for many customers",
        dueOn: "2026-12-04",
      },
    ],
  });

  it("says it's a transfer check while one is due", async () => {
    api.checks = due("trip-costs");
    expect(await render("trip-costs")).toContain(
      "Transfer check for Webhooks for many customers",
    );
    api.checks = due("first-story");
    expect(await render("trip-costs")).not.toContain("Transfer check");
    api.checks = "down";
    expect(await render("trip-costs")).toContain("Your answer");
  });

  it("shows the statement and the answer box, but not the model answer", async () => {
    const html = await render("trip-costs");
    expect(html).toContain("Trip costs");
    expect(html).toContain("Design an app that splits costs.");
    expect(html).toContain("Your answer");
    expect(html).toContain("Score my answer");
    // Only the draft is the browser's, since a finished answer goes to the account
    expect(html).toContain(
      "Your draft stays in this browser. When you finish, your answer is saved to your account.",
    );
    expect(html).not.toContain("browser only");
    expect(html).not.toContain("THE MODEL ANSWER");
    expect(html).not.toContain("<script>");
    expect(html).toContain(
      'href="/tracks/system-design/chapters/design-basics"',
    );
  });

  it("offers practice and rehearsal as tabs, practice first", async () => {
    const html = await render("trip-costs");
    expect(html).toContain('aria-label="Answer mode"');
    expect(currentTab(html)).toBe(`${PATH}/trip-costs`);
    expect(html).toContain(`href="${PATH}/trip-costs?mode=rehearse"`);
    expect(html).not.toContain("Start rehearsal");
  });

  it("rehearses a design case in 45 minutes, apart from practice", async () => {
    const html = await render("trip-costs", "rehearse");
    expect(currentTab(html)).toBe(`${PATH}/trip-costs?mode=rehearse`);
    expect(html).toContain("Rehearse in 45 minutes");
    expect(html).toContain("Start rehearsal");
    expect(html).toContain("Past rehearsals");
    expect(html).toContain("Design an app that splits costs.");
    expect(html).not.toContain("Score my answer");
    expect(html).not.toContain("Write it the way");
    expect(html).not.toContain("THE MODEL ANSWER");
  });

  it("rehearses a story in 5 minutes", async () => {
    const html = await render("first-story", "rehearse");
    expect(html).toContain("Rehearse in 5 minutes");
    expect(html).not.toContain("THE STORY ANSWER");
  });

  it("has no rehearsal for a rubric without a length", async () => {
    const html = await render("quick-idea", "rehearse");
    expect(html).not.toContain("Answer mode");
    expect(html).not.toContain("Start rehearsal");
    expect(html).toContain("Score my answer");
  });

  it("gives a coding exercise an editor, with rehearsal on its own tab", async () => {
    const html = await render("pair-sum");
    expect(html).toContain("Find two numbers.");
    expect(html).toContain("Run tests");
    expect(html).toContain("TypeScript");
    expect(html).toContain("Python");
    expect(html).toContain(
      "export function pairSum(nums: number[], target: number): number[]",
    );
    // The code shows while the editor loads after the page
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("Score my answer");
    expect(currentTab(html)).toBe(`${PATH}/pair-sum`);
    expect(html).toContain(`href="${PATH}/pair-sum?mode=rehearse"`);
    expect(html).not.toContain("Start rehearsal");
  });

  it("rehearses a coding exercise in 30 minutes, with no editor or tests before it starts", async () => {
    const html = await render("pair-sum", "rehearse");
    expect(currentTab(html)).toBe(`${PATH}/pair-sum?mode=rehearse`);
    expect(html).toContain("Find two numbers.");
    expect(html).toContain("Rehearse in 30 minutes");
    expect(html).toContain("Start rehearsal");
    expect(html).toContain("Past rehearsals");
    expect(html).not.toContain("Run tests");
    expect(html).not.toContain("export function pairSum");
    expect(html).not.toContain("<textarea");
  });

  it("says why a coding rehearsal can't start, in place of the button", async () => {
    api.rehearsal = { minutes: 30, blocked: "chapter-not-practised" };
    const early = await render("pair-sum", "rehearse");
    expect(early).toContain("finished a practice session in this chapter");
    expect(early).not.toContain("Start rehearsal");
    api.rehearsal = { minutes: 30, blocked: "solved" };
    const solved = await render("pair-sum", "rehearse");
    expect(solved).toContain("You&#x27;ve already passed this one");
    expect(solved).toContain("Back to the chapter");
    expect(solved).not.toContain("Start rehearsal");
  });

  it("still offers the start when the check can't be read, since the server decides", async () => {
    api.rehearsal = "down";
    const html = await render("pair-sum", "rehearse");
    expect(html).toContain("Rehearse in 30 minutes");
    expect(html).toContain("Start rehearsal");
  });

  it("is not found for an unknown exercise", async () => {
    await expect(render("nope")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("an exercise with a brief", () => {
  const today = new Date().toISOString().slice(0, 10);

  /** The trip costs exercise with a brief whose one fact was checked that day */
  function withBrief(checkedOn: string) {
    const all = structuredClone(content()) as unknown as {
      tracks: {
        facts?: unknown[];
        chapters: { exercises: Record<string, unknown>[] }[];
      }[];
    };
    const track = all.tracks[0];
    const exercise = track?.chapters[0]?.exercises[0];
    if (!track || !exercise) throw new Error("no exercise");
    track.facts = [
      {
        id: "rounding",
        category: "money",
        claim:
          "Cents are split <img src=x onerror=alert(1)> by largest remainder.",
        sources: [
          { url: "https://example.com/rounding", title: "Rounding rules" },
        ],
        checkedOn,
      },
    ];
    exercise.brief = {
      team: "2 friends who code on weekends",
      load: "40 trips a year",
      latency: "A split shows in under a second",
      budget: "Nothing a month",
      data: "Names and amounts",
      patterns: [
        { id: "split-a-cost", text: "Split one cost between travellers" },
        { id: "who-owes-whom", text: "Show who owes whom" },
      ],
      facts: ["rounding"],
    };
    return all;
  }

  beforeEach(() => {
    api.checks = { checks: [] };
  });

  it("shows the brief, its dated sources, and the record table", async () => {
    api.content = withBrief(today);
    const html = await render("trip-costs");
    expect(html).toContain("Decision record, hard");
    for (const part of [
      "2 friends who code on weekends",
      "40 trips a year",
      "Nothing a month",
      "Facts checked on",
      "Rounding rules",
      "Your options against the brief",
      "Split one cost between travellers",
      "Who knows it",
      "Monthly cost",
      "New things to run",
      "What the review checks",
      "Score my record",
    ]) {
      expect(html, part).toContain(part);
    }
    expect(html).toContain(">AP1</span>");
    expect(html).toContain(">AP2</span>");
    // Three options, each with a name, a pick, and a cell for all five rows
    expect(html.match(/<input type="radio"/g)).toHaveLength(3);
    expect(html.match(/<textarea/g)).toHaveLength(3 * 5 + 3);
  });

  it("writes a fact's words as text and its source as a plain outside link", async () => {
    api.content = withBrief(today);
    const html = await render("trip-costs");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain(
      '<a href="https://example.com/rounding" rel="noopener noreferrer nofollow"',
    );
  });

  it("has no rehearsal for a decision record", async () => {
    api.content = withBrief(today);
    const html = await render("trip-costs", "rehearse");
    expect(html).not.toContain('aria-label="Answer mode"');
    expect(html).toContain("Your options against the brief");
  });

  it("is paused from the day a fact is due, with a way back to the chapter", async () => {
    api.content = withBrief("2020-01-15");
    const html = await render("trip-costs");
    expect(html).toContain("Paused for recheck");
    expect(html).toContain("Facts last checked on Jan 15, 2020.");
    expect(html).toContain("Pick another scenario");
    expect(html).toContain(
      'href="/tracks/system-design/chapters/design-basics"',
    );
    expect(html).not.toContain("Your options against the brief");
    expect(html).not.toContain("<textarea");
  });

  it("is paused when the lessons no longer have one of its facts", async () => {
    const all = withBrief(today);
    if (all.tracks[0]) all.tracks[0].facts = [];
    api.content = all;
    const html = await render("trip-costs");
    expect(html).toContain("Paused for recheck");
    expect(html).not.toContain("Facts last checked on");
  });

  it("leaves an exercise without a brief as a written answer", async () => {
    api.content = withBrief(today);
    const html = await render("first-story");
    expect(html).toContain("Written answer, medium");
    expect(html).not.toContain("Your options against the brief");
  });
});
