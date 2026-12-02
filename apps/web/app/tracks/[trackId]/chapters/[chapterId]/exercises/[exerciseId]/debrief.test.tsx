import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type DebriefAnswers, NO_ANSWERS } from "@/lib/debrief";
import type { Rubric } from "@/lib/practice";
import { Debrief, type DebriefProps, type DebriefRun } from "./debrief";

const coding = {
  id: "coding-practice",
  title: "Coding practice",
  criteria: [
    {
      id: "correctness",
      name: "Correctness",
      scoredBy: "tests",
      levels: [
        "Fails most cases.",
        "Passes the common cases.",
        "Fails one or two cases.",
        "Passes every case.",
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
            name: `an empty list has no pair ${i}`,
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
      chapterHref="/tracks/dsa/chapters/arrays-and-hashing"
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
    expect(words).toContain("Level 4, set by the tests Passes every case.");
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
      "Failed an empty list has no pair 8 Expected [] but got [1]",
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
    chapterId: "arrays-and-hashing",
  };

  it("says when the transfer check falls, before saving", () => {
    const words = text(
      render({
        run: codingRun(8),
        initial: {
          transfer: {
            checkFor: null,
            nextCheck: {
              ...pair,
              exerciseId: "pairs-with-gap",
              title: "Pairs a set gap apart",
              dueOn: "2026-12-04",
            },
          },
        },
      }),
    );
    expect(words).toContain(
      "What happens next Transfer check on Friday, December 4: Pairs a set gap apart, the sibling of this problem. It shows on Home that day.",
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
              exerciseId: "price-pair",
              title: "Two prices for a gift card",
            },
            nextCheck: null,
          },
        },
      }),
    );
    expect(words).toContain(
      "Debrief Transfer check for Two prices for a gift card",
    );
    expect(words).not.toContain("What happens next");
  });

  it("leaves What happens next out when there's no check to set", () => {
    const words = text(
      render({ initial: { transfer: { checkFor: null, nextCheck: null } } }),
    );
    expect(words).not.toContain("What happens next");
  });

  it("shows the line to remember once saved", () => {
    const words = text(
      render({
        initial: { status: "saved" },
        answers: { ...NO_ANSWERS, lesson: "  Check the empty list first " },
      }),
    );
    expect(words).toContain("Debrief saved");
    expect(words).toContain("Your line to remember Check the empty list first");
    expect(words).toContain("Back to the chapter");
    expect(words).toContain("Practice again");
  });
});
