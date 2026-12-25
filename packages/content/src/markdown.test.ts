import { describe, expect, it } from "vitest";
import { markdownProblems } from "./explanation.ts";
import {
  isSafeUrl,
  markdownHeadings,
  markdownText,
  parseMarkdown,
} from "./markdown.ts";

const TABLE = "| Operation | Cost |\n|---|---|\n| Read by index | `O(1)` |\n";

describe("parseMarkdown", () => {
  it("reads a GFM table as a table", () => {
    const [table] = parseMarkdown(TABLE).children;
    expect(table?.type).toBe("table");
    if (table?.type !== "table") return;
    expect(table.children).toHaveLength(2);
    expect(table.children[1]?.children[1]?.children[0]).toMatchObject({
      type: "inlineCode",
      value: "O(1)",
    });
  });

  it("reads Windows line endings the same way", () => {
    const unix = parseMarkdown(TABLE).children[0]?.type;
    expect(
      parseMarkdown(TABLE.replaceAll("\n", "\r\n")).children[0]?.type,
    ).toBe(unix);
  });
});

describe("markdownProblems in tables", () => {
  it("finds an unsafe link inside a table cell", () => {
    const text = "| a |\n|---|\n| [x](javascript:alert(1)) |\n";
    expect(markdownProblems(text).map((p) => p.message)).toEqual([
      'link "javascript:alert(1)" must start with https:// or #',
    ]);
  });

  it("finds raw HTML inside a table cell", () => {
    const text = "| a |\n|---|\n| <img src=x onerror=alert(1)> |\n";
    expect(markdownProblems(text).map((p) => p.message)).toEqual([
      "must not hold raw HTML",
    ]);
  });
});

describe("isSafeUrl", () => {
  it.each(["https://docs.oracle.com/", "#arrays"])("allows %s", (url) =>
    expect(isSafeUrl(url)).toBe(true),
  );

  it.each([
    "http://example.com",
    "javascript:alert(1)",
    "https:///evil",
    "https:/\\evil",
    "//evil.example",
    "mailto:a@b.c",
    "",
  ])("refuses %j", (url) => expect(isSafeUrl(url)).toBe(false));

  it.each([
    "https://good.example@evil.example/",
    "https://user:secret@evil.example/page",
    "https://good.example\\@evil.example/",
  ])("refuses a user name or password in %j", (url) =>
    expect(isSafeUrl(url)).toBe(false),
  );

  it("allows an @ after the host", () => {
    expect(isSafeUrl("https://example.com/@anna?to=a@b.c")).toBe(true);
  });
});

describe("markdownText", () => {
  it("keeps the words and code of a card's question, without the marks", () => {
    expect(markdownText("Why does `plan_seats()` return `seat_rows`?")).toBe(
      "Why does plan_seats() return seat_rows?",
    );
    expect(markdownText("Why is a *sorted* array's search **O(log n)**?")).toBe(
      "Why is a sorted array's search O(log n)?",
    );
    expect(
      markdownText("See [the guide](https://example.com/guide) first."),
    ).toBe("See the guide first.");
  });

  it("puts a space between blocks and drops HTML tags", () => {
    expect(markdownText("First line\n\n- one\n- two")).toBe(
      "First line one two",
    );
    expect(markdownText("Safe <script>alert(1)</script> text")).toBe(
      "Safe alert(1) text",
    );
  });
});

describe("markdownHeadings", () => {
  it("lists each heading's words and level, in order", () => {
    const text =
      "# Model answer\n\nText.\n\n## Using `SKIP LOCKED`\n\n### What *can*   go wrong\n";
    expect(markdownHeadings(text)).toEqual([
      { text: "Model answer", level: 1 },
      { text: "Using SKIP LOCKED", level: 2 },
      { text: "What can go wrong", level: 3 },
    ]);
  });

  it("skips a line that only looks like a heading", () => {
    const text =
      "```md\n## In a code block\n```\n\n> ## In a quote\n\n#NoSpace\n";
    expect(markdownHeadings(text)).toEqual([]);
  });
});
