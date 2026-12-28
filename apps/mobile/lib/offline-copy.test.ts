import { describe, expect, it } from "vitest";
import {
  keptLine,
  needsConnection,
  nextSavedLine,
  offlineLine,
  savedNote,
} from "./offline-copy";
import type { OfflineDay } from "./saved-week";

const day = (over: Partial<OfflineDay>) =>
  ({
    tomorrow: 0,
    later: false,
    newWait: true,
    through: "2026-12-30",
    ...over,
  }) as OfflineDay;

describe("what Today says with no connection", () => {
  it("says recall still works, or how many reviews are kept", () => {
    expect(offlineLine(false, 0)).toBe(
      "You're offline. Recall still works, and your answers sync when you're back online.",
    );
    expect(offlineLine(false, 1)).toBe(
      "You're offline. 1 review is kept on this phone, and it syncs when you're back online.",
    );
    expect(offlineLine(false, 8)).toBe(
      "You're offline. 8 reviews are kept on this phone, and they sync when you're back online.",
    );
  });

  it("doesn't blame the phone's connection when it has one", () => {
    expect(offlineLine(true, 0)).toBe(
      "We can't reach Meritory right now. Recall still works, and your answers sync once we can.",
    );
  });

  it("says what waits and how far ahead the cards go", () => {
    expect(savedNote(day({}), false)).toBe(
      "New cards wait until you're online. Cards due through December 30 are saved on this phone.",
    );
    expect(savedNote(day({}), true)).toBe(
      "New cards wait until we can reach Meritory. Cards due through December 30 are saved on this phone.",
    );
    expect(savedNote(day({ newWait: false }), false)).toBe(
      "Cards due through December 30 are saved on this phone.",
    );
    expect(needsConnection(1)).toBe("This one needs a connection.");
    expect(needsConnection(2)).toBe("These need a connection.");
  });

  it("says what comes next once today's cards are done", () => {
    expect(nextSavedLine(day({ tomorrow: 5, later: true }))).toBe(
      "5 more come up tomorrow, and they're saved on this phone.",
    );
    expect(nextSavedLine(day({ tomorrow: 1, later: true }))).toBe(
      "1 more comes up tomorrow, and it's saved on this phone.",
    );
    expect(nextSavedLine(day({ later: true }))).toBe(
      "Cards due through December 30 are saved on this phone.",
    );
    expect(nextSavedLine(day({}))).toBe(
      "Nothing more comes up through December 30.",
    );
    expect(nextSavedLine(day({ tomorrow: null }))).toBe(
      "Today is the last day saved on this phone.",
    );
  });

  it("says a sitting's answers are kept", () => {
    expect(keptLine(1)).toBe(
      "It's kept on this phone, and it syncs when you're back online.",
    );
    expect(keptLine(8)).toBe(
      "They're kept on this phone, and they sync when you're back online.",
    );
  });
});
