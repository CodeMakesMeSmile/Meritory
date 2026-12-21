import type { Mistake } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ mistakes: null as unknown }));

vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({
    id: "1",
    name: "Rowan",
    email: "a@b.test",
    timeZone: "America/Toronto",
  }),
  getContent: async () => ({
    hash: "h",
    tracks: [
      { id: "dsa", title: "Data structures and algorithms", chapters: [] },
    ],
  }),
  getMistakes: async () => {
    if (api.mistakes === "down") throw new Error("GET failed");
    if (api.mistakes === "slow") return new Promise(() => {});
    return { mistakes: api.mistakes };
  },
}));

const { default: Mistakes } = await import("./page.tsx");

const ref = (exerciseId: string, title: string) => ({
  trackId: "dsa",
  chapterId: "arrays",
  exerciseId,
  title,
});
const SHARE_BILL = ref("share-the-bill", "Share the bill");

function mistake(change: Partial<Mistake> = {}): Mistake {
  return {
    id: "m1",
    ...SHARE_BILL,
    cardId: null,
    missedOn: "2026-12-01",
    cause: "code-bug",
    line: "Hand out the spare cents last.",
    lineFor: SHARE_BILL,
    recall1On: null,
    recall2On: null,
    step: "recall-1",
    dueOn: "2026-12-02",
    due: true,
    check: null,
    ...change,
  };
}

async function page() {
  const { prelude } = await prerender(await Mistakes());
  // Streaming puts empty comments between text parts
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

const CHECK_DUE = {
  id: "m2",
  recall1On: "2026-11-28",
  recall2On: "2026-11-30",
  step: "check",
  check: ref("council-seats", "Seats on the student council"),
} as const;

beforeEach(() => {
  api.mistakes = [mistake(), mistake(CHECK_DUE)];
});

describe("Mistakes", () => {
  it("comes second in the main menu", async () => {
    const html = await page();
    expect(html).toMatch(
      /<a aria-current="page"[^>]*href="\/mistakes">Mistakes<\/a>/,
    );
    const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    const links = [...nav.matchAll(/href="([^"]+)"/g)].map(([, href]) => href);
    expect(links).toEqual([
      "/",
      "/mistakes",
      "/skill-map",
      "/progress",
      "/settings",
      "/account",
    ]);
  });

  it("counts what's open and due, and starts only the recalls", async () => {
    const html = await page();
    expect(html).toContain("2 open, 2 due today");
    expect(html).toMatch(
      /<a [^>]*href="\/mistakes\/recall">Recall 1 mistake<\/a>/,
    );
  });

  it("leaves the button out when only transfer checks are due", async () => {
    api.mistakes = [mistake(CHECK_DUE)];
    const html = await page();
    expect(html).toContain("1 open, 1 due today");
    expect(html).not.toContain("/mistakes/recall");
  });

  it("starts a transfer check at its exercise", async () => {
    expect(await page()).toMatch(
      /<a [^>]*href="\/tracks\/dsa\/chapters\/arrays\/exercises\/council-seats">Start Seats on the student council<\/a>/,
    );
  });

  it("gives each step in words, with the drawn version hidden from screen readers", async () => {
    const html = await page();
    expect(html).toContain('<th scope="col" class="w-42 font-normal">');
    expect(html).toContain('<span class="sr-only">Due today</span>');
    expect(html).toContain(
      '<span class="sr-only">2 days after Recall 1</span><span aria-hidden="true">2 days later</span>',
    );
    expect(html).toContain("Done November 28");
  });

  it("sends a card due today to Recall, and leaves it out of the button", async () => {
    api.mistakes = [
      mistake(),
      mistake({
        id: "c1",
        exerciseId: null,
        cardId: "why-shares",
        title: "Why save each share?",
        cause: null,
        line: null,
        lineFor: null,
      }),
    ];
    const html = await page();
    expect(html).toContain("2 open, 2 due today");
    expect(html).toContain("Card missed on 3 different days");
    expect(html).toMatch(/<a [^>]*href="\/recall">Open Recall<\/a>/);
    expect(html).toMatch(
      /<a [^>]*href="\/mistakes\/recall">Recall 1 mistake<\/a>/,
    );
  });

  it("says so when there's nothing to fix", async () => {
    api.mistakes = [];
    const html = await page();
    expect(html).toContain("Nothing to fix right now");
    expect(html).toContain(
      "An exercise you miss waits here for its first recall the next day. A card you miss on 3 different days comes here too.",
    );
    expect(html).not.toContain("due today");
    expect(html).not.toContain("<table");
  });

  it("offers another try when the mistakes don't load", async () => {
    api.mistakes = "down";
    const html = await page();
    expect(html).toContain("Your mistakes didn&#x27;t load");
    expect(html).toMatch(/<a [^>]*href="\/mistakes">Try again<\/a>/);
  });

  it("shows the heading and a loader while they load", async () => {
    api.mistakes = "slow";
    const html = renderToStaticMarkup(await Mistakes());
    expect(html).toContain("Mistakes</h1>");
    expect(html).toContain("Loading your mistakes");
  });

  it("uses no inline styles, which the content policy blocks", async () => {
    expect(await page()).not.toContain("style=");
  });

  it("shows titles and causes as plain text", async () => {
    for (const attack of ATTACKS) {
      api.mistakes = [
        mistake({
          ...CHECK_DUE,
          title: attack,
          cause: attack,
          check: ref(attack, attack),
        }),
      ];
      const html = await page();
      expect(html, attack).toContain(`Start ${escapeHtml(attack)}</a>`);
      expect(html, attack).not.toMatch(/<(script|img|svg onload|iframe)/i);
      expect(html, attack).not.toMatch(/href="(javascript|data|https?):/i);
    }
  });
});
