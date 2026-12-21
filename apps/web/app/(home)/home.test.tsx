import type { ContentResponse, RecallDueResponse } from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  content: null as unknown,
  due: null as unknown,
  interview: null as unknown,
  hours: null as unknown,
  checks: null as unknown,
  mistakes: null as unknown,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({ id: "1", name: "Rowan", email: "a@b.test" }),
  getContent: async () => api.content,
  getDue: async () => {
    if (api.due === "down") throw new Error("GET /v1/recall/due failed");
    if (api.due === "slow") return new Promise(() => {});
    return api.due;
  },
  getInterviewDate: async () => {
    if (api.interview === "down") throw new Error("GET failed");
    return api.interview;
  },
  getTransferChecks: async () => {
    if (api.checks === "down") throw new Error("GET failed");
    return api.checks;
  },
  getMistakes: async () => {
    if (api.mistakes === "down") throw new Error("GET failed");
    return api.mistakes;
  },
  getWeekHours: async () => {
    if (api.hours === "down") throw new Error("GET /v1/hours/week failed");
    return api.hours;
  },
}));

const { default: Home } = await import("./page.tsx");

function chapter(id: string, title: string, order: number) {
  return {
    id,
    title,
    order,
    skills: [{ id: "s", name: "Skill" }],
    explanation: `# ${title}`,
    cards: Array.from({ length: 21 }, (_, i) => ({ id: `c${i}` })),
    exercises: [],
  };
}

function content(arraysTitle = "Array basics") {
  return {
    hash: "h",
    tracks: [
      {
        id: "dsa",
        title: "Data structures and algorithms",
        chapters: [
          chapter("pointers", "Pointer basics", 2),
          chapter("arrays", arraysTitle, 1),
        ],
        rubrics: [],
      },
    ],
  } as unknown as ContentResponse;
}

// The API says how many of the new cards today's allowance covers
function counts(chapterId: string, due: number, fresh: number, offered = 0) {
  return {
    trackId: "dsa",
    chapterId,
    due,
    new: fresh,
    offered,
    learned: 11,
    total: 21,
  };
}

function due(over: Partial<RecallDueResponse> = {}): RecallDueResponse {
  return {
    newLeftToday: 10,
    newCardsPerDay: 10,
    waiting: 0,
    reviewsPerDay: null,
    reviewsLeftToday: null,
    dueTomorrow: 0,
    overdue: 0,
    dayEndsAt: "2026-11-20T09:00:00.000Z",
    chapters: [],
    ...over,
  };
}

/** The whole page once the counts have streamed in */
async function home() {
  const { prelude } = await prerender(
    await Home({ searchParams: Promise.resolve({}) }),
  );
  // Streaming puts empty comments between text parts
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

const hours = (practiceSeconds: number, recallSeconds: number) => ({
  weekStart: "2026-11-30T09:00:00.000Z",
  practiceSeconds,
  recallSeconds,
});

beforeEach(() => {
  api.content = content();
  api.interview = null;
  api.hours = hours(0, 0);
  api.checks = { checks: [] };
  api.mistakes = { mistakes: [] };
});

describe("Home", () => {
  // Pointer basics was started first, so a sitting serves its new cards first
  it("lists due chapters in book order, with the new cards the API says each gets", async () => {
    api.due = due({
      newLeftToday: 10,
      chapters: [counts("pointers", 0, 8, 8), counts("arrays", 3, 7, 2)],
    });
    const html = await home();
    expect(html).toContain("Start recall");
    expect(html).toContain("3 to recall, 2 new");
    expect(html).toContain("8 new</span>");
    expect(html.indexOf("Array basics")).toBeLessThan(
      html.indexOf("Pointer basics"),
    );
    expect(html).toContain("We add up to 10 new cards a day");
  });

  it("says due cards come first once some are overdue", async () => {
    api.due = due({
      newLeftToday: 0,
      overdue: 1,
      chapters: [counts("arrays", 3, 0)],
    });
    expect(await home()).toContain("Due cards come first, oldest first.");
  });

  it("keeps the new card note when lots are due but none are overdue", async () => {
    api.due = due({ newLeftToday: 0, chapters: [counts("arrays", 48, 0)] });
    const html = await home();
    expect(html).not.toContain("Due cards come first");
    expect(html).toContain("We add up to 10 new cards a day");
  });

  it("shows the page while the counts load, with no false counts", async () => {
    api.due = "slow";
    const html = renderToStaticMarkup(
      await Home({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("Due for recall");
    expect(html).toContain("Loading your cards");
    expect(html).toContain('class="steps-loader');
    expect(html).not.toContain("Start recall");
    expect(html).toContain("Array basics");
    expect(html).not.toContain("learned");
  });

  it("says new cards arrive tomorrow when nothing comes back", async () => {
    api.due = due({ newLeftToday: 0, chapters: [counts("arrays", 0, 7)] });
    expect(await home()).toContain(
      "You&#x27;ve done today&#x27;s cards. Up to 10 new cards arrive tomorrow.",
    );
  });

  it("starts a new learner on the first chapter, with what it teaches", async () => {
    api.due = due();
    const html = await home();
    expect(html).toContain("Start with Array basics");
    expect(html).toContain("21 cards");
    expect(html).toContain("You&#x27;ll learn to:");
    expect(html).toContain("<li>Skill</li>");
    expect(html).toContain('href="/tracks/dsa/chapters/arrays"');
    expect(html).toContain("Read Array basics");
    expect(html).toContain("up to 10 new a day");
    expect(html).not.toContain("Start recall");
    expect(html).not.toContain("Next up");
  });

  it("offers the first chapter not started under the queue", async () => {
    api.due = due({ chapters: [counts("arrays", 3, 0)] });
    const html = await home();
    expect(html).toContain("Next up");
    expect(html).toContain("Read Pointer basics");
    expect(html).not.toContain("Start with");
  });

  it("has no Next up once every chapter is started", async () => {
    api.due = due({
      chapters: [counts("arrays", 3, 0), counts("pointers", 0, 0)],
    });
    expect(await home()).not.toContain("Next up");
  });

  it("says when cards come back once today's are done", async () => {
    api.due = due({
      newLeftToday: 0,
      dueTomorrow: 4,
      chapters: [counts("arrays", 0, 7)],
    });
    const html = await home();
    expect(html).toContain("Nothing due right now");
    expect(html).toContain("4 come back tomorrow, plus up to 10 new.");
  });

  it("offers Try again when the cards don't load", async () => {
    api.due = "down";
    const html = await home();
    expect(html).toContain("Your cards didn&#x27;t load");
    expect(html).toContain("Try again");
    expect(html).toContain("Pointer basics");
    expect(html).not.toContain("learned");
  });

  // Once above the tracks and once inside its closed track
  it("draws learned cards as squares", async () => {
    api.due = due({ chapters: [counts("arrays", 0, 0)] });
    const html = await home();
    expect(html).toContain("11 of 21 cards learned");
    expect(html.match(/size-2 border border-accent bg-accent/g)).toHaveLength(
      22,
    );
  });

  it("keeps every track closed, with its chapter count", async () => {
    api.due = due({ chapters: [counts("arrays", 0, 0)] });
    const html = await home();
    expect(html).toContain('<details id="track-dsa"');
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain("2 chapters");
  });

  it("lists 4 chapters in progress, then offers the rest", async () => {
    api.content = {
      hash: "h",
      tracks: [
        {
          id: "dsa",
          title: "Data structures and algorithms",
          chapters: ["a", "b", "c", "d", "e", "f"].map((id, i) =>
            chapter(id, `Chapter ${id}`, i + 1),
          ),
          rubrics: [],
        },
      ],
    } as unknown as ContentResponse;
    const learned = { ...counts("a", 0, 0), learned: 21 };
    api.due = due({
      chapters: [
        learned,
        ...["b", "c", "d", "e", "f"].map((id) => counts(id, 0, 0)),
      ],
    });
    const html = await home();
    // The streamed card comes after the loading one
    const card = html.slice(html.lastIndexOf('id="chapters-heading"'));
    const above = card.slice(0, card.indexOf("<details"));
    expect(above).not.toContain("Chapter a");
    expect(above).toContain("Chapter e");
    expect(above).not.toContain("Chapter f");
    expect(above).toContain("And 1 more in progress");
  });

  it.each(ATTACKS)("a chapter title of %j renders as text", async (attack) => {
    api.content = content(attack);
    api.due = due({ chapters: [counts("arrays", 2, 0)] });
    const html = await home();
    expect(html).toContain(escapeHtml(attack));
    if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
  });
});

describe("Interview line", () => {
  const set = (date: string, status: string) => {
    api.interview = { date, startsOn: null, status, target: 0.9 };
  };

  it("links to Settings while the date is coming up", async () => {
    api.due = due({ chapters: [counts("arrays", 2, 0)] });
    set("2026-12-14", "on");
    const html = await home();
    expect(html).toContain("Interview on December 14");
    expect(html).toContain('href="/settings"');
    set("2027-01-29", "later");
    expect(await home()).toContain("Interview on January 29");
  });

  it("hides once the date has passed, with no date, or when it can't load", async () => {
    api.due = due({ chapters: [counts("arrays", 2, 0)] });
    set("2026-11-14", "passed");
    expect(await home()).not.toContain("Interview on");
    api.interview = { date: null, startsOn: null, status: "none", target: 0.9 };
    expect(await home()).not.toContain("Interview on");
    api.interview = "down";
    const html = await home();
    expect(html).not.toContain("Interview on");
    expect(html).toContain("Array basics");
  });
});

describe("Reviews cap", () => {
  it("says the day is done and how many wait for tomorrow", async () => {
    api.due = due({
      newLeftToday: 0,
      reviewsPerDay: 150,
      reviewsLeftToday: 0,
      waiting: 23,
      chapters: [counts("arrays", 0, 0)],
    });
    const html = await home();
    expect(html).toContain("Done for today");
    expect(html).toContain(
      "That&#x27;s your 150 reviews for today. 23 more are waiting, and they&#x27;ll come first tomorrow.",
    );
    expect(html).not.toContain("Start recall");
  });

  describe("This week", () => {
    const text = (html: string) =>
      html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

    it("shows the hours since Monday, split into practice and recall", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.hours = hours(250 * 60 + 30, 150 * 60);
      const words = text(await home());
      expect(words).toContain(
        "This week 6 h 40 min Practice 4 h 10 min Recall 2 h 30 min Since Monday.",
      );
      expect(words.indexOf("Next up")).toBeLessThan(words.indexOf("This week"));
    });

    it("says when there's no time yet this week", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.hours = hours(59, 0);
      const words = text(await home());
      expect(words).toContain(
        "This week No practice or recall yet this week. Since Monday.",
      );
    });

    it("says when the hours didn't load, and keeps the rest of the page", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.hours = "down";
      const words = text(await home());
      expect(words).toContain(
        "This week This week&#x27;s hours didn&#x27;t load. Reload to try again.",
      );
      expect(words).not.toContain("Since Monday");
      expect(words).toContain("Start recall");
    });
  });

  describe("transfer checks", () => {
    const check = {
      id: "c1",
      trackId: "dsa",
      chapterId: "arrays",
      exerciseId: "pair-gap",
      title: "Seats on the student council",
      kind: "coding",
      forTitle: "Share the bill",
      dueOn: "2026-12-04",
    };

    it("puts a due check first, opening its exercise", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.checks = { checks: [check] };
      const html = await home();
      expect(html).toContain(
        'href="/tracks/dsa/chapters/arrays/exercises/pair-gap"',
      );
      const words = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      expect(words).toContain(
        "Seats on the student council DSA Transfer check for Share the bill DUE Coding",
      );
      expect(words.indexOf("Seats on the student council")).toBeLessThan(
        words.indexOf("Array basics"),
      );
    });

    it("shows a due check above Start here and an empty queue", async () => {
      api.checks = { checks: [{ ...check, kind: "design" }] };
      api.due = due();
      let html = await home();
      expect(html.indexOf("Seats on the student council")).toBeLessThan(
        html.indexOf("Start with"),
      );
      expect(html).toContain("Design</span>");
      api.due = due({ chapters: [counts("arrays", 0, 0)] });
      html = await home();
      expect(html.indexOf("Seats on the student council")).toBeLessThan(
        html.indexOf("No cards due right now"),
      );
      expect(html).not.toContain("Nothing due");
    });

    it("leaves the checks out when they don't load", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.checks = "down";
      const html = await home();
      expect(html).not.toContain("Transfer check");
      expect(html).toContain("Start recall");
    });
  });

  describe("mistakes to recall", () => {
    const mistake = (title: string, over: object = {}) => ({
      id: title,
      title,
      step: "recall-1",
      due: true,
      ...over,
    });
    const words = (html: string) =>
      html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

    it("puts them in one row that opens the recall, after checks and before cards", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.checks = {
        checks: [
          {
            id: "c1",
            trackId: "dsa",
            chapterId: "arrays",
            exerciseId: "council-seats",
            title: "Seats on the student council",
            kind: "coding",
            forTitle: "Share the bill",
            dueOn: "2026-12-04",
          },
        ],
      };
      api.mistakes = {
        mistakes: [
          mistake("Share the bill"),
          mistake("A split trip", { step: "recall-2" }),
          // Not due yet, and a check that has its own row
          mistake("Shared servers", { due: false }),
          mistake("Council seats", { step: "check" }),
        ],
      };
      const html = await home();
      expect(html).toMatch(/<a [^>]*href="\/mistakes\/recall"/);
      const text = words(html);
      expect(text).toContain(
        "Mistakes to recall Share the bill and A split trip DUE 2 mistakes",
      );
      expect(text).not.toContain("Shared servers");
      const at = (part: string) => text.indexOf(part);
      expect(at("Seats on the student council")).toBeLessThan(
        at("Mistakes to recall"),
      );
      expect(at("Mistakes to recall")).toBeLessThan(at("Array basics"));
    });

    it("says only the cards are done while a mistake is due", async () => {
      api.due = due({ chapters: [counts("arrays", 0, 0)] });
      api.mistakes = { mistakes: [mistake("Share the bill")] };
      const text = words(await home());
      expect(text).toContain("Share the bill DUE 1 mistake");
      expect(text).toContain("No cards due right now");
      expect(text).not.toContain("Nothing due");
    });

    it("leaves the row out when nothing's due or it didn't load", async () => {
      api.due = due({ chapters: [counts("arrays", 0, 0)] });
      for (const answer of [
        { mistakes: [mistake("Share the bill", { due: false })] },
        "down",
      ]) {
        api.mistakes = answer;
        const text = words(await home());
        expect(text).not.toContain("Mistakes to recall");
        expect(text).toContain("Nothing due right now");
      }
    });

    it.each(ATTACKS)("shows a title of %j as text", async (attack) => {
      api.due = due();
      api.mistakes = { mistakes: [mistake(attack)] };
      const html = await home();
      expect(html).toContain(escapeHtml(attack));
      if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
    });
  });
});
