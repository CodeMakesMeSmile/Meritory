import { type DecisionRecord, emptyRecord } from "@meritory/contracts";
import { HTML_ATTACKS } from "@meritory/security-testing";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReviewCheck } from "@/lib/decision-record";

const { RecordEditor, RecordReview, ReviewChecksList } = await import(
  "./decision-record.tsx"
);

const patterns = [
  { id: "lend-a-tool", text: "Lend a tool to a member" },
  { id: "overdue-list", text: "List the overdue tools" },
];

const ROWS = [
  "lend-a-tool",
  "overdue-list",
  "who-knows-it",
  "monthly-cost",
  "new-things",
];

const filled = (name: string) => ({
  name,
  cells: Object.fromEntries(ROWS.map((row) => [row, `${name} / ${row}`])),
});

function record(over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    options: [
      filled("A shared spreadsheet"),
      filled("A small database"),
      { name: "", cells: {} },
    ],
    pick: 1,
    decision: "We will move to a small database.",
    consequences: "One more thing to back up.",
    revisit: "A second branch opens.",
    ...over,
  };
}

describe("RecordEditor", () => {
  const editor = (value: DecisionRecord) =>
    renderToStaticMarkup(
      <RecordEditor
        idPrefix="r"
        patterns={patterns}
        record={value}
        onChange={() => {}}
      />,
    );

  it("says the draft is the browser's and the finished record is the account's", () => {
    const html = editor(emptyRecord());
    expect(html).toContain(
      "Your draft stays in this browser. When you finish, your answer is saved to your account.",
    );
    expect(html).not.toContain("browser only");
  });

  it("names every field for a screen reader", () => {
    const html = editor(emptyRecord());
    expect(html).toContain("Option 1");
    expect(html).toContain("Option 3, if you have one");
    expect(html).toContain(
      '<legend class="sr-only">Access pattern 1: Lend a tool to a member</legend>',
    );
    expect(html).toContain('<legend class="sr-only">Monthly cost</legend>');
    for (const part of ["Decision", "Consequences", "Revisit when"]) {
      expect(html).toContain(`>${part}</label>`);
    }
    // Hints sit under the labels, so no field relies on a placeholder
    expect(html).not.toContain("placeholder=");
    expect(html.match(/aria-describedby="r-[a-z]+-hint"/g)).toHaveLength(3);
  });

  it("labels each cell with its option's name once it has one", () => {
    const html = editor(record());
    expect(html).toContain(">A small database</span>");
    expect(html).toContain(">Option 3</span>");
  });

  it("shades the picked option and checks its radio", () => {
    const html = editor(record());
    const radios = [...html.matchAll(/<input type="radio"[^>]*>/g)].map(
      ([tag]) => tag.includes('checked=""'),
    );
    expect(radios).toEqual([false, true, false]);
    expect(html.match(/bg-sunken/g)).toHaveLength(1 + ROWS.length);
  });

  it("limits every field's length", () => {
    const html = editor(emptyRecord());
    expect(html.match(/maxLength="80"/g)).toHaveLength(3);
    expect(html.match(/maxLength="300"/g)).toHaveLength(15);
    expect(html.match(/maxLength="2000"/g)).toHaveLength(3);
  });

  it.each(HTML_ATTACKS)("writes %j as text in every field", (attack) => {
    const html = editor(
      record({
        decision: attack,
        options: [filled(attack), filled("Plain"), { name: "", cells: {} }],
      }),
    );
    expect(html).not.toMatch(/<(script|img|svg|iframe)\b/i);
  });
});

describe("the review", () => {
  const checks: ReviewCheck[] = [
    {
      id: "limits",
      name: "The limits are named",
      met: true,
      level: 3,
      reason: "Names every limit.",
    },
    {
      id: "pick-fits",
      name: "The pick does every job",
      met: false,
      level: 1,
      reason: "The pick can't do one of the jobs.",
    },
  ];

  it("tags each check Met or Fix with its reason, and counts them", () => {
    const html = renderToStaticMarkup(
      <RecordReview checks={checks} headingId="review" />,
    );
    expect(html).toContain("1 of 2 met");
    expect(html).toMatch(/border-border">Met<\/span>/);
    expect(html).toMatch(/border-danger text-danger">Fix<\/span>/);
    expect(html).toContain("Names every limit.");
    expect(html).toContain("The pick can&#x27;t do one of the jobs.");
    // The count is drawn as squares, one filled
    expect(html.match(/size-2 border border-accent bg-accent/g)).toHaveLength(
      1,
    );
  });

  it("lists what will be checked, and never promises a right pick", () => {
    const html = renderToStaticMarkup(
      <ReviewChecksList names={checks.map((check) => check.name)} />,
    );
    expect(html).toContain("What the review checks");
    expect(html).toContain("The pick does every job");
    expect(html).toContain("Your pick isn&#x27;t graded");
  });
});
