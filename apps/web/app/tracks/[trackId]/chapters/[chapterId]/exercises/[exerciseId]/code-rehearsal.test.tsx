import { ATTACKS, escapeHtml } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CodeRun, HiddenRun } from "@/lib/code-rehearsal";
import { CodeRehearsalStage, type TestsState } from "./code-rehearsal";

const T0 = new Date(2026, 11, 2, 15, 0, 0).getTime();
const MINUTE = 60_000;
const END = T0 + 30 * MINUTE;

const APPROACH = {
  plan: "Walk the prices once and keep a map.",
  cost: "O(n) time, O(n) space",
};
const CODE = "export function pricePair(): number[] {\n  return [];\n}\n";

const open: CodeRun = {
  sessionId: "6eb9b581-dd5d-4009-9975-04eccd55e61a",
  startedAt: T0,
  endsAt: END,
  approach: null,
  lockedAt: null,
  run: null,
};
const writing: CodeRun = { ...open, approach: APPROACH };

function hidden(passed: number, total = 11): HiddenRun {
  return {
    status: passed === total && total > 0 ? "pass" : "fail",
    passed,
    total,
    tests: Array.from({ length: total }, (_, i) => ({
      name: `HIDDEN CASE ${i}`,
      status: i < passed ? ("pass" as const) : ("fail" as const),
      message: i < passed ? undefined : "HIDDEN MESSAGE",
    })),
    ranAt: new Date(END),
  };
}

type Props = Parameters<typeof CodeRehearsalStage>[0];

function render(over: Partial<Props>) {
  const noop = () => {};
  return renderToStaticMarkup(
    <CodeRehearsalStage
      stage="start"
      run={null}
      lockedAt={over.run?.lockedAt ?? null}
      now={T0}
      minutes={30}
      chapter={{ title: "Arrays and hashing", href: "/tracks/dsa/chapters/a" }}
      past={[]}
      draft={{ plan: "", cost: "" }}
      errors={{}}
      offered={["typescript", "python"]}
      language="typescript"
      code={CODE}
      tests="running"
      onStart={noop}
      onDraft={noop}
      onOpen={noop}
      onLanguage={noop}
      onCode={noop}
      onFull={noop}
      onSubmit={noop}
      onDebrief={noop}
      {...over}
    />,
  );
}

const locked = (run: CodeRun, tests: TestsState, over: Partial<Props> = {}) =>
  render({ stage: "locked", run, tests, now: END + MINUTE, ...over });

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("coding rehearsal stages", () => {
  it("says what's different before it starts, with past rehearsals below", () => {
    const html = render({
      past: [{ startedAt: T0 - 86_400_000, total: 10, max: 16, passed: false }],
    });
    const words = text(html);
    expect(words).toContain("Rehearse in 30 minutes");
    expect(words).toContain("Your approach comes first.");
    expect(words).toContain(
      "The tests stay hidden. They run once, when you submit or when time&#x27;s up.",
    );
    expect(words).toContain("they don&#x27;t change your skill levels");
    expect(words).toContain("Start rehearsal");
    expect(words).toMatch(/Dec 1.*10 of 16.*Not a pass yet/);
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain('role="timer"');
  });

  it("gives the reason in place of the start when the server won't open one", () => {
    const early = text(render({ blocked: "chapter-not-practised" }));
    expect(early).toContain(
      "Rehearsals open once you&#x27;ve finished a practice session in this chapter.",
    );
    expect(early).not.toContain("Start rehearsal");
    const solved = render({ blocked: "solved", problem: "A PROBLEM" });
    expect(text(solved)).toContain("You&#x27;ve already passed this one");
    expect(solved).toMatch(
      /<a [^>]*href="\/tracks\/dsa\/chapters\/a"[^>]*>Back to the chapter<\/a>/,
    );
    expect(solved).not.toContain("Start rehearsal");
    expect(solved).not.toContain("A PROBLEM");
  });

  it("says the runner is off in place of the start, since the tests couldn't run", () => {
    const html = render({ blocked: "runner-offline", problem: "A PROBLEM" });
    const words = text(html);
    expect(words).toContain(
      "The code runner isn&#x27;t running, and a rehearsal needs it to run the hidden tests. Start it in Ubuntu, then open this page again.",
    );
    expect(words).not.toContain("Start rehearsal");
    expect(words).not.toContain("Back to the chapter");
    expect(words).not.toContain("A PROBLEM");
    expect(html).not.toContain("<button");
  });

  it("asks for the plan and its cost on the clock, before any editor", () => {
    const html = render({
      stage: "approach",
      run: open,
      now: T0 + MINUTE + 14_000,
    });
    const words = text(html);
    expect(html).toMatch(/role="timer">.*28:46.*> left</);
    expect(words).toContain("Your approach");
    expect(html).toMatch(/<label[^>]*>Plan<\/label>/);
    expect(html).toMatch(/<label[^>]*>Time and space cost<\/label>/);
    expect(html.match(/aria-required="true"/g)).toHaveLength(2);
    expect(words).toContain("Open the editor");
    expect(words).toContain(
      "Your approach locks when the editor opens, and it stays above your code.",
    );
    // Nothing to code in or run yet
    expect(html).not.toContain("pricePair");
    expect(words).not.toContain("Submit and run tests");
    expect(words).not.toContain("Language");
    expect(html).not.toMatch(/role="timer"[^>]*aria-live/);
  });

  it("names each empty field above its box", () => {
    const html = render({
      stage: "approach",
      run: open,
      errors: {
        plan: "Write your plan to open the editor. A rough one is fine.",
        cost: "Add the time and space cost to open the editor.",
      },
    });
    const words = text(html);
    expect(words).toContain(
      "Plan Error: Write your plan to open the editor. A rough one is fine.",
    );
    expect(words).toContain(
      "Time and space cost Error: Add the time and space cost to open the editor.",
    );
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(html).toMatch(/<textarea[^>]*aria-describedby="[^"]*-plan-error"/);
    expect(html).toMatch(/<input[^>]*aria-describedby="[^"]*-cost-error"/);
  });

  it("opens the editor under the locked approach, with one button and no tests", () => {
    const html = render({
      stage: "running",
      run: writing,
      now: T0 + 6 * MINUTE + 52_000,
    });
    const words = text(html);
    expect(words.indexOf("Your approach")).toBeLessThan(
      words.indexOf("Your answer"),
    );
    expect(words).toContain("Walk the prices once and keep a map.");
    expect(words).toContain("O(n) time, O(n) space");
    expect(words).toContain("Locked when you opened the editor.");
    expect(html).toMatch(/role="timer">.*23:08.*> left</);
    expect(words).toContain(
      "Your answer locks when the clock reaches 0:00. The tests stay hidden until you submit.",
    );
    expect(words).toContain("TypeScript");
    expect(words).toContain("Python");
    expect(html).toContain("export function pricePair()");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(words).toContain("Submit and run tests");
    expect(words).not.toContain("Run tests ");
    expect(words).not.toContain("Start over");
    expect(words).not.toContain("Finish and debrief");
    expect(words).not.toContain("cases passed");
    // The approach can't be edited any more
    expect(html).not.toMatch(/<label[^>]*>Plan<\/label>/);
    expect(words).not.toContain("too long to save");
  });

  it("says at once when a draft was too long to save", () => {
    const unkept = render({ stage: "running", run: writing, unkept: true });
    expect(unkept).toMatch(
      /<p role="status"[^>]*>Your code and approach together are too long to save, so your last changes aren(&#x27;|')t saved yet\. Shorten the code, and it saves again\.<\/p>/,
    );
    // It matters more than the cap on typing, so it's the one that shows
    const both = text(
      render({ stage: "running", run: writing, unkept: true, full: true }),
    );
    expect(both).toContain("too long to save");
    expect(both).not.toContain("12,000 characters");
    const full = text(render({ stage: "running", run: writing, full: true }));
    expect(full).toContain("limit of 12,000 characters");
    expect(full).not.toContain("too long to save");
  });

  it("locks the code at zero and says the hidden tests are running", () => {
    const html = locked(writing, "running");
    const words = text(html);
    expect(words).toContain("Time&#x27;s up");
    expect(html).toMatch(/role="timer">.*0:00/);
    expect(html).toMatch(/<textarea[^>]*readOnly=""/i);
    expect(words).toContain(
      "Your answer is locked. The tests run once on what&#x27;s on the page.",
    );
    expect(words).toContain("Running the hidden tests");
    expect(words).not.toContain("Submit and run tests");
    expect(words).not.toContain("Language");
    // Waiting, so it can't lead to a Debrief with no result
    expect(html).toMatch(
      /<button[^>]*aria-disabled="true"[^>]*>Finish and debrief/,
    );
  });

  it("shows how many hidden cases passed, and keeps the cases for the Debrief", () => {
    const run = { ...writing, lockedAt: END, run: hidden(8) };
    const html = locked(run, "done");
    const words = text(html);
    expect(words).toContain("8 of 11 cases passed");
    expect(words).toContain(
      "Your answer is locked, so the tests ran on what&#x27;s on the page, not what you meant to add.",
    );
    expect(words).toContain(
      "The hidden tests ran once, when the clock reached 0:00. The Debrief shows the cases that didn&#x27;t pass.",
    );
    expect(html).not.toContain("HIDDEN CASE");
    expect(html).not.toContain("HIDDEN MESSAGE");
    expect(html).toMatch(
      /<button(?![^>]*aria-disabled)[^>]*>Finish and debrief/,
    );
  });

  it("says how much time was left after an early submit", () => {
    const run = { ...writing, lockedAt: END - 6 * MINUTE - 12_000 };
    const html = locked({ ...run, run: hidden(11) }, "done", { now: END });
    const words = text(html);
    expect(words).toContain("Finished with 6:12 to spare");
    expect(words).toContain("11 of 11 cases passed");
    expect(words).toContain("The hidden tests ran once, when you submitted.");
    expect(words).not.toContain("The Debrief shows the cases");
    expect(html).not.toContain('role="timer"');
  });

  it("locks the page as soon as Submit is pressed, before the server answers", () => {
    const html = render({
      stage: "locked",
      run: writing,
      lockedAt: T0 + 10 * MINUTE,
      now: T0 + 10 * MINUTE + 2000,
      tests: "running",
    });
    const words = text(html);
    expect(words).toContain("Finished with 20:00 to spare");
    expect(words).toContain("Running the hidden tests");
    expect(html).toMatch(/<textarea[^>]*readOnly=""/i);
  });

  it("says when code didn't run at all", () => {
    const run = {
      ...writing,
      lockedAt: END,
      run: {
        ...hidden(0, 0),
        status: "error" as const,
        message: "SyntaxError",
      },
    };
    const words = text(locked(run, "done"));
    expect(words).toContain("Your code didn&#x27;t run");
    expect(words).toContain("SyntaxError");
  });

  it("offers the tests again when they couldn't run", () => {
    const html = locked({ ...writing, lockedAt: END }, "not-run");
    const words = text(html);
    expect(words).toContain(
      "The hidden tests couldn&#x27;t run just now. Your answer is locked and saved. Try them again in a moment.",
    );
    expect(words).toContain("Run the tests again");
    expect(words).not.toContain("Finish and debrief");
    expect(html).toContain('role="alert"');
  });

  it("offers to submit again when the answer didn't reach the server", () => {
    const words = text(
      locked(writing, "unsent", { problem: "Check your connection." }),
    );
    expect(words).toContain("Check your connection.");
    expect(words).toContain("Submit it again");
    expect(words).not.toContain("locked and saved");
  });

  it("says so when the clock ran out before the editor opened", () => {
    const run = { ...open, lockedAt: END, run: hidden(0, 0) };
    const words = text(locked(run, "done", { code: "" }));
    expect(words).toContain("The clock ran out before the editor opened.");
    expect(words).toContain("Your code didn&#x27;t run");
  });

  it("shows the approach and code as plain text at every stage", () => {
    for (const attack of ATTACKS) {
      const safe = escapeHtml(attack);
      const run = { ...writing, approach: { plan: attack, cost: attack } };
      const typing = render({
        stage: "approach",
        run: open,
        draft: { plan: attack, cost: attack },
      });
      expect(typing).toContain(`value="${safe}"`);
      expect(typing).toContain(`>${safe}</textarea>`);
      for (const html of [
        render({ stage: "running", run, code: attack }),
        locked({ ...run, lockedAt: END }, "running", { code: attack }),
      ]) {
        expect(html).toContain(`whitespace-pre-wrap">${safe}</p>`);
        expect(html).toContain(`<p class="text-body">${safe}</p>`);
        expect(html).toContain(`>${safe}</`);
        expect(html).not.toContain("<script>alert");
        expect(html).not.toContain("<img src=x");
        expect(html).not.toContain("<svg onload");
      }
    }
  });
});
