import type { ProgressResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  content: null as unknown,
  progress: null as unknown,
}));

vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("@/lib/server-api", () => {
  const answer = async (value: unknown) => {
    if (value === "down") throw new Error("GET failed");
    if (value === "slow") return new Promise(() => {});
    return value;
  };
  return {
    requireMe: async () => ({
      id: "1",
      name: "Rowan",
      email: "a@b.test",
      timeZone: "America/Toronto",
    }),
    getContent: () => answer(api.content),
    getProgress: () => answer(api.progress),
  };
});

const { default: Progress } = await import("./page.tsx");

const content = (title = "System design") => ({
  hash: "h",
  tracks: [
    { id: "dsa", title: "Data structures and algorithms", chapters: [] },
    { id: "design", title, chapters: [] },
  ],
});

const progress = (
  change: Partial<ProgressResponse> = {},
): ProgressResponse => ({
  recall: {
    answered: 46,
    recalled: 37,
    missedThisWeek: 5,
    dueToday: 14,
    target: 90,
  },
  tracks: [
    {
      trackId: "dsa",
      exercises: { finished: 14, passed: 9 },
      transferChecks: { finished: 3, passed: 2 },
      scoredBy: "tests",
    },
    {
      trackId: "design",
      exercises: { finished: 2, passed: 1 },
      transferChecks: { finished: 0, passed: 0 },
      scoredBy: "self",
    },
  ],
  ranks: [
    { trackId: "dsa", rank: "checked", recheckDue: false },
    { trackId: "design", rank: "draft", recheckDue: false },
  ],
  gates: {
    firstTries: { passed: 3, goal: 8 },
    rehearsals: { passed: 1, goal: 3 },
  },
  ...change,
});

async function page() {
  const { prelude } = await prerender(await Progress());
  // Streaming puts empty comments between text parts
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.content = content();
  api.progress = progress();
});

describe("Progress", () => {
  it("is the current page in the main menu, before Settings", async () => {
    const html = await page();
    expect(html).toMatch(
      /<a aria-current="page"[^>]*href="\/progress">Progress<\/a>/,
    );
    expect(html.indexOf('href="/skill-map"')).toBeLessThan(
      html.indexOf('href="/progress"'),
    );
    expect(html.indexOf('href="/progress"')).toBeLessThan(
      html.indexOf('href="/settings"'),
    );
  });

  it("shows the share recalled with the answers behind it", async () => {
    const html = await page();
    expect(html).toContain("80% recalled. Your target is 90%.");
    expect(html).toContain("14 cards due today");
    expect(html).toContain("5 missed this week");
    expect(html).toContain(
      "From 46 answers. Only your first answer to a card each day counts.",
    );
  });

  it("draws the scale without inline styles, which the content policy blocks", async () => {
    const html = await page();
    expect(html).toContain('<rect width="80%"');
    expect(html).not.toContain("style=");
  });

  it("ties every practice value to its track and column", async () => {
    const html = await page();
    for (const column of [
      "Track",
      "Exercises passed",
      "Transfer checks",
      "Scored by",
    ]) {
      expect(html).toMatch(
        new RegExp(`<th scope="col"[^>]*>${column}</th>`, "u"),
      );
    }
    expect(html).toMatch(
      /<th scope="row"[^>]*>DSA<\/th><td>9 of 14<\/td><td>2 of 3<\/td><td>Tests<\/td>/,
    );
    expect(html).toMatch(
      /<th scope="row"[^>]*>System design<\/th><td>1 of 2<\/td><td>None yet<\/td><td>You<\/td>/,
    );
  });

  it("shows the goals without saying anyone is ready", async () => {
    api.progress = progress({
      gates: {
        firstTries: { passed: 8, goal: 8 },
        rehearsals: { passed: 3, goal: 3 },
      },
    });
    const html = await page();
    expect(html).toContain("8 of 8");
    expect(html).toContain("3 of 3");
    expect(html).toContain("They can&#x27;t tell you how an interview will go");
    expect(html).not.toMatch(/you(&#x27;|')re ready/i);
  });

  it("says what will show here before anything is finished", async () => {
    api.progress = progress({
      recall: {
        answered: 0,
        recalled: 0,
        missedThisWeek: 0,
        dueToday: 0,
        target: 90,
      },
      tracks: [],
    });
    const html = await page();
    expect(html).toContain(
      "No cards recalled in the last 30 days. Your results show here once you recall some.",
    );
    expect(html).toContain("No exercises finished in the last 30 days.");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("% recalled");
    expect(html).toContain("Readiness gates");
  });

  it("shows only the heading while everything loads", async () => {
    api.progress = "slow";
    const html = renderToStaticMarkup(await Progress());
    expect(html).toContain("Recall and practice from the last 30 days");
    expect(html).toContain("Loading your progress");
    expect(html).not.toContain("Readiness gates");
  });

  it.each(["content", "progress"] as const)(
    "fails as a whole when the %s doesn't load",
    async (part) => {
      api[part] = "down";
      const html = await page();
      expect(html).toContain("Your progress didn&#x27;t load");
      expect(html).toMatch(/href="\/progress"[^>]*>Try again/);
      expect(html).not.toContain("Readiness gates");
      expect(html).not.toContain("% recalled");
    },
  );

  it.each(ATTACKS)("a track named %j renders as text", async (attack) => {
    api.content = content(attack);
    const html = await page();
    expect(html).toContain(escapeHtml(attack));
    if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
  });
});
