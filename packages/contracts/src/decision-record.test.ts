import { TEXT_PATTERN } from "@meritory/content";
import { ATTACKS } from "@meritory/security-testing";
import { describe, expect, it } from "vitest";
import {
  type DecisionRecord,
  emptyRecord,
  gapText,
  MAX_OPTION_NAME,
  MAX_RECORD_CELL,
  MAX_RECORD_TEXT,
  parseRecord,
  recordGaps,
  recordIsEmpty,
  recordRows,
  recordText,
} from "./decision-record.ts";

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
  cells: Object.fromEntries(ROWS.map((row) => [row, `${name} for ${row}`])),
});

/** A record with two full options and the first one picked */
function complete(): DecisionRecord {
  return {
    options: [
      filled("A shared spreadsheet"),
      filled("A small database"),
      { name: "", cells: {} },
    ],
    pick: 0,
    decision: "We will keep the spreadsheet.",
    consequences: "Nothing new to run. Two people can't edit one row at once.",
    revisit: "A second branch opens.",
  };
}

describe("a decision record", () => {
  it("starts with three unused options and nothing picked", () => {
    const record = emptyRecord();
    expect(record.options).toHaveLength(3);
    expect(record.pick).toBeNull();
    expect(recordIsEmpty(record)).toBe(true);
  });

  it("isn't empty once any cell or part has words", () => {
    const named = emptyRecord();
    named.options[1] = { name: "", cells: { "who-knows-it": "Both of us" } };
    expect(recordIsEmpty(named)).toBe(false);
    expect(recordIsEmpty({ ...emptyRecord(), revisit: "Later" })).toBe(false);
    expect(recordIsEmpty({ ...emptyRecord(), decision: "  \n " })).toBe(true);
  });

  it("comes back from its saved text unchanged", () => {
    const record = complete();
    expect(parseRecord(recordText(record))).toEqual(record);
  });

  it("lists the brief's patterns first, numbered, then the fixed rows", () => {
    expect(recordRows(patterns)).toEqual([
      { id: "lend-a-tool", text: "Lend a tool to a member", pattern: 1 },
      { id: "overdue-list", text: "List the overdue tools", pattern: 2 },
      { id: "who-knows-it", text: "Who knows it", pattern: null },
      { id: "monthly-cost", text: "Monthly cost", pattern: null },
      { id: "new-things", text: "New things to run", pattern: null },
    ]);
  });
});

describe("reading a saved answer", () => {
  const text = (change: (record: Record<string, unknown>) => unknown) =>
    JSON.stringify(change(structuredClone(complete()) as never));

  it.each([
    ["plain words", "Use a queue."],
    ["an empty answer", ""],
    ["a list", "[]"],
    ["null", "null"],
    ["half a record", '{"options":['],
  ])("refuses %s", (_name, answer) => {
    expect(parseRecord(answer)).toBeNull();
  });

  it.each([
    ["an extra field", (r: Record<string, unknown>) => ({ ...r, score: 4 })],
    [
      "a missing part",
      ({ revisit: _revisit, ...rest }: Record<string, unknown>) => rest,
    ],
    [
      "two options",
      (r: Record<string, unknown>) => ({
        ...r,
        options: (r.options as unknown[]).slice(0, 2),
      }),
    ],
    [
      "four options",
      (r: Record<string, unknown>) => ({
        ...r,
        options: [...(r.options as unknown[]), { name: "", cells: {} }],
      }),
    ],
    [
      "a pick out of range",
      (r: Record<string, unknown>) => ({ ...r, pick: 3 }),
    ],
    [
      "a pick that isn't whole",
      (r: Record<string, unknown>) => ({ ...r, pick: 0.5 }),
    ],
    ["a pick as text", (r: Record<string, unknown>) => ({ ...r, pick: "0" })],
    [
      "a name that's too long",
      (r: Record<string, unknown>) => ({
        ...r,
        options: [
          { name: "a".repeat(MAX_OPTION_NAME + 1), cells: {} },
          ...(r.options as unknown[]).slice(1),
        ],
      }),
    ],
    [
      "a cell that's too long",
      (r: Record<string, unknown>) => ({
        ...r,
        options: [
          {
            name: "A",
            cells: { "who-knows-it": "a".repeat(MAX_RECORD_CELL + 1) },
          },
          ...(r.options as unknown[]).slice(1),
        ],
      }),
    ],
    [
      "a cell that isn't text",
      (r: Record<string, unknown>) => ({
        ...r,
        options: [
          { name: "A", cells: { "who-knows-it": { nested: true } } },
          ...(r.options as unknown[]).slice(1),
        ],
      }),
    ],
    [
      "a row id that isn't an id",
      (r: Record<string, unknown>) => ({
        ...r,
        options: [
          { name: "A", cells: { "__proto__ x": "words" } },
          ...(r.options as unknown[]).slice(1),
        ],
      }),
    ],
    [
      "an option with an extra field",
      (r: Record<string, unknown>) => ({
        ...r,
        options: [
          { name: "A", cells: {}, html: "<b>" },
          ...(r.options as unknown[]).slice(1),
        ],
      }),
    ],
    [
      "a part that's too long",
      (r: Record<string, unknown>) => ({
        ...r,
        decision: "a".repeat(MAX_RECORD_TEXT + 1),
      }),
    ],
    [
      "a control character",
      (r: Record<string, unknown>) => ({ ...r, decision: "We will\u0000" }),
    ],
  ])("refuses %s", (_name, change) => {
    expect(parseRecord(text(change))).toBeNull();
  });

  it.each(ATTACKS)("keeps %j as the words it is", (attack) => {
    const record = complete();
    record.decision = attack;
    record.options[0] = { ...filled(attack.slice(0, MAX_OPTION_NAME)) };
    const read = parseRecord(recordText(record));
    // Control characters are refused, and everything else is text for React to escape
    if (read === null) {
      expect(new RegExp(TEXT_PATTERN).test(attack)).toBe(false);
      return;
    }
    expect(read.decision).toBe(attack);
  });
});

describe("what a record still needs", () => {
  it("needs nothing when two options are full, one is picked, and the parts are written", () => {
    expect(recordGaps(complete(), patterns)).toEqual([]);
  });

  it("needs two named options", () => {
    const record = complete();
    record.options[1] = { name: "", cells: {} };
    expect(recordGaps(record, patterns)).toEqual([{ kind: "options" }]);
  });

  it("counts the empty cells under each named option, patterns included", () => {
    const record = complete();
    record.options[1] = {
      name: "A small database",
      cells: { "who-knows-it": "Nobody", "lend-a-tool": "  " },
    };
    expect(recordGaps(record, patterns)).toEqual([
      { kind: "cells", option: "A small database", empty: 4 },
    ]);
  });

  it("leaves an unused third option alone", () => {
    const record = complete();
    record.options[2] = { name: "", cells: { "monthly-cost": "A stray note" } };
    expect(recordGaps(record, patterns)).toEqual([]);
  });

  it("needs a pick, and the pick must be a named option", () => {
    expect(recordGaps({ ...complete(), pick: null }, patterns)).toEqual([
      { kind: "pick" },
    ]);
    expect(recordGaps({ ...complete(), pick: 2 }, patterns)).toEqual([
      { kind: "pick" },
    ]);
  });

  it("needs each of the three parts", () => {
    const record = { ...complete(), consequences: " ", revisit: "" };
    expect(recordGaps(record, patterns)).toEqual([
      { kind: "part", part: "consequences" },
      { kind: "part", part: "revisit" },
    ]);
  });

  it("spots a record written for another brief", () => {
    const record = complete();
    record.options[0] = {
      ...filled("A shared spreadsheet"),
      cells: { ...filled("x").cells, "book-a-table": "From another brief" },
    };
    expect(recordGaps(record, patterns)).toEqual([{ kind: "rows" }]);
  });

  it("says each gap as one short instruction", () => {
    expect(
      [
        { kind: "options" } as const,
        { kind: "cells", option: "A queue", empty: 1 } as const,
        { kind: "cells", option: "A queue", empty: 3 } as const,
        { kind: "pick" } as const,
        { kind: "part", part: "revisit" } as const,
        { kind: "rows" } as const,
      ].map(gapText),
    ).toEqual([
      "Name at least two options.",
      "Fill the empty cell under A queue.",
      "Fill the 3 empty cells under A queue.",
      "Choose which option is your pick.",
      "Write what would make you revisit it.",
      "This record was written for a different brief. Start again.",
    ]);
  });
});
