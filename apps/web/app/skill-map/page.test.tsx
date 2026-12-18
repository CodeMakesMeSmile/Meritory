import type { SkillProgress } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  content: null as unknown,
  skills: null as unknown,
  asked: [] as string[],
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  unstable_rethrow: () => {},
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({
    id: "1",
    name: "Rowan",
    email: "a@b.test",
    timeZone: "America/Toronto",
  }),
  getContent: async () => api.content,
  getSkills: async (trackId: string) => {
    api.asked.push(trackId);
    if (api.skills === "down") throw new Error("GET skills failed");
    if (api.skills === "slow") return new Promise(() => {});
    return api.skills;
  },
}));

const { default: SkillMap } = await import("./page.tsx");

function content(skillName = "Group items by a key you build") {
  return {
    hash: "h",
    tracks: [
      {
        id: "dsa",
        title: "Data structures and algorithms",
        chapters: [
          {
            id: "arrays",
            title: "Arrays and hashing",
            order: 1,
            skills: [
              { id: "group", name: skillName },
              { id: "costs", name: "Know what each array operation costs" },
            ],
            exercises: [],
          },
        ],
      },
      {
        id: "system-design",
        title: "System design",
        chapters: [
          {
            id: "caching",
            title: "Caching",
            order: 1,
            skills: [{ id: "layers", name: "Pick a cache layer" }],
            exercises: [],
          },
        ],
      },
    ],
  };
}

const progress = (
  skillId: string,
  change: Partial<SkillProgress> = {},
): SkillProgress => ({
  chapterId: "arrays",
  skillId,
  level: "learning",
  downFrom: null,
  recallOnly: true,
  recall: {
    cards: 2,
    unanswered: 0,
    steady: 1,
    days: 2,
    missed: 0,
    missedOn: null,
    retainedFrom: null,
  },
  passes: [],
  ...change,
});

async function page(query: Record<string, string> = {}) {
  const { prelude } = await prerender(
    await SkillMap({ searchParams: Promise.resolve(query) }),
  );
  // Streaming puts empty comments between text parts
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

beforeEach(() => {
  api.content = content();
  api.asked = [];
  api.skills = {
    skills: [
      progress("group", {
        level: "independent",
        recall: { ...progress("group").recall, steady: 2, days: 3 },
      }),
      progress("costs", { downFrom: "independent" }),
    ],
  };
});

describe("Skill map", () => {
  it("links every track, with the first at the bare address", async () => {
    const html = await page();
    expect(html).toMatch(
      /<a aria-current="page"[^>]*href="\/skill-map">DSA<\/a>/,
    );
    expect(html).toMatch(
      /<a class="[^"]*" href="\/skill-map\?track=system-design">System design<\/a>/,
    );
    expect(api.asked).toEqual(["dsa"]);
  });

  it("opens the track in the address, and the first for one it doesn't know", async () => {
    const chosen = await page({ track: "system-design" });
    expect(chosen).toMatch(
      /<a aria-current="page"[^>]*href="\/skill-map\?track=system-design">System design<\/a>/,
    );
    expect(chosen).toContain("Pick a cache layer");
    await page({ track: "nope" });
    expect(api.asked).toEqual(["system-design", "dsa"]);
  });

  it("counts solid skills and starts every chapter closed", async () => {
    const html = await page();
    expect(html).toContain("1 of 2 DSA skills are Independent or Retained");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('aria-expanded="true"');
    expect(html).toMatch(/<ul id="[^"]+" hidden=""/);
    expect(html).toContain(", 1 of 2 skills Independent or Retained</span>");
  });

  it("gives each level in words for screen readers", async () => {
    const html = await page();
    expect(html).toContain('aria-label="Level"');
    expect(html).toContain('aria-valuetext="Independent"');
    expect(html).toContain('aria-valuetext="Learning, down from Independent"');
    expect(html).toMatch(/<meter[^>]*min="0"[^>]*max="3"[^>]*value="1"/);
  });

  it("shows the tracks and the key while the levels load", async () => {
    api.skills = "slow";
    const html = renderToStaticMarkup(
      await SkillMap({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("2 skills in DSA");
    expect(html).toContain("Loading your skill levels");
    expect(html).toContain("What the levels mean");
    expect(html).not.toContain("Arrays and hashing");
  });

  it("says when the levels didn't load, and tries the same track again", async () => {
    api.skills = "down";
    const html = await page({ track: "system-design" });
    expect(html).toContain("Your skill levels didn&#x27;t load");
    expect(html).toContain("1 skill in System design");
    expect(html).toMatch(
      /href="\/skill-map\?track=system-design"[^>]*>Try again/,
    );
  });

  it("says nothing is answered yet on a first visit", async () => {
    api.skills = { skills: [] };
    expect(await page()).toContain(
      "Nothing answered yet. Squares fill as you recall cards and pass exercises.",
    );
  });

  it.each(ATTACKS)(
    "a track of %j in the address opens the first track",
    async (attack) => {
      const html = await page({ track: attack });
      expect(api.asked).toEqual(["dsa"]);
      if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
    },
  );

  it.each(ATTACKS)("a skill named %j renders as text", async (attack) => {
    api.content = content(attack);
    const html = await page();
    expect(html).toContain(escapeHtml(attack));
    if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
  });
});
