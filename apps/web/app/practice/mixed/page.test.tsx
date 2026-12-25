import type {
  ContentResponse,
  MixedPracticeResponse,
} from "@meritory/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  mixed: null as unknown,
  content: null as unknown,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({ id: "1", name: "Rowan", email: "a@b.test" }),
  getContent: async () => api.content ?? content(),
  getSettings: async () => null,
  getMixedPractice: async () => {
    if (api.mixed === "down") throw new Error("GET failed");
    return api.mixed;
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "abc" }),
}));

const { default: MixedPracticePage } = await import("./page.tsx");

const levels = ["Weak.", "Thin.", "Solid.", "Strong."];

const chapter = (id: string, title: string, exercises: unknown[]) => ({
  id,
  title,
  order: id === "hash-maps" ? 1 : 2,
  skills: [{ id: "s", name: "Skill" }],
  explanation: "# Chapter",
  cards: [],
  exercises,
});

function content() {
  return {
    hash: "h",
    tracks: [
      {
        id: "dsa",
        title: "Data structures",
        rubrics: [
          {
            id: "design-review",
            title: "Design review",
            criteria: [{ id: "idea", name: "Idea", scoredBy: "self", levels }],
            pass: { total: 3, lowest: 2 },
            hash: "h",
            version: 1,
          },
        ],
        chapters: [
          chapter("hash-maps", "Lookup tables", [
            {
              id: "change-counter",
              kind: "design",
              title: "Count the change",
              difficulty: "easy",
              skills: ["s"],
              sibling: "other",
              rubric: "design-review",
              statement: "Count each coin once.",
              answer: "THE MODEL ANSWER",
              whyThisPattern: "Each coin is looked up once.",
              hash: "h",
              version: 1,
            },
          ]),
          chapter("pointer-pairs", "Walking two ends", []),
        ],
      },
    ],
  } as unknown as ContentResponse;
}

const PICK: MixedPracticeResponse = {
  pick: {
    trackId: "dsa",
    chapterId: "hash-maps",
    exerciseId: "change-counter",
    lookAlike: { trackId: "dsa", chapterId: "pointer-pairs" },
  },
  patterns: 2,
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const render = async () => renderToStaticMarkup(await MixedPracticePage());

beforeEach(() => {
  api.mixed = PICK;
  api.content = null;
});

describe("mixed practice page", () => {
  it("shows the exercise with its chapter hidden before the answer is in", async () => {
    const html = await render();
    const words = text(html);
    expect(words).toContain("Home / Mixed practice");
    expect(words).toContain("Count the change");
    expect(words).toContain(
      "Written answer, easy. The chapter stays hidden until you finish, so pick the pattern from the problem.",
    );
    expect(words).toContain("Count each coin once.");
    for (const hidden of [
      "Lookup tables",
      "Walking two ends",
      "hash-maps",
      "pointer-pairs",
      "Each coin is looked up once.",
      "THE MODEL ANSWER",
    ]) {
      expect(html, hidden).not.toContain(hidden);
    }
  });

  it("says when mixed practice has nothing to mix yet", async () => {
    api.mixed = { pick: null, patterns: 0 };
    const words = text(await render());
    expect(words).toContain(
      "Mixed practice opens once you've solved an exercise in two chapters that look alike.",
    );
    expect(words).toContain("Back to Home");
  });

  it("offers a retry when the pick doesn't load", async () => {
    api.mixed = "down";
    const html = await render();
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain("Mixed practice didn't load");
    expect(html).toContain('href="/practice/mixed"');
  });

  it("calls a scenario a decision record and shows its brief", async () => {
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
        id: "coin-sizes",
        category: "money",
        claim: "A till holds 5 sizes of coin.",
        sources: [{ url: "https://example.com/coins", title: "Coin sizes" }],
        checkedOn: new Date().toISOString().slice(0, 10),
      },
    ];
    exercise.brief = {
      team: "1 shopkeeper who codes at night",
      load: "200 sales a day",
      latency: "Change shows before the drawer opens",
      budget: "Nothing a month",
      data: "Sale totals, with no names",
      patterns: [
        { id: "count-a-sale", text: "Count the change for one sale" },
        { id: "end-of-day", text: "Total the drawer at closing" },
      ],
      facts: ["coin-sizes"],
    };
    api.content = all;

    const words = text(await render());
    expect(words).toContain(
      "Decision record, easy. The chapter stays hidden until you finish, so pick the pattern from the problem.",
    );
    for (const part of [
      "1 shopkeeper who codes at night",
      "Your options against the brief",
      "Count the change for one sale",
    ]) {
      expect(words, part).toContain(part);
    }
    expect(words).not.toContain("Lookup tables");
  });
});
