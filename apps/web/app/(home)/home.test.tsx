import type {
  ContentResponse,
  RecallDueResponse,
  TodayItem,
} from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  content: null as unknown,
  due: null as unknown,
  interview: null as unknown,
  hours: null as unknown,
  /** Undefined builds the list from the recall counts */
  today: undefined as unknown,
  /** False for an account that has only the sample track */
  lessons: undefined as boolean | undefined,
}));

const BOOK = ["arrays", "pointers"];

/** Today's list as the API ranks recall: chapters in book order */
function recallToday(due: RecallDueResponse) {
  const items: TodayItem[] = due.chapters
    .filter((c) => c.due + c.offered > 0)
    .sort((a, b) => BOOK.indexOf(a.chapterId) - BOOK.indexOf(b.chapterId))
    .map(({ trackId, chapterId, due, offered }) => ({
      kind: "recall",
      trackId,
      chapterId,
      due,
      offered,
    }));
  return list(items);
}

function list(items: TodayItem[]) {
  return {
    today: "2026-12-17",
    top: items.slice(0, 3),
    more: items.slice(3),
    next: null,
  };
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  unstable_rethrow: () => {},
}));
vi.mock("@/lib/server-api", () => ({
  requireMe: async () => ({
    id: "1",
    name: "Rowan",
    email: "a@b.test",
    lessons: api.lessons,
  }),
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
  getToday: async () => {
    if (api.today === "down") throw new Error("GET /v1/today failed");
    if (api.today !== undefined) return api.today;
    if (api.due === "slow") return new Promise(() => {});
    if (api.due === "down") throw new Error("GET /v1/today failed");
    return recallToday(api.due as RecallDueResponse);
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
  api.lessons = undefined;
  api.content = content();
  api.interview = null;
  api.hours = hours(0, 0);
  api.today = undefined;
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
    expect(html).toContain("3 cards due today and 2 new");
    expect(html).toContain("8 new cards");
    expect(html).toContain("5 cards</span>");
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
    expect(html).toContain("<h1");
    expect(html).toContain(">Today</h1>");
    expect(html).toContain("Loading today&#x27;s work");
    expect(html).toContain('class="steps-loader');
    expect(html).not.toContain("Start recall");
    expect(html).toContain("Array basics");
    expect(html).not.toContain("learned");
  });

  it("says new cards arrive tomorrow when nothing comes back", async () => {
    api.due = due({ newLeftToday: 0, chapters: [counts("arrays", 0, 7)] });
    expect(await home()).toContain(
      "You&#x27;ve done today&#x27;s work. Up to 10 new cards arrive tomorrow.",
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

  it("tells an account with only the sample track, and no one else", async () => {
    const note =
      "You have the sample track. The full lessons open when your account is approved.";
    api.due = due();
    expect(await home()).not.toContain(note);
    api.lessons = true;
    expect(await home()).not.toContain(note);
    api.lessons = false;
    expect(await home()).toContain(note);
  });

  it("offers recall for company cards before any chapter is started", async () => {
    api.due = due();
    api.today = list([
      {
        kind: "company",
        jobId: "j1",
        company: "Larkspur Payments",
        due: 0,
        offered: 2,
      },
    ]);
    const html = await home();
    expect(html).toContain("Larkspur Payments");
    expect(html).toContain("2 new company cards");
    expect(html).toContain("Start recall");
    expect(html).toContain("Start with Array basics");
  });

  it("offers the first chapter not started under the queue", async () => {
    api.due = due({ chapters: [counts("arrays", 3, 0)] });
    const html = await home();
    expect(html).toContain("Next up");
    expect(html).toContain("Read Pointer basics");
    expect(html).not.toContain("Start with");
  });

  it("offers the active job's next chapter when Today names one", async () => {
    const book = content();
    book.tracks[0]?.chapters.push(
      chapter("graphs", "Graph basics", 3) as never,
    );
    api.content = book;
    api.due = due({ chapters: [counts("pointers", 3, 0)] });
    api.today = {
      ...recallToday(api.due as RecallDueResponse),
      next: { trackId: "dsa", chapterId: "graphs" },
    };
    const html = await home();
    expect(html).toContain("Read Graph basics");
    expect(html).not.toContain("Read Array basics");
  });

  it("starts a new learner where the active job's plan does", async () => {
    api.due = due({ chapters: [] });
    api.today = {
      ...recallToday(api.due as RecallDueResponse),
      next: { trackId: "dsa", chapterId: "arrays" },
    };
    const html = await home();
    expect(html).toContain("Start with Array basics");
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
    expect(html).toContain("That&#x27;s everything for today");
    expect(html).toContain("4 cards come back tomorrow, plus up to 10 new.");
    expect(html).not.toContain("Start recall");
  });

  it("offers Try again when the cards don't load", async () => {
    api.due = "down";
    const html = await home();
    expect(html).toContain("Today didn&#x27;t load");
    expect(html).toContain("Try again");
    expect(html).toContain("Pointer basics");
    expect(html).not.toContain("learned");
  });

  it("offers Try again when the list doesn't load, and keeps the counts", async () => {
    api.due = due({ chapters: [counts("arrays", 3, 0)] });
    api.today = "down";
    const html = await home();
    expect(html).toContain("Today didn&#x27;t load");
    expect(html).not.toContain("Start recall");
    expect(html).toContain("11 of 21 cards learned");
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
      api.hours = hours(0, 0);
      const words = text(await home());
      expect(words).toContain(
        "This week No practice or recall yet this week. Since Monday.",
      );
    });

    it.each([
      [59, 0],
      [0, 1],
      [30, 29],
    ])(
      "says there's under a minute after %i s of practice and %i s of recall",
      async (practice, recall) => {
        api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
        api.hours = hours(practice, recall);
        const words = text(await home());
        expect(words).toContain(
          "This week Less than a minute so far this week. Since Monday.",
        );
        expect(words).not.toContain("No practice or recall yet");
      },
    );

    it("shows a minute made of two shorter parts, without the split", async () => {
      api.due = due({ chapters: [counts("arrays", 3, 7, 2)] });
      api.hours = hours(40, 40);
      expect(text(await home())).toContain("This week 1 min Since Monday.");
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
});

describe("Today list", () => {
  const words = (html: string) =>
    html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  const check: TodayItem = {
    kind: "check",
    id: "c1",
    trackId: "dsa",
    chapterId: "arrays",
    exerciseId: "pair-gap",
    title: "Seats on the student council",
    exerciseKind: "coding",
    forTitle: "Share the bill",
    dueOn: "2026-12-17",
  };
  const mistakes = (titles: string[]): TodayItem => ({
    kind: "mistakes",
    titles,
    missedOn: "2026-12-15",
    severalDays: false,
    dueOn: "2026-12-17",
  });
  const recall = (chapterId: string, due: number): TodayItem => ({
    kind: "recall",
    trackId: "dsa",
    chapterId,
    due,
    offered: 0,
  });
  const mixed: TodayItem = { kind: "mixed", patterns: 2 };
  const priority: TodayItem = {
    kind: "priority",
    trackId: "dsa",
    chapterId: "pointers",
    skillId: "s",
    exerciseId: "walk-both-ends",
    exerciseKind: "design",
  };
  const rehearsal = (daysLeft: number): TodayItem => ({
    kind: "rehearsal",
    trackId: "dsa",
    chapterId: "pointers",
    exerciseId: "seat-map",
    minutes: 45,
    daysLeft,
  });
  const started = () =>
    due({ chapters: [counts("arrays", 4, 0), counts("pointers", 2, 0)] });

  it("shows three with their reasons, and folds the rest under N more today", async () => {
    api.due = started();
    api.today = list([
      check,
      mistakes(["Share the bill", "A split trip"]),
      recall("arrays", 4),
      recall("pointers", 2),
      mixed,
      priority,
    ]);
    const html = await home();
    const text = words(html);
    expect(text).toContain(
      "Seats on the student council DSA Checks that Share the bill carries over to a new problem DUE Coding",
    );
    expect(text).toContain(
      "Mistakes to recall Missed on Tuesday: Share the bill and A split trip DUE 2 mistakes",
    );
    expect(text).toContain("Array basics DSA 4 cards due today DUE 4 cards");
    // The fold is a disclosure, so it opens by keyboard
    const fold = html.slice(html.indexOf("<details class"));
    expect(fold).toMatch(/^<details class="group"><summary/);
    expect(words(fold)).toMatch(/^ 3 more today Pointer basics/);
    expect(words(fold)).toContain(
      "Mixed practice Mixes 2 patterns you&#x27;ve practised on their own",
    );
    expect(words(fold)).toContain(
      "Skill DSA A skill you&#x27;ve studied but not shown yet Design",
    );
    expect(html).not.toMatch(/<details class="group"[^>]* open/);
    expect(text).toContain("We add up to 10 new cards a day");
    expect(text).toContain("Start recall");
  });

  it("says any checked work counts toward this week, under the three", async () => {
    api.due = started();
    api.today = list([check, recall("arrays", 4), mixed, priority]);
    const text = words(await home());
    expect(text).toContain("Any checked work counts toward this week.");
    expect(text.indexOf("Any checked work")).toBeLessThan(
      text.indexOf("1 more today"),
    );
  });

  it("opens each item's own page, and leaves recall to Start recall", async () => {
    api.due = started();
    api.today = list([
      check,
      mistakes(["Share the bill"]),
      recall("arrays", 4),
    ]);
    let html = await home();
    expect(html).toMatch(
      /<a [^>]*href="\/tracks\/dsa\/chapters\/arrays\/exercises\/pair-gap"/,
    );
    expect(html).toMatch(/<a [^>]*href="\/mistakes\/recall"/);
    expect(html).not.toContain("3 more today");
    expect(html).not.toMatch(
      /<a [^>]*>[^<]*<span[^>]*>[^<]*<span[^>]*>Array basics/,
    );
    api.today = list([mixed, priority]);
    html = await home();
    expect(html).toMatch(/<a [^>]*href="\/practice\/mixed"/);
    expect(html).toContain(
      'href="/tracks/dsa/chapters/pointers/exercises/walk-both-ends"',
    );
  });

  it("shows a timed rehearsal as a row that opens the exercise's Rehearse tab", async () => {
    api.due = started();
    api.today = list([recall("arrays", 4), rehearsal(12), mixed]);
    let html = await home();
    expect(words(html)).toContain(
      "Timed rehearsal DSA Your interview is in 12 days. 45 minutes",
    );
    expect(html).toMatch(
      /<a [^>]*href="\/tracks\/dsa\/chapters\/pointers\/exercises\/seat-map\?mode=rehearse"/,
    );
    // Only the cards are due
    expect(html.match(/>DUE</g)).toHaveLength(1);
    api.today = list([rehearsal(1)]);
    html = await home();
    expect(words(html)).toContain("Your interview is tomorrow.");
    api.today = list([rehearsal(0)]);
    html = await home();
    expect(words(html)).toContain("Your interview is today.");
    expect(html).not.toContain(">DUE<");
  });

  it("tags only due work, and needs no Start recall without cards", async () => {
    api.due = started();
    api.today = list([mixed, priority]);
    const html = await home();
    expect(html).not.toContain(">DUE<");
    expect(html).not.toContain("Start recall");
    expect(html).not.toContain("We add up to 10 new cards a day");
  });

  it("shows a check above Start here before a chapter is started", async () => {
    api.due = due();
    api.today = list([check]);
    const html = await home();
    expect(html).toContain("Seats on the student council");
    expect(html.indexOf("Seats on the student council")).toBeLessThan(
      html.indexOf("Start with Array basics"),
    );
    expect(html).not.toContain("That&#x27;s everything");
  });

  it.each(ATTACKS)("shows a mistake title of %j as text", async (attack) => {
    api.due = started();
    api.today = list([mistakes([attack])]);
    const html = await home();
    expect(html).toContain(escapeHtml(attack));
    if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
  });
});
