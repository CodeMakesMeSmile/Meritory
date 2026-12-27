import { describe, expect, it } from "vitest";
import {
  heldNextLine,
  keptLine,
  lineText,
  needsConnection,
  nextSavedLine,
  offlineLine,
  type SittingLine,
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

it("says when a mistake's next step comes, with no date the API hasn't set", () => {
  expect(heldNextLine("recall-1")).toBe("Recall 2 comes in 2 days.");
  expect(heldNextLine("recall-2")).toBe("Its transfer check comes in 4 days.");
});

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
    expect(keptLine(1, 1)).toBe(
      "It's kept on this phone, and it syncs when you're back online.",
    );
    expect(keptLine(8, 8)).toBe(
      "They're kept on this phone, and they sync when you're back online.",
    );
  });

  it("says how many are kept when the rest saved", () => {
    expect(keptLine(1, 8)).toBe(
      "1 of them is kept on this phone, and it syncs when you're back online.",
    );
    expect(keptLine(3, 8)).toBe(
      "3 of them are kept on this phone, and they sync when you're back online.",
    );
  });
});

describe("the line above the next card", () => {
  const offer: SittingLine = {
    kind: "offer",
    id: "r1",
    rating: "good",
    at: 0,
    busy: false,
    offline: false,
  };

  it("says where the last rating is", () => {
    expect(lineText({ ...offer, held: true })).toEqual({
      text: "Last card kept on this phone as Good.",
      failed: false,
    });
    expect(lineText({ ...offer, held: false })).toEqual({
      text: "Last card saved as Good.",
      failed: false,
    });
  });

  it("says why an Undo didn't work", () => {
    expect(lineText({ ...offer, held: true, stuck: true })).toEqual({
      text: "This phone couldn't undo that rating. Try again.",
      failed: true,
    });
    expect(lineText({ ...offer, held: true, offline: true })).toEqual({
      text: "Undo didn't reach us. Check your connection, then try again.",
      failed: true,
    });
    expect(lineText({ kind: "kept", text: "It stays.", at: 0 })).toEqual({
      text: "It stays.",
      failed: true,
    });
  });
});
