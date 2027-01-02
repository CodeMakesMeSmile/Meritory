import { todayUtc } from "@meritory/content";
import type { SkillProgress } from "@meritory/contracts";
import { dayAndYear } from "@meritory/recall-client";
import {
  ATTACKS,
  escapeHtml,
  MISLEADING_URLS,
} from "@meritory/security-testing";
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

// Checked today, so no entry is past its recheck date whenever the tests run
const CHECKED = todayUtc();

const badge = (change: Record<string, unknown> = {}) => ({
  id: "grouping-badge",
  name: "Grouping Badge",
  provider: "Example Arrays Academy",
  link: {
    url: "https://www.example.com/badges/grouping",
    text: "See the Example Arrays Academy badge page",
  },
  skills: ["group"],
  time: "A 20-minute quiz. Free.",
  retakes: "You can try again 7 days after your last attempt",
  studyToo: "Sorting by a key",
  sources: [
    { url: "https://www.example.com/badges/grouping", title: "The badge" },
  ],
  checkedOn: CHECKED,
  ...change,
});

const oneAttempt = (change: Record<string, unknown> = {}) =>
  badge({
    id: "arrays-test",
    name: "Arrays Test",
    link: {
      url: "https://www.example.com/tests/arrays",
      text: "See the Example Arrays Academy test page",
    },
    skills: ["group", "costs"],
    retakes: undefined,
    studyToo: undefined,
    oneAttempt: true,
    ...change,
  });

function content(
  skillName = "Group items by a key you build",
  certifications: unknown[] | undefined = undefined,
) {
  return {
    hash: "h",
    tracks: [
      {
        id: "dsa",
        title: "Data structures and algorithms",
        certifications,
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

  it("gives short track names a full touch area", async () => {
    expect(await page()).toMatch(
      /<a [^>]*class="[^"]*touch-area[^"]*"[^>]*>DSA</,
    );
  });

  it("marks only the current track in high contrast mode", async () => {
    const html = await page();
    const classOf = (name: string) =>
      html.match(new RegExp(`<a [^>]*class="([^"]*)"[^>]*>${name}</a>`))?.[1];
    expect(classOf("DSA")).not.toContain("forced-colors:border-b-0");
    expect(classOf("System design")).toContain("forced-colors:border-b-0");
  });

  it("keeps a gap between titles and squares at every width", async () => {
    const rows = (await page()).match(
      /class="grid grid-cols[^"]*auto\][^"]*"/g,
    );
    expect(rows?.length).toBeGreaterThan(1);
    for (const row of rows ?? []) {
      expect(row).toContain(" gap-x-4");
      expect(row).not.toContain("md:gap-x");
    }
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

describe("Take it further", () => {
  const HIDDEN_LINE =
    "Nothing to suggest for this track right now. Its certificates and badges are hidden until we check each provider&#x27;s page again.";

  const withEntries = (...entries: unknown[]) => {
    api.content = content(undefined, entries);
  };

  /** One entry's markup, from its name to the end of its list item */
  function entry(html: string, name: string) {
    const from = html.indexOf(`>${name}</h3>`);
    expect(from, name).toBeGreaterThan(-1);
    return html.slice(from, html.indexOf("</li>", html.indexOf("<a ", from)));
  }

  it("sits under the track's last chapter, with what ready means", async () => {
    withEntries(badge());
    const html = await page();
    expect(html.indexOf("Take it further</h2>")).toBeGreaterThan(
      html.indexOf("Arrays and hashing"),
    );
    expect(html).toContain(
      "One is ready when every skill it matches is Independent or Retained.",
    );
    expect(html).toContain(
      "Each provider runs its own test and sets its own rules. Meritory isn&#x27;t connected to any of them.",
    );
  });

  it("marks an entry ready in words, and keeps the others with their count", async () => {
    withEntries(badge(), oneAttempt());
    const html = await page();
    const ready = entry(html, "Grouping Badge");
    expect(ready).toContain("Run by Example Arrays Academy");
    expect(ready).toMatch(/>Ready<\/span>/);
    expect(ready).toContain("1 of 1 skill ready");
    expect(ready).toContain("Arrays and hashing:");
    expect(ready).toContain("<li>Group items by a key you build</li>");
    const waiting = entry(html, "Arrays Test");
    expect(waiting).not.toMatch(/>Ready<\/span>/);
    expect(waiting).toContain("1 of 2 skills ready");
    expect(waiting).toContain("Arrays and hashing, both skills");
  });

  it("shows each row the entry has, and leaves out the ones it doesn't", async () => {
    withEntries(badge(), oneAttempt());
    const html = await page();
    const full = entry(html, "Grouping Badge");
    for (const text of [
      '<dt class="text-secondary">Takes</dt>',
      "A 20-minute quiz. Free.",
      '<dt class="text-secondary">Retakes</dt>',
      "You can try again 7 days after your last attempt",
      '<dt class="text-secondary">Study too</dt>',
      "Sorting by a key",
      `${dayAndYear(CHECKED)}`,
    ]) {
      expect(full).toContain(text);
    }
    expect(entry(html, "Arrays Test")).not.toContain("Study too");
  });

  it("says a test allows one attempt before its link", async () => {
    withEntries(oneAttempt());
    const waiting = entry(await page(), "Arrays Test");
    expect(waiting).toContain('<span class="font-semibold">One attempt only');
    expect(waiting).toContain(
      "Wait until both skills are ready.</strong> You can&#x27;t retake this test after you submit it.",
    );
    expect(waiting.indexOf("One attempt only")).toBeLessThan(
      waiting.indexOf("<a "),
    );
    expect(waiting.indexOf("retake this test")).toBeLessThan(
      waiting.indexOf("<a "),
    );
  });

  it("still says so once every skill is ready", async () => {
    withEntries(oneAttempt({ skills: ["group"] }));
    const ready = entry(await page(), "Arrays Test");
    expect(ready).toMatch(/>Ready<\/span>/);
    expect(ready).not.toContain("Wait until");
    expect(ready.indexOf("You can&#x27;t retake this test")).toBeLessThan(
      ready.indexOf("<a "),
    );
  });

  it("links straight to the provider in a new tab, and sends nothing along", async () => {
    withEntries(badge());
    const html = await page();
    const [link] = html.match(/<a [^>]*example\.com[^>]*>/) ?? [];
    expect(link).toContain('href="https://www.example.com/badges/grouping"');
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    expect(link).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain(
      'See the Example Arrays Academy badge page<span class="sr-only"> (opens in a new tab)</span>',
    );
    expect(html).not.toMatch(/example\.com[^"]*[?#]/);
  });

  it.each([
    "http://www.example.com/badges/grouping",
    "https://www.example.com/badges/grouping?ref=meritory",
    "javascript:alert(1)",
    ...MISLEADING_URLS,
  ])("leaves out an entry whose link is %j", async (url) => {
    withEntries(badge({ link: { url, text: "See the badge page" } }));
    const html = await page();
    expect(html).not.toContain("Grouping Badge");
    expect(html).not.toContain(escapeHtml(url));
    expect(html).not.toContain('target="_blank"');
    expect(html).toContain(HIDDEN_LINE);
  });

  it("hides an entry 6 months after it was checked", async () => {
    withEntries(
      badge(),
      oneAttempt({
        checkedOn: `${Number(CHECKED.slice(0, 4)) - 1}${CHECKED.slice(4, 8)}01`,
      }),
    );
    const html = await page();
    expect(html).toContain("Grouping Badge");
    expect(html).not.toContain("Arrays Test");
  });

  it("says so when a track has nothing to suggest", async () => {
    const html = await page({ track: "system-design" });
    expect(html).toContain("Take it further</h2>");
    expect(html).toContain(
      "Nothing to suggest for this track yet. We haven&#x27;t found a free certificate or badge from another provider that tests what it covers. We look again when we recheck the list.",
    );
    expect(html).not.toContain("Each provider runs its own test");
    expect(html).not.toContain("example.com");
  });

  it("says its entries are hidden when every one is past its recheck date", async () => {
    withEntries(
      badge({ checkedOn: "2020-01-01" }),
      oneAttempt({ checkedOn: "2020-01-01" }),
    );
    const html = await page();
    expect(html).toContain("Take it further</h2>");
    expect(html).toContain(HIDDEN_LINE);
    expect(html).not.toContain("Nothing to suggest for this track yet.");
    expect(html).not.toContain("We haven&#x27;t found");
    expect(html).not.toContain("Grouping Badge");
    expect(html).not.toContain("Arrays Test");
    expect(html).not.toContain("Each provider runs its own test");
    expect(html).not.toContain("example.com");
  });

  it("keeps the usual line for a track whose list is empty", async () => {
    withEntries();
    const html = await page();
    expect(html).toContain("Nothing to suggest for this track yet.");
    expect(html).not.toContain(HIDDEN_LINE);
  });

  it("waits for the levels, and stays away when they don't load", async () => {
    withEntries(badge());
    api.skills = "down";
    expect(await page()).not.toContain("Take it further");
  });

  it("never promises a job or says a provider backs Meritory", async () => {
    withEntries(badge(), oneAttempt());
    const html = await page();
    const section = html.slice(html.indexOf("Take it further</h2>"));
    expect(section).not.toMatch(
      /\bjobs?\b|hired|career|guarantee|endorse|partner|official/i,
    );
  });

  it.each(ATTACKS)("an entry written as %j renders as text", async (attack) => {
    withEntries(
      badge({
        name: attack,
        provider: attack,
        time: attack,
        retakes: attack,
        studyToo: attack,
        link: {
          url: "https://www.example.com/badges/grouping",
          text: attack,
        },
      }),
    );
    const html = await page();
    expect(html).toContain(`>${escapeHtml(attack)}</h3>`);
    if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
  });
});
