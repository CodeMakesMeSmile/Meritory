import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StampNamesProvider } from "@/components/stamp-names";
import { checkAnswers, type DebriefAnswers, NO_ANSWERS } from "@/lib/debrief";
import type { Rubric } from "@/lib/practice";
import {
  Debrief,
  type DebriefProps,
  type DebriefRun,
  StampsEarned,
} from "./debrief";

const coding = {
  id: "coding-practice",
  title: "Coding practice",
  criteria: [
    {
      id: "correctness",
      name: "Correctness",
      scoredBy: "tests",
      levels: [
        "Few cases pass.",
        "The main cases pass.",
        "Nearly every case passes.",
        "Every case passes.",
      ],
    },
    {
      id: "approach",
      name: "Approach",
      scoredBy: "self",
      levels: ["A1", "A2", "A3", "A4"],
    },
    {
      id: "code-quality",
      name: "Code quality",
      scoredBy: "self",
      levels: ["Q1", "Q2", "Q3", "Q4"],
    },
    {
      id: "communication",
      name: "Communication",
      scoredBy: "self",
      levels: ["C1", "C2", "C3", "C4"],
    },
  ],
  pass: { total: 12, lowest: 2 },
  hash: "h",
  version: 1,
} as Rubric;

const design = {
  id: "design-review",
  title: "Design review",
  criteria: [
    {
      id: "requirements",
      name: "Requirements",
      scoredBy: "self",
      levels: ["1", "2", "3", "4"],
    },
    {
      id: "trade-offs",
      name: "Trade-offs",
      scoredBy: "self",
      levels: ["1", "2", "3", "4"],
    },
  ],
  pass: { total: 6, lowest: 2 },
  hash: "h",
  version: 1,
} as Rubric;

const ranAt = new Date(2026, 11, 2, 16, 12);

function codingRun(passed: number): DebriefRun {
  return {
    status: passed === 11 ? "pass" : "fail",
    passed,
    total: 11,
    tests: Array.from({ length: 11 }, (_, i) =>
      i < passed
        ? { name: `case ${i}`, status: "pass" as const }
        : {
            name: `nobody owes anything ${i}`,
            status: "fail" as const,
            message: "Expected [] but got [1]",
          },
    ),
    ranAt,
  };
}

const self = { approach: 3, "code-quality": 4, communication: 3 };

function render(over: Partial<DebriefProps>) {
  const noop = () => {};
  return renderToStaticMarkup(
    <Debrief
      kind="coding"
      rubric={coding}
      requires={["correctness"]}
      sessionId="6eb9b581-dd5d-4009-9975-04eccd55e61a"
      scores={self}
      run={codingRun(11)}
      answers={NO_ANSWERS}
      onAnswers={noop}
      time={{
        heading: "First passing run after 23 minutes",
        note: "Counted only while this page was open and you were typing or clicking.",
      }}
      extra={{}}
      chapter={{
        title: "Splitting money",
        href: "/tracks/dsa/chapters/splitting-amounts",
      }}
      onBack={noop}
      onSaved={noop}
      onPracticeAgain={noop}
      {...over}
    />,
  );
}

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Debrief", () => {
  it("leads a coding pass with the tests, and sets Correctness from them", () => {
    const html = render({});
    const words = text(html);
    expect(words.indexOf("11 of 11 cases passed")).toBeLessThan(
      words.indexOf("Score yourself"),
    );
    expect(words).toContain("From your last run, at 4:12 pm.");
    expect(words).toContain("Level 4, set by the tests Every case passes.");
    expect(words).toContain(
      "Passed You scored 14 of 16. It passes at 12, with no criterion below 2 and Correctness at 3 or more.",
    );
    expect(words).toContain("First passing run after 23 minutes");
    expect(words).toContain("Could you explain every line?");
    expect(words).not.toContain("What mostly caused the miss?");
    expect(words).not.toContain("Failed");
    // Only the three levels are picked, and no yes or no starts picked
    expect(html.match(/checked=""/g)).toHaveLength(3);
    expect(words).toContain("Save debrief");
  });

  it("lists the failed cases on a coding miss and asks what caused it", () => {
    const words = text(render({ run: codingRun(8) }));
    expect(words).toContain("8 of 11 cases passed");
    expect(words).toContain(
      "Failed nobody owes anything 8 Expected [] but got [1]",
    );
    expect(words).toContain("Level 2, set by the tests");
    expect(words).toContain("Not a pass yet You scored 12 of 16.");
    expect(words).toContain("Correctness needs level 3 or more.");
    expect(words).toContain("What mostly caused the miss?");
    expect(words).toContain("Pick the one that mattered most.");
    for (const cause of [
      "Didn't know the approach",
      "Bug in the code",
      "Knew it but froze",
    ]) {
      expect(words).toContain(cause.replaceAll("'", "&#x27;"));
    }
  });

  it("waits for every level before showing a coding result", () => {
    const words = text(render({ scores: { approach: 3 } }));
    expect(words).not.toContain("You scored");
    expect(words).not.toContain("What mostly caused the miss?");
  });

  it("shows design scores as they were, then asks about every choice", () => {
    const answers: DebriefAnswers = {
      lookedUp: false,
      explained: true,
      cause: null,
      lesson: "Compare two options",
    };
    const html = render({
      kind: "design",
      rubric: design,
      requires: [],
      scores: { requirements: 3, "trade-offs": 1 },
      run: undefined,
      answers,
      time: { heading: "Finished in 52 minutes", note: "Counted." },
    });
    const words = text(html);
    expect(words).toContain("From scoring yourself before the model answer.");
    expect(words).toContain("Requirements Level 3 Trade-offs Level 1");
    expect(words).not.toContain("cases passed");
    expect(words).not.toContain("Score yourself");
    expect(words).toContain(
      "Not a pass yet You scored 4 of 8. It passes at 6, with no criterion below 2.",
    );
    expect(words).toContain("Could you explain every choice?");
    expect(html).toContain('value="Compare two options"');
    expect(html.match(/checked=""/g)).toHaveLength(2);
  });

  it("explains the causes for a rehearsal and says how the time was used", () => {
    const words = text(
      render({
        kind: "rehearsal",
        rubric: design,
        requires: [],
        scores: { requirements: 2, "trade-offs": 2 },
        run: undefined,
        scoresNote: "From scoring yourself when the timer ran out.",
        time: {
          heading: "Used all 45 minutes",
          note: "The rehearsal timer ran out before you finished.",
        },
      }),
    );
    expect(words).toContain("From scoring yourself when the timer ran out.");
    expect(words).toContain("Used all 45 minutes");
    expect(words).toContain(
      "Knew it but froze means it&#x27;s one to rehearse again.",
    );
  });

  it("shows a coding rehearsal's approach after its hidden tests, and both rehearsal causes", () => {
    const html = render({
      timed: true,
      run: codingRun(8),
      runNote:
        "From the hidden tests, which ran once when the clock reached 0:00.",
      approach: { plan: "One pass\nwith a map", cost: "O(n) time" },
      resultNote: "It doesn't change your skill levels.",
      time: {
        heading: "Used all 30 minutes",
        note: "The rehearsal timer ran out before you finished.",
      },
    });
    const words = text(html);
    expect(words).toContain("8 of 11 cases passed");
    expect(words).toContain(
      "From the hidden tests, which ran once when the clock reached 0:00.",
    );
    expect(words).not.toContain("From your last run");
    expect(words.indexOf("8 of 11 cases passed")).toBeLessThan(
      words.indexOf("Your approach"),
    );
    expect(words.indexOf("Your approach")).toBeLessThan(
      words.indexOf("Score yourself"),
    );
    expect(words).toContain("One pass with a map O(n) time");
    expect(words).toContain("Written before the editor opened.");
    expect(words).toContain("Level 2, set by the tests");
    expect(words).toContain("Not a pass yet");
    expect(words).toContain("It doesn&#x27;t change your skill levels.");
    expect(words).toContain("Used all 30 minutes");
    expect(words).toContain("Could you explain every line?");
    expect(words).toContain(
      "Didn&#x27;t know the approach means it&#x27;s one to study in the chapter. Knew it but froze means it&#x27;s one to rehearse again.",
    );
    // The built label for a case that didn't pass stays as it is
    expect(html).toMatch(/text-danger">Failed</);
  });

  it("says so when a coding rehearsal has no approach", () => {
    const words = text(render({ timed: true, approach: null }));
    expect(words).toContain(
      "The clock ran out before the editor opened, so there&#x27;s no approach to show.",
    );
    expect(text(render({}))).not.toContain("Your approach");
  });

  it("shows an approach as plain text", () => {
    for (const attack of ATTACKS) {
      const html = render({
        timed: true,
        approach: { plan: attack, cost: attack },
      });
      const safe = escapeHtml(attack);
      expect(html).toContain(`whitespace-pre-wrap">${safe}</p>`);
      expect(html).toContain(`<p class="text-body">${safe}</p>`);
      expect(html).not.toContain("<script>alert");
      expect(html).not.toContain("<img src=x");
      expect(html).not.toContain("<svg onload");
    }
  });

  it("names the missing cause when a miss is saved without one", () => {
    const html = render({
      run: codingRun(8),
      initial: {
        errors: { cause: "Pick the main cause to save your Debrief." },
      },
    });
    expect(text(html)).toContain(
      "Error: Pick the main cause to save your Debrief.",
    );
    expect(html).toMatch(
      /aria-describedby="[^"]*-cause-hint [^"]*-cause-error"/,
    );
  });

  it("keeps the Debrief on screen with Try again when a save fails", () => {
    const html = render({ initial: { status: "failed" } });
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain(
      "Your Debrief didn&#x27;t save. It&#x27;s kept in this browser, so nothing is lost.",
    );
    expect(text(html)).toContain("Try again");
    expect(text(html)).not.toContain("Save debrief");
  });

  const pair = {
    trackId: "dsa",
    chapterId: "splitting-amounts",
  };

  const nextCheck = {
    ...pair,
    exerciseId: "council-seats",
    title: "Seats on the student council",
    dueOn: "2026-12-04",
  };
  const ifMissed = {
    recallOn: "2026-12-02",
    check: true,
    checkAgainOn: null,
  };
  const before = { checkFor: null, nextCheck, ifMissed };

  it("says when the transfer check falls, before saving", () => {
    const words = text(render({ initial: { transfer: before } }));
    expect(words).toContain(
      "What happens next Transfer check on Friday, December 4: Seats on the student council, the sibling of this problem. It shows on Home that day.",
    );
    expect(words.indexOf("What happens next")).toBeGreaterThan(
      words.indexOf("One line to remember"),
    );
    expect(words).not.toContain("Transfer check for");
  });

  it("marks a transfer check's own Debrief, which sets no next check", () => {
    const words = text(
      render({
        initial: {
          transfer: {
            checkFor: {
              ...pair,
              exerciseId: "share-the-bill",
              cardId: null,
              title: "Share the bill",
            },
            nextCheck: null,
            ifMissed,
          },
        },
      }),
    );
    expect(words).toContain("Debrief Transfer check for Share the bill");
    expect(words).not.toContain("What happens next");
  });

  it("leaves What happens next out when there's no check to set", () => {
    const words = text(
      render({ initial: { transfer: { ...before, nextCheck: null } } }),
    );
    expect(words).not.toContain("What happens next");
  });

  const missed = (
    cause: DebriefAnswers["cause"],
    over: Partial<DebriefProps> = {},
  ) =>
    render({
      run: codingRun(8),
      answers: { ...NO_ANSWERS, cause },
      initial: { transfer: before },
      ...over,
    });

  it("asks for the line on a miss that becomes a mistake, and says when it's recalled", () => {
    const html = missed("code-bug");
    const words = text(html);
    expect(words).toContain("One line to remember You&#x27;ll recall it");
    expect(words).toContain(
      "You&#x27;ll recall it tomorrow, so say what you&#x27;d do next time. Up to 140 characters.",
    );
    expect(html).toContain('aria-required="true"');
    expect(html).not.toContain("aria-invalid");
    expect(html).toMatch(
      /<a [^>]*href="\/tracks\/dsa\/chapters\/splitting-amounts"[^>]*>Read Splitting money in a new tab<\/a>/,
    );
    expect(words).toContain(
      "What happens next Recall 1 is tomorrow, Wednesday, December 2. Recall 2 comes 2 days later, then a transfer check 4 days after that. Each one shows on Home when it&#x27;s due.",
    );
    expect(words).not.toContain("Seats on the student council");
  });

  it("keeps the line optional when time or nerves caused the miss", () => {
    for (const cause of ["out-of-time", "froze"] as const) {
      const html = missed(cause);
      const words = text(html);
      expect(words).toContain("One line to remember (optional)");
      expect(words).toContain("In your own words, up to 140 characters.");
      expect(html).not.toContain("aria-required");
      expect(words).not.toContain("in a new tab");
      expect(words).toContain(
        "What happens next Transfer check on Friday, December 4: Seats on the student council",
      );
    }
  });

  it("waits for the cause before saying what a miss sets", () => {
    const words = text(missed(null));
    expect(words).not.toContain("What happens next");
    // It might be needed, so it isn't called optional yet
    expect(words).not.toContain("(optional)");
    const unscored = text(
      render({ scores: {}, initial: { transfer: before } }),
    );
    expect(unscored).not.toContain("What happens next");
  });

  it("names a missing line on the box, above it", () => {
    const { lesson } = checkAnswers({ ...NO_ANSWERS, cause: "code-bug" }, true);
    const html = missed("code-bug", {
      initial: { transfer: before, errors: { lesson } },
    });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(
      /aria-describedby="[^"]*-lesson-hint [^"]*-lesson-error"/,
    );
    expect(text(html)).toContain(
      "One line to remember Error: Write one line to save your Debrief. Tomorrow&#x27;s recall asks for it.",
    );
  });

  it("drops the missing line once a score turns the miss into a pass", () => {
    const { lesson } = checkAnswers({ ...NO_ANSWERS, cause: "code-bug" }, true);
    const html = render({
      answers: { ...NO_ANSWERS, cause: "code-bug" },
      initial: { transfer: before, errors: { lesson } },
    });
    expect(text(html)).toContain("One line to remember (optional)");
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain("Write one line to save");
  });

  it("shows the line and the chapter's name as plain text", () => {
    for (const attack of ATTACKS) {
      const html = missed("code-bug", {
        answers: { ...NO_ANSWERS, cause: "code-bug", lesson: attack },
        chapter: { title: attack, href: "/tracks/dsa/chapters/a" },
      });
      expect(html).toContain(`Read ${escapeHtml(attack)} in a new tab`);
      expect(html).toContain(`value="${escapeHtml(attack)}"`);
    }
  });

  it("shows the line to remember once saved", () => {
    const words = text(
      render({
        initial: { status: "saved" },
        answers: { ...NO_ANSWERS, lesson: "  Check the tie rule first " },
      }),
    );
    expect(words).toContain("Debrief saved");
    expect(words).toContain("Your line to remember Check the tie rule first");
    expect(words).toContain("Back to the chapter");
    expect(words).toContain("Practice again");
  });

  const mixed = {
    pattern: {
      title: "Splitting money",
      href: "/tracks/dsa/chapters/splitting-amounts",
    },
    lookAlike: "Rounding",
    why: "Each share is worked out before any rounding.",
  };

  it("names the pattern after mixed practice, after the tests", () => {
    const words = text(render({ mixed, initial: { transfer: before } }));
    expect(words).toContain(
      "The pattern was Splitting money It&#x27;s easy to mix up with Rounding. Each share is worked out before any rounding. Read Splitting money in a new tab",
    );
    expect(words.indexOf("The pattern was")).toBeGreaterThan(
      words.indexOf("11 of 11 cases passed"),
    );
    expect(words.indexOf("The pattern was")).toBeLessThan(
      words.indexOf("Score yourself"),
    );
    expect(words).toContain(
      "It shows on Home that day, and this exercise stays in mixed practice.",
    );
    const plain = text(render({ mixed: { ...mixed, why: undefined } }));
    expect(plain).toContain("It&#x27;s easy to mix up with Rounding. Read");
  });

  it("goes Home or to the next mixed exercise once saved", () => {
    const words = text(render({ mixed, initial: { status: "saved" } }));
    expect(words).toContain("Back to Home");
    expect(words).toContain("Next exercise");
    expect(words).not.toContain("Back to the chapter");
  });

  it("shows the pattern names and line as plain text", () => {
    for (const attack of ATTACKS) {
      const html = render({
        mixed: { ...mixed, lookAlike: attack, why: attack },
      });
      expect(html).toContain(escapeHtml(attack));
    }
  });

  it("shows the marks a save earned, with the stamp it pressed", () => {
    const words = text(
      render({
        initial: {
          status: "saved",
          gains: {
            marks: 5,
            stamps: [
              { kind: "first-entry", earnedAt: "2026-11-03T15:00:00.000Z" },
            ],
          },
        },
      }),
    );
    expect(words).toContain(
      "+5 marks Honest debriefs count as evidence, pass or not. First entry stamp, 3 Nov 2026",
    );
    expect(words.indexOf("Debrief saved")).toBeLessThan(
      words.indexOf("+5 marks"),
    );
    expect(words).not.toContain("Recorded");
  });

  it("gives each of several stamps its own date, and no date for the Debrief", () => {
    const words = text(
      renderToStaticMarkup(
        <StampsEarned
          open
          onClose={() => {}}
          stamps={[
            {
              kind: "on-record",
              weeks: 12,
              earnedAt: "2026-12-14T15:00:00.000Z",
            },
            { kind: "first-entry", earnedAt: "2026-12-23T15:00:00.000Z" },
          ]}
        />,
      ),
    );
    expect(words).toContain("From this Debrief. They stay on Progress");
    expect(words).toContain("On record for 12 weeks , 14 Dec 2026");
    expect(words).toContain("First entry , 23 Dec 2026");
  });

  it("presses each earned seal once, one after another, only in the dialog", () => {
    const earned = renderToStaticMarkup(
      <StampsEarned
        open
        onClose={() => {}}
        stamps={[
          { kind: "first-entry", earnedAt: "2026-11-03T15:00:00.000Z" },
          {
            kind: "on-record",
            weeks: 12,
            earnedAt: "2026-11-03T15:00:00.000Z",
          },
        ]}
      />,
    );
    const delays = [
      ...earned.matchAll(
        /class="stamp-press" style="animation-delay:(\d+)ms"/g,
      ),
    ].map((match) => Number(match[1]));
    expect(delays).toEqual([0, 240]);
    const saved = render({
      initial: {
        status: "saved",
        gains: {
          marks: 5,
          stamps: [
            { kind: "first-entry", earnedAt: "2026-11-03T15:00:00.000Z" },
          ],
        },
      },
    });
    expect(saved).not.toContain("stamp-press");
  });

  it("names a rank stamp with the track from the page", () => {
    const html = renderToStaticMarkup(
      <StampNamesProvider
        tracks={[{ id: "dsa", title: "Data structures", chapters: [] }]}
        timeZone="America/Toronto"
      >
        <Debrief
          kind="design"
          rubric={design}
          requires={[]}
          sessionId="6eb9b581-dd5d-4009-9975-04eccd55e61a"
          scores={{ requirements: 3, "trade-offs": 3 }}
          answers={NO_ANSWERS}
          onAnswers={() => {}}
          time={{ heading: "20 minutes", note: "Counted while open." }}
          extra={{}}
          chapter={{ title: "Caching", href: "/tracks/dsa/chapters/caching" }}
          onBack={() => {}}
          onSaved={() => {}}
          onPracticeAgain={() => {}}
          initial={{
            status: "saved",
            gains: {
              marks: 5,
              stamps: [
                {
                  kind: "rank",
                  trackId: "dsa",
                  rank: "checked",
                  earnedAt: "2026-11-03T03:00:00.000Z",
                },
              ],
            },
          }}
        />
      </StampNamesProvider>,
    );
    // The learner's own day, which is still November 2 in Toronto
    expect(text(html)).toContain("DSA track checked stamp, 2 Nov 2026");
    expect(html).toContain("DSA TRACK");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*pressed-seal/);
  });

  it.each([
    ["nothing new was earned", { marks: 0, stamps: [] }],
    ["the reads around the save failed", { marks: null, stamps: [] }],
  ])("shows no marks when %s", (_, gains) => {
    const words = text(render({ initial: { status: "saved", gains } }));
    expect(words).toContain("Debrief saved");
    expect(words).not.toMatch(/marks|stamp/i);
  });
});
