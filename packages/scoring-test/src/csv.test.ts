import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv.ts";

describe("parseCsv", () => {
  it("reads rows with the line each starts on, whatever the line endings", () => {
    expect(
      parseCsv("\uFEFFsample,p1,notes\r\na1,y,\r\n\r\na2,n,fine\n"),
    ).toEqual([
      { line: 1, cells: ["sample", "p1", "notes"] },
      { line: 2, cells: ["a1", "y", ""] },
      { line: 4, cells: ["a2", "n", "fine"] },
    ]);
  });

  it("keeps commas, quotes, and line breaks inside a quoted cell", () => {
    expect(
      parseCsv('a1,y,"vague, and ""hand-wavy""\non limits"\na2,n,""'),
    ).toEqual([
      { line: 1, cells: ["a1", "y", 'vague, and "hand-wavy"\non limits'] },
      { line: 3, cells: ["a2", "n", ""] },
    ]);
  });

  it("refuses a quote that is never closed", () => {
    expect(parseCsv('a1,y,"never closed\n')).toBeNull();
  });

  it("reads an empty file as no rows", () => {
    expect(parseCsv("")).toEqual([]);
  });
});
