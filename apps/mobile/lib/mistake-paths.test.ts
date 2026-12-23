import { describe, expect, it } from "vitest";
import { mistakePaths, thisYear } from "./mistake-paths";

describe("mistakePaths", () => {
  const paths = mistakePaths("https://example.test");

  it("opens exercises and chapters on the website", () => {
    expect(paths.chapter("sample", "splitting amounts")).toBe(
      "https://example.test/tracks/sample/chapters/splitting%20amounts",
    );
    expect(
      paths.exercise("sample", "splitting-amounts", "share-the-bill"),
    ).toBe(
      "https://example.test/tracks/sample/chapters/splitting-amounts/exercises/share-the-bill",
    );
  });

  it("opens a card's recall in the app", () => {
    expect(paths.recall).toBe("/recall");
  });
});

describe("thisYear", () => {
  it("is the phone's year", () => {
    expect(thisYear(new Date(2026, 11, 23))).toBe("2026");
  });
});
