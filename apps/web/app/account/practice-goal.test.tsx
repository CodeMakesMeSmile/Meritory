import type { RecordResponse } from "@meritory/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}));

const { PracticeGoalCard, awayAsk, goalHint } = await import(
  "./practice-goal-card.tsx"
);

const record = (change: Partial<RecordResponse> = {}): RecordResponse => ({
  daysOnRecord: 23,
  bestRun: 41,
  goal: 3,
  nextGoal: null,
  thisWeek: { start: "2026-12-21", practiceDays: 2, goal: 3, away: false },
  awayWeeksLeft: 2,
  awayWeeks: [],
  ...change,
});

const card = (initial: RecordResponse | null = record()) =>
  renderToStaticMarkup(<PracticeGoalCard initial={initial} />);

describe("Practice goal", () => {
  it("offers 1 to 7 days a week with this week's goal picked", () => {
    const html = card();
    expect(html).toContain("Practice goal");
    expect(html).toContain(
      "How many practice days you aim for each week. A change starts next Monday.",
    );
    expect(html.match(/type="radio"/g)).toHaveLength(7);
    expect(html).toMatch(/checked="" value="3"/);
    expect(html).toContain(">day<");
    expect(html).toContain('<legend class="sr-only">Practice days a week');
  });

  it("picks the waiting goal and says this week's stays", () => {
    const next = record({ nextGoal: 5 });
    const html = card(next);
    expect(html).toMatch(/checked="" value="5"/);
    expect(goalHint(next)).toBe(
      "This week's goal stays at 3 days. 5 days a week starts next Monday.",
    );
    expect(goalHint(record())).toBeNull();
  });

  it("offers this week as an Away week while some are left", () => {
    const html = card();
    expect(html).toContain("Away weeks");
    expect(html).toContain(
      "2 left this quarter. An Away week never ends a run.",
    );
    expect(html).toContain("Mark this week away");
  });

  it("says when this week is already Away, with nothing to cancel", () => {
    const html = card(
      record({
        thisWeek: { start: "2026-12-21", practiceDays: 0, goal: 3, away: true },
        awayWeeksLeft: 1,
        awayWeeks: ["2026-12-21"],
      }),
    );
    expect(html).toContain("This week is Away. 1 left this quarter.");
    expect(html).not.toContain("Mark this week away");
    expect(html).not.toMatch(/cancel/i);
  });

  it("drops the button once both Away weeks are used", () => {
    const html = card(record({ awayWeeksLeft: 0 }));
    expect(html).toContain(
      "None left this quarter. An Away week never ends a run.",
    );
    expect(html).not.toContain("Mark this week away");
  });

  it("says what marking a week away uses up before it's done", () => {
    expect(awayAsk(2)).toBe(
      "This week will count neither way on your record. It uses 1 of the 2 Away weeks you have left this quarter, and it can't be taken back.",
    );
    expect(awayAsk(1)).toContain("It's your last Away week this quarter");
  });

  it("leaves out the email switches until they work", () => {
    const html = card();
    expect(html).not.toContain("Monday summary");
    expect(html).not.toContain("Goal reminder");
  });

  it("says it's loading before the record arrives", () => {
    expect(card(null)).toContain("Loading your practice goal");
  });
});
