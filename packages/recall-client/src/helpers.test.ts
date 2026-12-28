import type {
  ContentResponse,
  RecallSessionResponse,
} from "@meritory/contracts";
import { describe, expect, it } from "vitest";
import {
  matchingIsRight,
  orderingIsRight,
  ordinal,
  shuffled,
} from "./grading.ts";
import {
  doneLine,
  lineAfterFailedUndo,
  lineAfterSave,
  literalMarkdown,
  promptOf,
  type SittingCard,
  showsUndo,
  sittingCards,
  tomorrowLine,
  UNDO_ERRORS,
  type UndoOffer,
  undoKeptText,
  undoRetryText,
} from "./sitting.ts";
import { longWait, shortWait } from "./time.ts";

const at = (iso: string) => new Date(iso);
const NOW = at("2026-11-19T15:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const MIN = 60_000;
// 4 a.m. Toronto time, 18 hours after NOW
const DAY_ENDS = at("2026-11-20T09:00:00Z");

describe("shuffled", () => {
  const items = ["a", "b", "c", "d", "e", "f"];

  it("keeps every item and gives the same order for the same seed", () => {
    const once = shuffled(items, "seed");
    expect([...once].sort()).toEqual(items);
    expect(shuffled(items, "seed")).toEqual(once);
  });

  it("gives another order for another seed", () => {
    const orders = new Set(
      ["a", "b", "c", "d", "e"].map((seed) => shuffled(items, seed).join("")),
    );
    expect(orders.size).toBeGreaterThan(1);
  });

  it("leaves the input alone", () => {
    shuffled(items, "seed");
    expect(items).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});

describe("grading", () => {
  it("checks an order", () => {
    expect(orderingIsRight([0, 1, 2], 3)).toBe(true);
    expect(orderingIsRight([0, 2, 1], 3)).toBe(false);
    expect(orderingIsRight([0, 1], 3)).toBe(false);
  });

  it("names a place", () => {
    expect([0, 1, 2, 3, 10, 11, 12, 20, 21].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
    ]);
  });

  it("checks matches", () => {
    expect(matchingIsRight(["O(1)", "O(n)"], ["O(1)", "O(n)"])).toBe(true);
    expect(matchingIsRight(["O(n)", "O(1)"], ["O(1)", "O(n)"])).toBe(false);
    expect(matchingIsRight(["O(1)", null], ["O(1)", "O(n)"])).toBe(false);
  });
});

describe("waits", () => {
  it("rounds to the largest unit, never below a minute", () => {
    expect(shortWait(NOW, later(10 * 1000))).toBe("1 min");
    expect(shortWait(NOW, later(-MIN))).toBe("1 min");
    expect(shortWait(NOW, later(6 * MIN))).toBe("6 min");
    expect(shortWait(NOW, later(90 * MIN))).toBe("2 h");
    expect(shortWait(NOW, later(54 * 24 * 60 * MIN))).toBe("54 d");
  });

  it("moves up a unit when rounding fills it", () => {
    expect(shortWait(NOW, later(24 * 60 * MIN - 400))).toBe("1 d");
    expect(longWait(NOW, later(24 * 60 * MIN - 400))).toBe("1 day");
    expect(shortWait(NOW, later(60 * MIN - 400))).toBe("1 h");
    expect(shortWait(NOW, later(23 * 60 * MIN))).toBe("23 h");
  });

  it("says it in words", () => {
    expect(longWait(NOW, later(MIN))).toBe("1 minute");
    expect(longWait(NOW, later(10 * MIN))).toBe("10 minutes");
    expect(longWait(NOW, later(24 * 60 * MIN))).toBe("1 day");
  });
});

const content = {
  hash: "h",
  tracks: [
    {
      id: "dsa",
      title: "DSA",
      rubrics: [],
      chapters: [
        {
          id: "arrays",
          title: "Array basics",
          cards: [{ id: "slice", prompt: "First", reworded: "Again" }],
        },
      ],
    },
  ],
} as unknown as ContentResponse;

function sessionCard(cardId: string, retry = false) {
  return {
    trackId: "dsa",
    chapterId: "arrays",
    cardId,
    version: 1,
    isNew: false,
    retry,
    dueAt: NOW.toISOString(),
    next: { again: "", hard: "", good: "", easy: "" },
  };
}

describe("sittingCards", () => {
  it("pairs due cards with their words and drops any the bundle lost", () => {
    const session = {
      newLeftToday: 10,
      cards: [sessionCard("slice"), sessionCard("gone")],
    } as RecallSessionResponse;
    const items = sittingCards(content, session);
    expect(items.map((i) => i.key)).toEqual(["dsa/arrays/slice"]);
    expect(items[0]?.chapterTitle).toBe("Array basics");
  });

  it("asks a missed card in other words", () => {
    const [first] = sittingCards(content, {
      newLeftToday: 0,
      cards: [sessionCard("slice", true)],
    } as RecallSessionResponse);
    expect(first && promptOf(first)).toBe("Again");
  });

  it("keeps a company card's words with it, rated like a free-answer card", () => {
    const company = {
      company: "Larkspur Payments",
      question: "What does <b>it</b> do?",
      answer: "Card *payments*.",
      url: null,
      foundOn: null,
    };
    const [item] = sittingCards(content, {
      newLeftToday: 0,
      cards: [
        {
          ...sessionCard("fact"),
          trackId: "job-company",
          chapterId: "job",
          company,
        },
      ],
    } as RecallSessionResponse);
    expect(item).toMatchObject({
      key: "job-company/job/fact",
      chapterTitle: "Larkspur Payments",
      company,
    });
    expect(item?.card.type).toBe("prompt");
    // Markdown shows it as written, so HTML stays text
    expect(item && promptOf(item)).toBe("What does \\<b\\>it\\<\\/b\\> do\\?");
    expect(literalMarkdown("a_b [c](d)")).toBe("a\\_b \\[c\\]\\(d\\)");
  });
});

describe("done screen", () => {
  const saved = (title: string, ms: number) => ({
    chapterTitle: title,
    dueAt: later(ms),
  });

  it("names the main chapter and the cards coming back soon", () => {
    expect(
      doneLine(
        [
          saved("Array basics", MIN),
          saved("Array basics", 10 * MIN),
          saved("Pointer basics", 3 * 24 * 60 * MIN),
        ],
        NOW,
        DAY_ENDS,
      ),
    ).toBe(
      "Nice steady work on Array basics. 2 cards come back within 10 minutes for one more look.",
    );
  });

  it("says when nothing else is due today", () => {
    expect(
      doneLine([saved("Pointer basics", 2 * 24 * 60 * MIN)], NOW, DAY_ENDS),
    ).toBe("Nice steady work on Pointer basics. Nothing else is due today.");
  });

  it("counts any card back before today's recall day ends", () => {
    expect(
      doneLine(
        [
          saved("Array basics", 3 * 60 * MIN),
          saved("Array basics", 20 * 60 * MIN),
        ],
        NOW,
        DAY_ENDS,
      ),
    ).toBe(
      "Nice steady work on Array basics. 1 card comes back within 3 hours for one more look.",
    );
  });

  it("only praises when the day's end didn't load", () => {
    expect(
      doneLine(
        [saved("Pointer basics", 10 * MIN)],
        NOW,
        DAY_ENDS,
        "It's kept.",
      ),
    ).toBe("It's kept. 1 card comes back within 10 minutes for one more look.");
    expect(doneLine([saved("Pointer basics", MIN)], NOW, null)).toBe(
      "Nice steady work on Pointer basics.",
    );
  });

  it("says what tomorrow holds, or nothing", () => {
    expect(tomorrowLine(4, true, 10)).toBe(
      "Tomorrow: 4 to recall and up to 10 new",
    );
    expect(tomorrowLine(0, true, 3)).toBe("Tomorrow: up to 3 new");
    expect(tomorrowLine(3, false, 10)).toBe("Tomorrow: 3 to recall");
    expect(tomorrowLine(0, false, 10)).toBeNull();
    // New cards are turned off in Settings
    expect(tomorrowLine(3, true, 0)).toBe("Tomorrow: 3 to recall");
    expect(tomorrowLine(0, true, 0)).toBeNull();
  });
});

describe("undo after a rating", () => {
  const item = (type: string) =>
    ({ session: { cardId: type }, card: { type } }) as unknown as SittingCard;
  const items = [item("prompt"), item("pick-one"), item("prompt")];
  const offer: UndoOffer = {
    kind: "offer",
    id: "r1",
    rating: "good",
    at: 2,
    busy: true,
    offline: false,
  };

  it("offers Undo after a free-answer rating, at that card's place", () => {
    const at = items[2] as SittingCard;
    expect(lineAfterSave(items, at.session, "r1", "good")).toEqual({
      ...offer,
      busy: false,
    });
  });

  it("offers nothing after a graded card, since its rating isn't tapped", () => {
    const at = items[1] as SittingCard;
    expect(lineAfterSave(items, at.session, "r2", "again")).toBeNull();
  });

  it("offers Undo after I don't know on a graded card, since that was tapped", () => {
    const at = items[1] as SittingCard;
    expect(lineAfterSave(items, at.session, "r2", "again", true)).toEqual({
      ...offer,
      id: "r2",
      rating: "again",
      at: 1,
      busy: false,
    });
  });

  it("shows only on the next card or the done screen", () => {
    expect(showsUndo(offer, 2)).toBe(false);
    expect(showsUndo(offer, 3)).toBe(true);
    expect(showsUndo(offer, 4)).toBe(false);
    expect(showsUndo(null, 3)).toBe(false);
  });

  it("keeps the rating when the API refuses, and says why", () => {
    expect(lineAfterFailedUndo(offer, UNDO_ERRORS.notLatest)).toEqual({
      kind: "kept",
      text: "That card was rated again on another device, so this rating stays.",
      at: 2,
    });
    expect(lineAfterFailedUndo(offer, UNDO_ERRORS.undoExpired)).toEqual({
      kind: "kept",
      text: "Undo has run out for that card, so it stays as Good.",
      at: 2,
    });
  });

  it("lets Undo be tried again when it didn't arrive", () => {
    expect(lineAfterFailedUndo(offer, undefined)).toEqual({
      ...offer,
      busy: false,
      offline: true,
    });
    const limited = lineAfterFailedUndo(offer, "rate_limited");
    expect(limited).toMatchObject({ kind: "offer", offline: true });
    // The connection isn't the cause, so the line doesn't blame it
    expect(undoRetryText(limited as UndoOffer)).toBe(
      "Too many tries. Wait a few seconds, then try again.",
    );
    expect(
      undoRetryText(lineAfterFailedUndo(offer, undefined) as UndoOffer),
    ).toBe("Undo didn't reach us. Check your connection, then try again.");
  });

  it("names the rating that stays", () => {
    expect(undoKeptText(UNDO_ERRORS.undoExpired, "again")).toBe(
      "Undo has run out for that card, so it stays as Missed.",
    );
    expect(undoKeptText(undefined, "again")).toBeNull();
  });
});
