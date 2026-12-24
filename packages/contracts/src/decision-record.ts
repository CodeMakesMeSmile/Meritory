import { ID_PATTERN, TEXT_PATTERN } from "@meritory/content";

/** How many options a record compares at most */
export const MAX_RECORD_OPTIONS = 3;

/** The fewest named options a record needs before it can be scored */
export const MIN_RECORD_OPTIONS = 2;

export const MAX_OPTION_NAME = 80;
export const MAX_RECORD_CELL = 300;
export const MAX_RECORD_TEXT = 2000;

/** The rows every record has under the brief's access patterns */
export const RECORD_ROWS = [
  { id: "who-knows-it", text: "Who knows it" },
  { id: "monthly-cost", text: "Monthly cost" },
  { id: "new-things", text: "New things to run" },
] as const;

/** The three parts a record ends with, in the order they're shown */
export const RECORD_PARTS = [
  { id: "decision", text: "Decision" },
  { id: "consequences", text: "Consequences" },
  { id: "revisit", text: "Revisit when" },
] as const;
export type RecordPart = (typeof RECORD_PARTS)[number]["id"];

export interface RecordOption {
  /** Empty while the option isn't used */
  name: string;
  /** What the option does for each row, by the row's id */
  cells: Record<string, string>;
}

/** A learner's decision record, kept as the JSON text of a practice answer */
export interface DecisionRecord {
  /** Always MAX_RECORD_OPTIONS long */
  options: RecordOption[];
  /** The picked option's place in the list, or null before one is picked */
  pick: number | null;
  decision: string;
  consequences: string;
  revisit: string;
}

const TEXT = new RegExp(TEXT_PATTERN);
const ID = new RegExp(ID_PATTERN);

const isWords = (value: unknown, maxLength: number): value is string =>
  typeof value === "string" && value.length <= maxLength && TEXT.test(value);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Only these keys, so nothing else rides along in a saved answer */
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length &&
  keys.every((key) => key in value);

function isOption(value: unknown): value is RecordOption {
  if (!isObject(value) || !hasOnly(value, ["name", "cells"])) return false;
  if (!isWords(value.name, MAX_OPTION_NAME) || !isObject(value.cells)) {
    return false;
  }
  const cells = Object.entries(value.cells);
  // More rows than any brief has can't be a record written in the app
  return (
    cells.length <= 20 &&
    cells.every(
      ([row, cell]) =>
        row.length <= 80 && ID.test(row) && isWords(cell, MAX_RECORD_CELL),
    )
  );
}

function isRecord(value: unknown): value is DecisionRecord {
  if (
    !isObject(value) ||
    !hasOnly(value, ["options", "pick", "decision", "consequences", "revisit"])
  ) {
    return false;
  }
  const { options, pick } = value;
  return (
    Array.isArray(options) &&
    options.length === MAX_RECORD_OPTIONS &&
    options.every(isOption) &&
    (pick === null ||
      (Number.isInteger(pick) &&
        (pick as number) >= 0 &&
        (pick as number) < MAX_RECORD_OPTIONS)) &&
    RECORD_PARTS.every((part) => isWords(value[part.id], MAX_RECORD_TEXT))
  );
}

export function emptyRecord(): DecisionRecord {
  return {
    options: Array.from({ length: MAX_RECORD_OPTIONS }, () => ({
      name: "",
      cells: {},
    })),
    pick: null,
    decision: "",
    consequences: "",
    revisit: "",
  };
}

/** The record in a saved answer, or null when the text isn't one */
export function parseRecord(answer: string): DecisionRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer);
  } catch {
    return null;
  }
  return isRecord(parsed) ? parsed : null;
}

/** The text a record is saved as */
export function recordText(record: DecisionRecord): string {
  return JSON.stringify(record);
}

/** Whether nothing has been written in the record yet */
export function recordIsEmpty(record: DecisionRecord): boolean {
  return (
    record.options.every(
      (option) =>
        option.name.trim() === "" &&
        Object.values(option.cells).every((cell) => cell.trim() === ""),
    ) && RECORD_PARTS.every((part) => record[part.id].trim() === "")
  );
}

/** Every row of a record's table: the brief's patterns, then the fixed rows */
export function recordRows(
  patterns: readonly { id: string; text: string }[],
): { id: string; text: string; pattern: number | null }[] {
  return [
    ...patterns.map((pattern, index) => ({ ...pattern, pattern: index + 1 })),
    ...RECORD_ROWS.map((row) => ({ ...row, pattern: null })),
  ];
}

/** What a record still needs before it can be scored, in the order it's shown */
export type RecordGap =
  | { kind: "options" }
  | { kind: "cells"; option: string; empty: number }
  | { kind: "pick" }
  | { kind: "part"; part: RecordPart }
  | { kind: "rows" };

/**
 * What's missing from a record written against a brief's patterns. A record
 * with cells for rows the brief doesn't have was written for another brief.
 */
export function recordGaps(
  record: DecisionRecord,
  patterns: readonly { id: string }[],
): RecordGap[] {
  const gaps: RecordGap[] = [];
  const rows = [
    ...patterns.map((pattern) => pattern.id),
    ...RECORD_ROWS.map((row) => row.id),
  ];
  const known = new Set(rows);
  if (
    record.options.some((option) =>
      Object.keys(option.cells).some((row) => !known.has(row)),
    )
  ) {
    gaps.push({ kind: "rows" });
  }
  const named = record.options.filter((option) => option.name.trim() !== "");
  if (named.length < MIN_RECORD_OPTIONS) gaps.push({ kind: "options" });
  for (const option of named) {
    const empty = rows.filter(
      (row) => (option.cells[row] ?? "").trim() === "",
    ).length;
    if (empty > 0) gaps.push({ kind: "cells", option: option.name, empty });
  }
  const picked = record.pick === null ? undefined : record.options[record.pick];
  if (!picked || picked.name.trim() === "") gaps.push({ kind: "pick" });
  for (const part of RECORD_PARTS) {
    if (record[part.id].trim() === "")
      gaps.push({ kind: "part", part: part.id });
  }
  return gaps;
}

const PART_NAMES: Record<RecordPart, string> = {
  decision: "the decision",
  consequences: "the consequences",
  revisit: "what would make you revisit it",
};

/** A gap as one short instruction to the learner */
export function gapText(gap: RecordGap): string {
  switch (gap.kind) {
    case "options":
      return "Name at least two options.";
    case "cells":
      return gap.empty === 1
        ? `Fill the empty cell under ${gap.option}.`
        : `Fill the ${gap.empty} empty cells under ${gap.option}.`;
    case "pick":
      return "Choose which option is your pick.";
    case "part":
      return `Write ${PART_NAMES[gap.part]}.`;
    case "rows":
      return "This record was written for a different brief. Start again.";
  }
}
