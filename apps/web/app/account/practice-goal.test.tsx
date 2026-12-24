import type { RecordResponse } from "@meritory/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }),
}));

const { PracticeGoalCard, awayAsk, goalHint, reminderLine, summaryLine } =
  await import("./practice-goal-card.tsx");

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
    expect(awayAsk(2, 2)).toBe(
      "This week will count neither way on your record. Your 2 practice days from this week won't count either. It uses 1 of the 2 Away weeks you have left this quarter, and it can't be taken back.",
    );
    expect(awayAsk(2, 1)).toContain(
      "Your practice day from this week won't count either.",
    );
  });

  it("shows the Monday summary and goal reminder as off by default", () => {
    const html = card();
    expect(html).toContain("Monday summary");
    expect(html).toContain(
      "Off. An email with last week&#x27;s practice days and marks.",
    );
    expect(html).toContain("Goal reminder");
    expect(html).toContain(
      "Off. One note on a day you pick, only if the goal isn&#x27;t met yet.",
    );
    expect(html.match(/>Turn on</g)).toHaveLength(2);
    expect(html).not.toContain("Turn off");
    expect(html).not.toContain("Reminder day");
  });

  it("offers to turn each one off once it's on, with the reminder's day picked", () => {
    const html = card(record({ weeklySummary: true, reminderDay: "friday" }));
    expect(html.match(/>Turn off</g)).toHaveLength(2);
    expect(html).not.toContain("Turn on");
    expect(html).toContain("Reminder day");
    expect(html.match(/type="radio"/g)).toHaveLength(14);
    expect(html).toMatch(/checked="" value="friday"/);
    for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      expect(html).toContain(`>${day}<`);
    }
    expect(html).toContain(
      "It goes that evening, 14 hours after your day starts.",
    );
  });

  it("ties each button to the row it changes", () => {
    const html = card();
    for (const title of ["Monday summary", "Goal reminder"]) {
      const id = html.match(new RegExp(`<h3 id="([^"]+)"[^>]*>${title}`))?.[1];
      expect(id).toBeTruthy();
      expect(html).toContain(`aria-describedby="${id}"`);
    }
  });

  it("says what each email does, with no talk of losing anything", () => {
    expect(summaryLine(true)).toBe(
      "On. An email each Monday with last week's practice days and marks.",
    );
    expect(reminderLine("thursday")).toBe(
      "On, Thursdays. One note, only if the goal isn't met yet.",
    );
    for (const line of [
      summaryLine(true),
      summaryLine(false),
      reminderLine(null),
      reminderLine("sunday"),
    ]) {
      expect(line).not.toMatch(/lose|lost|loss|streak|break|miss|!/i);
    }
  });

  it("says it's loading before the record arrives", () => {
    expect(card(null)).toContain("Loading your practice goal");
  });
});
