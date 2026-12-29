import type { SettingsResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { type ComponentProps, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  owner: false,
  settings: null as unknown,
  theme: undefined as string | undefined,
  counts: null as unknown,
  signInMethods: null as unknown,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (api.theme ? { value: api.theme } : undefined),
  }),
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({
    id: "1",
    name: "Rowan",
    email: "a@b.test",
    timeZone: "America/Toronto",
    owner: api.owner,
    signInMethods: api.signInMethods,
  }),
  getContent: async () => ({
    hash: "h",
    tracks: [
      {
        id: "dsa",
        title: "Data structures and algorithms",
        chapters: [{ id: "arrays", title: "Arrays", order: 1, cards: [] }],
      },
    ],
  }),
  getSettings: async () => api.settings,
  getResetCounts: async () => {
    if (!api.counts) throw new Error("GET /v1/me/progress failed with 500");
    return api.counts;
  },
}));

const { default: SettingsPage } = await import("./page.tsx");
const { SettingsCards } = await import("./settings-cards.tsx");

const SUGGESTED: SettingsResponse["settings"] = {
  newCardsPerDay: 10,
  trackNewLimits: {},
  reviewsPerDay: null,
  recallTarget: 90,
  interviewTarget: 95,
  interviewWeeks: 4,
  dayStartsAt: 4,
  followDeviceTimeZone: true,
  rehearsalMinutes: { designReview: 45, classDesign: 45, storyAnswer: 5 },
  codeLanguage: "typescript",
};

function response(over: Partial<SettingsResponse> = {}): SettingsResponse {
  return {
    settings: SUGGESTED,
    suggested: SUGGESTED,
    timeZone: "America/Toronto",
    interview: { date: null, startsOn: null, status: "none", target: 0.9 },
    ...over,
  };
}

const NONE = { cards: 0, attempts: 0, mistakes: 0, marks: 0 };

const open = (params: Record<string, string> = {}) =>
  SettingsPage({ searchParams: Promise.resolve(params) });

const page = async () =>
  renderToStaticMarkup(await open()).replaceAll("<!-- -->", "");

beforeEach(() => {
  api.settings = response();
  api.theme = undefined;
  api.owner = false;
  api.counts = { tracks: [], everything: NONE };
  api.signInMethods = {
    passwordSetAt: "2026-11-03T12:00:00.000Z",
    providers: [],
    available: [],
    passkeys: [],
  };
});

describe("Settings", () => {
  it("shows every card at the suggested values", async () => {
    const html = await page();
    for (const title of [
      "Daily recall",
      "Interview date",
      "Practice",
      "On this device",
      "Your data",
      "Reset settings",
      "Reset progress",
    ]) {
      expect(html).toContain(`>${title}</h2>`);
    }
    expect(html).toMatch(/aria-current="page"[^>]*href="\/settings"/);
    expect(html).toContain(
      "Suggested: 10. At 10, expect around 100 reviews a day once you&#x27;ve settled in.",
    );
    expect(html).toContain("None set. Every track draws from the 10 above.");
    expect(html).toContain("No cap. Every card that&#x27;s due shows up.");
    expect(html).toContain('<option value="4" selected="">4:00 a.m.</option>');
    expect(html).not.toContain("Use suggested");
    expect(html).not.toContain("Remove date");
  });

  it("explains the keys with their choice, only where a mouse or trackpad runs them", async () => {
    const html = await page();
    const id = html.match(
      /<fieldset[^>]*aria-describedby="([^"]+)"[^>]*><legend[^>]*>Keyboard shortcuts<\/legend>/,
    )?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(
      `<p id="${id}" class="text-small text-secondary">Space shows the answer, and the number keys rate it.</p>`,
    );
    expect(html).toContain(
      '<div class="hidden any-pointer-fine:block"><fieldset',
    );
  });

  it("opens saved track limits and the cap, and offers the suggested value", async () => {
    api.settings = response({
      settings: {
        ...SUGGESTED,
        newCardsPerDay: 20,
        trackNewLimits: { dsa: 0 },
        reviewsPerDay: 150,
        recallTarget: 75,
      },
    });
    const html = await page();
    expect(html).toContain("Use suggested");
    expect(html).toContain(
      "Each limit comes out of the 20 a day. Leave one empty for no limit.",
    );
    expect(html).toContain(
      "Paused. No new data structures and algorithms cards until you change this.",
    );
    expect(html).toContain('value="150"');
    expect(html).toContain("Remove the cap");
    expect(html).toContain(
      "Suggested: 90%. At 75%, you&#x27;ll forget more between reviews, and relearning them adds work.",
    );
  });

  it("names the learner's own targets for a date that's on", async () => {
    api.settings = response({
      settings: { ...SUGGESTED, recallTarget: 85, interviewTarget: 92 },
      interview: {
        date: "2026-12-14",
        startsOn: "2026-11-16",
        status: "on",
        target: 0.92,
      },
    });
    const html = await page();
    expect(html).toContain('value="2026-12-14"');
    expect(html).toContain(
      "On now. Until December 14, cards come back a bit sooner, aiming for 92% recall instead of 85%.",
    );
    expect(html).toContain("Remove date");
  });

  it("shows the active job's date, changed on its plan, with no date field", async () => {
    api.settings = response({
      interview: {
        date: "2027-01-12",
        startsOn: "2026-12-15",
        status: "on",
        target: 0.95,
        job: {
          id: "j1",
          title: "Backend Developer",
          company: "Larkspur Payments",
        },
      },
    });
    const html = await page();
    expect(html).toContain(
      "January 12, 2027, from your active job, Backend Developer at Larkspur Payments.",
    );
    expect(html).toContain('href="/jobs/j1/plan"');
    expect(html).not.toContain('id="interview-date"');
    expect(html).not.toContain("Remove date");
  });

  it("offers the learner's data as a file, just before Reset settings", async () => {
    const html = await page();
    const card = html.indexOf(">Your data</h2>");
    expect(card).toBeGreaterThan(html.indexOf(">On this device</h2>"));
    expect(card).toBeLessThan(html.indexOf(">Reset settings</h2>"));
    expect(html).toContain(
      '<p class="text-small text-secondary">Download a copy of your practice, recall history, marks, and account details as a JSON file.</p>',
    );
    expect(html).toMatch(
      /<button type="button" class="focus-ring text-link text-gold hover:underline flex h-control items-center self-start disabled:cursor-progress">Download your data<\/button>/,
    );
  });

  it("puts Reset progress last, with each started track by its title", async () => {
    const counts = { cards: 84, attempts: 12, mistakes: 5, marks: 46 };
    api.counts = {
      tracks: [{ trackId: "dsa", counts }],
      everything: counts,
    };
    const html = await page();
    expect(html.indexOf(">Reset progress</h2>")).toBeGreaterThan(
      html.indexOf(">Reset settings</h2>"),
    );
    expect(html).toContain(">Reset all settings</button>");
    expect(html).toContain(
      '<option value="dsa">Data structures and algorithms</option>',
    );
  });

  it("still loads when the counts don't, and says so on the card", async () => {
    api.counts = null;
    const html = await page();
    expect(html).toContain(">Daily recall</h2>");
    expect(html).toContain(
      "Your progress didn&#x27;t load, so nothing can be reset right now. Reload to try again.",
    );
    expect(html).not.toContain("What to reset");
  });

  describe("coming back from confirming it's you", () => {
    /** What the cards are told about the person who came back */
    const cards = async (params: Record<string, string>) => {
      const find = (
        node: ReactNode,
      ): ComponentProps<typeof SettingsCards> | undefined => {
        if (Array.isArray(node)) {
          return node.map(find).find((found) => found !== undefined);
        }
        if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
        if (node.type === SettingsCards) {
          return node.props as ComponentProps<typeof SettingsCards>;
        }
        return find(node.props.children);
      };
      return find(await open(params));
    };

    it("carries on only for the account that asked", async () => {
      expect((await cards({ confirmed: "1" }))?.confirmed).toBe(true);
      expect((await cards({ confirmed: "2" }))?.confirmed).toBe(false);
      expect((await cards({ confirmed: "" }))?.confirmed).toBe(false);
      expect((await cards({}))?.confirmed).toBe(false);
    });

    it("knows how someone without a password signs in again", async () => {
      expect((await cards({}))?.account).toEqual({
        id: "1",
        owner: false,
        signInWith: null,
      });
      api.owner = true;
      api.signInMethods = {
        passwordSetAt: null,
        providers: [{ id: "github", linkedAt: "2026-11-03T12:00:00.000Z" }],
        available: ["github"],
        passkeys: [],
      };
      expect((await cards({}))?.account).toEqual({
        id: "1",
        owner: true,
        signInWith: "github",
      });
    });
  });

  it("shows the theme this browser picked", async () => {
    api.theme = "dark";
    const html = await page();
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="dark"/);
  });

  it("links the owner, and only the owner, to Approved accounts", async () => {
    expect(await page()).not.toContain("/settings/approved");
    api.owner = true;
    const html = await page();
    expect(html).toContain('href="/settings/approved"');
    expect(html).toContain("Approved accounts");
  });

  it("escapes a stored time zone as text", async () => {
    for (const attack of ATTACKS) {
      api.settings = response({
        timeZone: attack,
        settings: { ...SUGGESTED, followDeviceTimeZone: false },
      });
      const html = await page();
      expect(html).toContain(`${escapeHtml(attack)}, picked by you`);
    }
  });
});
