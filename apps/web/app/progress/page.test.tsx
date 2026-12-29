import type {
  MarksResponse,
  ProgressResponse,
  RecordResponse,
  Stamp,
} from "@meritory/contracts";
import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { prerender } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  content: null as unknown,
  progress: null as unknown,
  record: null as unknown,
  marks: null as unknown,
  stamps: null as unknown,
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
    getRecord: () => answer(api.record),
    getMarks: () => answer(api.marks),
    getStamps: () => answer(api.stamps),
  };
});

const { default: Progress } = await import("./page.tsx");

const content = (title = "System design", exercise = "A cache for prices") => ({
  hash: "h",
  tracks: [
    { id: "dsa", title: "Data structures and algorithms", chapters: [] },
    {
      id: "design",
      title,
      chapters: [
        {
          id: "caching",
          skills: [{ id: "consistent-hashing", name: "Consistent hashing" }],
          exercises: [{ id: "price-cache", title: exercise }],
        },
      ],
    },
  ],
});

const rehearsal = (
  change: Partial<ProgressResponse["rehearsals"][number]> = {},
): ProgressResponse["rehearsals"][number] => ({
  trackId: "design",
  chapterId: "caching",
  exerciseId: "price-cache",
  finishedAt: "2026-12-15T15:50:00.000Z",
  passed: true,
  total: 7,
  max: 8,
  ranOut: false,
  secondsLeft: 360,
  ...change,
});

const record = (change: Partial<RecordResponse> = {}): RecordResponse => ({
  daysOnRecord: 23,
  bestRun: 41,
  goal: 3,
  nextGoal: null,
  thisWeek: { start: "2026-12-21", practiceDays: 2, goal: 3, away: false },
  awayWeeksLeft: 2,
  awayWeeks: [],
  weeklySummary: false,
  reminderDay: null,
  ...change,
});

const marks = (change: Partial<MarksResponse> = {}): MarksResponse => ({
  weeks: Array.from({ length: 9 }, (_, i) => ({
    start: `2026-10-${String(26 + i).padStart(2, "0")}`,
    marks: 45,
  })),
  thisWeek: 36,
  average: 45,
  ...change,
});

const stamps = (list: Stamp[] = []) => ({ stamps: list });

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
  rehearsals: [],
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
  api.record = record();
  api.marks = marks();
  api.stamps = stamps();
});

/** Words that would make a quiet reset read as a loss */
const LOSS = /\b(lost|lose|broke|broken|missed your|streak|failed)\b/i;

/** Only the Record card, so the rail's copy of the count doesn't answer for it */
const recordCard = (html: string) =>
  html.slice(
    html.indexOf('id="record-heading"'),
    html.indexOf("</section>", html.indexOf('id="record-heading"')),
  );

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

  it("says new cards count later when only new ones were answered", async () => {
    const recall = {
      answered: 0,
      answeredAny: true,
      recalled: 0,
      missedThisWeek: 0,
      dueToday: 0,
      target: 90,
    };
    api.progress = progress({ recall });
    const html = await page();
    expect(html).toContain(
      "No reviews yet. New cards count here once they come back for review.",
    );
    expect(html).not.toContain("No cards recalled");
    expect(html).not.toContain("% recalled");
  });

  it("shows only the heading while everything loads", async () => {
    api.progress = "slow";
    const html = renderToStaticMarkup(await Progress());
    expect(html).toContain(
      "Recall, practice, and rehearsals from the last 30 days",
    );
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

/** Only the Rehearsals section, so other tables and lists don't answer for it */
const rehearsalsSection = (html: string) =>
  html.slice(
    html.indexOf('id="rehearsals-heading"'),
    html.indexOf("</section>", html.indexOf('id="rehearsals-heading"')),
  );

describe("Rehearsals", () => {
  const two = [
    rehearsal(),
    rehearsal({
      finishedAt: "2026-12-02T03:30:00.000Z",
      passed: false,
      total: 4,
      ranOut: true,
      secondsLeft: 0,
    }),
  ];

  it("sits under Practice as its own section, not inside skill levels", async () => {
    api.progress = progress({ rehearsals: two });
    const html = await page();
    expect(html.indexOf('id="practice-heading"')).toBeLessThan(
      html.indexOf('id="rehearsals-heading"'),
    );
    expect(html).toMatch(/<h2 id="rehearsals-heading"[^>]*>Rehearsals<\/h2>/);
  });

  it("gives each rehearsal a table row with its date, result, and time", async () => {
    api.progress = progress({ rehearsals: two });
    const section = rehearsalsSection(await page());
    for (const column of ["Date", "Exercise", "Result", "Time"]) {
      expect(section).toMatch(
        new RegExp(`<th scope="col"[^>]*>${column}</th>`, "u"),
      );
    }
    const rows = section.match(/<tr[^>]*>.*?<\/tr>/gu)?.slice(1) ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(
      /<td[^>]*>Dec 15<\/td><th scope="row"[^>]*>A cache for prices<\/th><td[^>]*>Pass, 7 of 8<\/td><td[^>]*>Finished with 6 minutes left<\/td>/,
    );
    // 10:30 p.m. on December 1 in Toronto
    expect(rows[1]).toMatch(
      /<td[^>]*>Dec 1<\/td><th scope="row"[^>]*>A cache for prices<\/th><td[^>]*>Not a pass yet, 4 of 8<\/td><td[^>]*>Ran out of time<\/td>/,
    );
  });

  it("stacks the same rows as a list where the table doesn't fit", async () => {
    api.progress = progress({ rehearsals: two });
    const section = rehearsalsSection(await page());
    const items = section.match(/<li[^>]*>.*?<\/li>/gu) ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]).toMatch(/<h3[^>]*>A cache for prices<\/h3>/);
    for (const [label, value] of [
      ["Date", "Dec 15"],
      ["Result", "Pass, 7 of 8"],
      ["Time", "Finished with 6 minutes left"],
    ]) {
      expect(items[0]).toMatch(
        new RegExp(`<dt[^>]*>${label}</dt><dd[^>]*>${value}</dd>`, "u"),
      );
    }
    expect(section).toMatch(/<table[^>]*class="hidden [^"]*@2xl:table"/);
    expect(section).toMatch(/<ul[^>]*class="[^"]*@2xl:hidden"/);
  });

  it("explains a rehearsal without colour or loss words", async () => {
    api.progress = progress({ rehearsals: two });
    const section = rehearsalsSection(await page());
    expect(section).toContain(
      "A rehearsal is one timed go at a problem, with no hints. Results show here for 30 days and don&#x27;t change your skill levels.",
    );
    expect(section).not.toMatch(LOSS);
    expect(section).not.toMatch(/text-(danger|success|gold)/);
  });

  it("says so plainly when there are no rehearsals", async () => {
    const section = rehearsalsSection(await page());
    expect(section).toContain("No rehearsals in the last 30 days");
    expect(section).toContain(
      "A rehearsal is one timed go at a problem, with no hints. Start one from the Rehearse tab on an exercise, and the result shows here.",
    );
    expect(section).not.toContain("<table");
    expect(section).not.toContain("<li");
    expect(section).not.toMatch(LOSS);
  });

  it("keeps a rehearsal whose exercise the lessons no longer have, without its title", async () => {
    api.progress = progress({
      rehearsals: [rehearsal({ exerciseId: "retired" }), rehearsal()],
    });
    const section = rehearsalsSection(await page());
    // The heading row and one for each rehearsal
    expect(section.match(/<tr/gu)).toHaveLength(3);
    expect(section).toContain(
      escapeHtml("An exercise that's no longer in your lessons"),
    );
    expect(section).not.toContain("No rehearsals in the last 30 days");
  });

  it("loads with an API from before the list", async () => {
    const { rehearsals: _none, ...older } = progress();
    api.progress = older as ReturnType<typeof progress>;
    const section = rehearsalsSection(await page());
    expect(section).toContain("No rehearsals in the last 30 days");
  });

  it.each(ATTACKS)("an exercise named %j renders as text", async (attack) => {
    api.content = content("System design", attack);
    api.progress = progress({ rehearsals: [rehearsal()] });
    const html = await page();
    expect(html).toContain(escapeHtml(attack));
    if (/[<>"']/.test(attack)) expect(html).not.toContain(attack);
  });
});

describe("Record, ranks, and stamps", () => {
  it("starts empty for a new person, with every track at Draft", async () => {
    api.record = record({
      daysOnRecord: 0,
      bestRun: 0,
      thisWeek: { start: "2026-12-21", practiceDays: 0, goal: 3, away: false },
    });
    api.marks = marks({
      weeks: marks().weeks.map((week) => ({ ...week, marks: 0 })),
      thisWeek: 0,
      average: 0,
    });
    api.progress = progress({
      ranks: [
        { trackId: "dsa", rank: "draft", recheckDue: false },
        { trackId: "design", rank: "draft", recheckDue: false },
      ],
    });
    const html = await page();
    const card = recordCard(html);
    expect(card).toContain("Goal: 3 days a week");
    expect(card).toContain("0 days on record");
    expect(card).toContain("Your record starts with your first checked work.");
    expect(card).toContain("0 of 3 days");
    expect(card).toContain(
      "Once you have a few weeks, the scale compares each week with your own average.",
    );
    expect(html).toContain("Ranks come from skill levels. A rank never drops.");
    expect(html.match(/>Draft</g)).toHaveLength(2);
    expect(html).toContain("None yet");
    expect(html).toContain(
      "Stamps appear here with their date when you reach a milestone.",
    );
    expect(html).not.toMatch(LOSS);
  });

  it("shows an ended run as 0 with the best run kept, and no loss message", async () => {
    api.record = record({
      daysOnRecord: 0,
      bestRun: 41,
      thisWeek: { start: "2026-12-21", practiceDays: 0, goal: 3, away: false },
    });
    api.marks = marks({ thisWeek: 0 });
    const html = await page();
    const card = recordCard(html);
    expect(card).toContain("0 days on record");
    expect(card).toContain(
      "Best run: 41 days. A new run starts with your next practice day.",
    );
    expect(card).toContain(
      "The scale compares this week with your 8-week average of 45 marks.",
    );
    expect(html).not.toMatch(LOSS);
  });

  it("says an Away week counts neither way, without squares for it", async () => {
    api.record = record({
      thisWeek: { start: "2026-12-21", practiceDays: 0, goal: 3, away: true },
      awayWeeksLeft: 1,
    });
    const html = await page();
    const card = recordCard(html);
    expect(card).toContain("23 days on record");
    expect(card).toContain(
      "Best run: 41 days. This week is Away, so it counts neither way.",
    );
    expect(card).toMatch(/>This week<\/span><span[^>]*>Away<\/span>/);
    expect(card).not.toContain("size-2 border");
    expect(html).not.toMatch(LOSS);
  });

  it("fills the scale with this week's marks against the 8-week average", async () => {
    const html = await page();
    const card = recordCard(html);
    expect(card).toContain("Marks this week");
    expect(card).toContain('<rect width="80%"');
    expect(card).toContain("23 days on record");
    expect(card).toContain(
      "Best run: 41 days. Rest days inside your goal never end a run.",
    );
    expect(card).toContain("2 of 3 days");
  });

  it("keeps a rank and adds the hatched tag when a recheck is due", async () => {
    api.progress = progress({
      ranks: [
        { trackId: "dsa", rank: "approved", recheckDue: true },
        { trackId: "design", rank: "checked", recheckDue: false },
      ],
    });
    const html = await page();
    expect(html).toContain("Approved");
    expect(html).toMatch(/class="hatch size-3"[^>]*><\/span>Recheck due/);
    expect(html.match(/Recheck due/g)).toHaveLength(1);
    expect(html).toContain(
      "Some DSA skills fell below Approved. Review them to clear the recheck. The rank never drops.",
    );
    expect(html).not.toMatch(LOSS);
  });

  it("leaves out a rank for a track the content no longer has", async () => {
    api.progress = progress({
      ranks: [
        { trackId: "dsa", rank: "checked", recheckDue: false },
        { trackId: "gone", rank: "approved", recheckDue: true },
      ],
    });
    const html = await page();
    expect(html).not.toContain("Recheck due");
    expect(html).not.toContain("gone");
  });

  it("lists each stamp with its name and the learner's own date, newest first", async () => {
    api.stamps = stamps([
      {
        kind: "rank",
        trackId: "dsa",
        rank: "approved",
        earnedAt: "2026-11-03T03:00:00.000Z",
      },
      {
        kind: "retained",
        trackId: "design",
        skillId: "consistent-hashing",
        earnedAt: "2026-10-27T15:00:00.000Z",
      },
      { kind: "first-entry", earnedAt: "2026-10-14T15:00:00.000Z" },
    ]);
    const html = await page();
    expect(html).toContain("3 earned");
    // 3am UTC is still the evening before in Toronto
    expect(html).toMatch(/DSA track approved<\/span><span[^>]*>2 Nov 2026/);
    expect(html).toMatch(
      /Consistent hashing retained<\/span><span[^>]*>27 Oct 2026/,
    );
    expect(html).toMatch(/First entry<\/span><span[^>]*>14 Oct 2026/);
    expect(html.indexOf("DSA track approved")).toBeLessThan(
      html.indexOf("First entry<"),
    );
    // The seals are artwork beside the real text, so screen readers skip them
    expect(
      html.match(/<svg[^>]*aria-hidden="true"[^>]*pressed-seal/g),
    ).toHaveLength(3);
    expect(html).toContain("RETAINED AT DAY 30");
    expect(html).toContain("CONSISTENT HASHING");
  });

  it("says on its own card when the record doesn't load", async () => {
    api.record = "down";
    const html = await page();
    expect(html).toContain(
      "Your record didn&#x27;t load. Reload to try again.",
    );
    expect(html).toContain("80% recalled");
    expect(html).toContain("Ranks");
  });

  it("shows days on record and this week's squares in the rail", async () => {
    const html = await page();
    const rail = html.slice(0, html.indexOf("<main"));
    expect(rail).toContain("23 days on record");
    expect(rail).toContain('<span class="sr-only">2 of 3 days</span>');
  });
});
