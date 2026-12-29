import { afterEach, describe, expect, it, vi } from "vitest";
import { createRecallApi } from "./api.ts";
import {
  isResetWord,
  resetDialog,
  resetDone,
  resetMismatch,
  resetRows,
  resetTypeLabel,
} from "./reset.ts";

const DSA = {
  scope: "track",
  trackId: "dsa",
  name: "Data structures and algorithms",
} as const;
const ALL = { scope: "everything" } as const;

afterEach(() => vi.unstubAllGlobals());

describe("reset words", () => {
  it("names what was picked", () => {
    expect(resetDialog(DSA).title).toBe(
      "Reset Data structures and algorithms?",
    );
    expect(resetDialog(ALL).title).toBe("Reset all your progress?");
    expect(resetDone(DSA)).toBe(
      "Data structures and algorithms is reset. Start a chapter whenever you're ready.",
    );
    expect(resetDone(ALL)).toBe(
      "Every track is reset. Start a chapter whenever you're ready.",
    );
  });

  it("takes the typed words in any case, with spaces around them", () => {
    expect(isResetWord(" Reset ", "track")).toBe(true);
    expect(isResetWord("RESET EVERYTHING", "everything")).toBe(true);
    for (const typed of ["", "rese", "reset everything", "r eset"]) {
      expect(isResetWord(typed, "track"), typed).toBe(false);
    }
    expect(isResetWord("reset", "everything")).toBe(false);
    expect(resetTypeLabel("everything")).toBe(
      'Type "reset everything" to confirm',
    );
    expect(resetMismatch("track")).toBe('Type "reset" to clear this track.');
    expect(resetMismatch("everything")).toBe(
      'Type "reset everything" to clear every track.',
    );
  });

  it("lists only what there is to clear", () => {
    const rows = resetRows({ cards: 12, attempts: 0, mistakes: 1, marks: 40 });
    expect(rows.map(({ label, count }) => [label, count])).toEqual([
      ["Recall cards, with their reviews", 12],
      ["Mistakes", 1],
      ["Marks", 40],
    ]);
  });
});

describe("asking for a reset", () => {
  it("names the track, or everything, and never both", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const { resetProgress } = createRecallApi();
    expect(await resetProgress(DSA, "reset")).toEqual({
      ok: true,
      data: undefined,
    });
    await resetProgress(ALL, "reset everything");
    // The owner types nothing
    await resetProgress(DSA);
    const sent = (fetch.mock.calls as unknown as [string, RequestInit][]).map(
      ([path, init]) => [path, init.method, JSON.parse(String(init.body))],
    );
    const path = "/api/v1/me/progress/reset";
    expect(sent).toEqual([
      [path, "POST", { trackId: "dsa", confirm: "reset" }],
      [path, "POST", { everything: true, confirm: "reset everything" }],
      [path, "POST", { trackId: "dsa" }],
    ]);
  });
});
