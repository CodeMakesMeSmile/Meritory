import type { ProgressCounts, ResetCountsResponse } from "@meritory/contracts";
import { RESET_ERRORS } from "@meritory/contracts";
import { RESET_FAILED } from "@meritory/recall-client";
import { ATTACKS } from "@meritory/security-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  countsAfter,
  resetOptions,
  resumedReset,
  runReset,
  typedProblem,
} from "./reset-progress.ts";

const TRACKS = [
  { id: "dsa", name: "Data structures and algorithms" },
  { id: "system-design", name: "System design" },
];
const NONE: ProgressCounts = { cards: 0, attempts: 0, mistakes: 0, marks: 0 };
const DSA: ProgressCounts = { cards: 84, attempts: 12, mistakes: 5, marks: 46 };
const DESIGN: ProgressCounts = { cards: 9, attempts: 1, mistakes: 0, marks: 7 };
const ALL: ProgressCounts = { cards: 95, attempts: 13, mistakes: 5, marks: 53 };
const COUNTS: ResetCountsResponse = {
  tracks: [
    { trackId: "dsa", counts: DSA },
    { trackId: "system-design", counts: DESIGN },
  ],
  everything: ALL,
};

const options = resetOptions(COUNTS, TRACKS);
const track = {
  scope: "track",
  trackId: "dsa",
  name: "Data structures and algorithms",
} as const;
const everything = { scope: "everything" } as const;

describe("what can be reset", () => {
  it("lists started tracks by title, then Everything, each with its counts", () => {
    expect(options.map(({ label, counts }) => [label, counts])).toEqual([
      ["Data structures and algorithms", DSA],
      ["System design", DESIGN],
      ["Everything", ALL],
    ]);
  });

  it("is nothing before a track is started", () => {
    expect(resetOptions({ tracks: [], everything: NONE }, TRACKS)).toEqual([]);
  });

  it("offers Everything alone when only a job's cards have been answered", () => {
    const only = { tracks: [], everything: { ...NONE, cards: 2 } };
    expect(resetOptions(only, TRACKS).map(({ label }) => label)).toEqual([
      "Everything",
    ]);
  });

  it("takes a reset track out, and its counts out of Everything", () => {
    expect(countsAfter(COUNTS, track)).toEqual({
      tracks: [{ trackId: "system-design", counts: DESIGN }],
      everything: { cards: 11, attempts: 1, mistakes: 0, marks: 7 },
    });
    expect(countsAfter(COUNTS, everything)).toEqual({
      tracks: [],
      everything: NONE,
    });
  });
});

describe("the typed words", () => {
  it("must match what was picked, in any case", () => {
    expect(typedProblem("rest", track, false)).toBe(
      'Type "reset" to clear this track.',
    );
    expect(typedProblem("reset", everything, false)).toBe(
      'Type "reset everything" to clear every track.',
    );
    expect(typedProblem("", track, false)).not.toBeNull();
    expect(typedProblem(" Reset ", track, false)).toBeNull();
    expect(typedProblem("RESET EVERYTHING", everything, false)).toBeNull();
  });

  it("aren't asked of the owner", () => {
    expect(typedProblem("", track, true)).toBeNull();
    expect(typedProblem("", everything, true)).toBeNull();
  });
});

describe("back from confirming it's you", () => {
  it("asks again about the same pick", () => {
    expect(resumedReset({ trackId: "dsa" }, true, options)?.target).toEqual(
      track,
    );
    expect(resumedReset({ trackId: null }, true, options)?.target).toEqual(
      everything,
    );
  });

  it("drops it for another account, or with nothing waiting", () => {
    expect(resumedReset({ trackId: "dsa" }, false, options)).toBeNull();
    expect(resumedReset({ trackId: null }, false, options)).toBeNull();
    expect(resumedReset(null, true, options)).toBeNull();
  });

  it("drops a track this account hasn't started, or never had", () => {
    for (const trackId of ["behavioral", "*", ...ATTACKS]) {
      const found = resumedReset({ trackId }, true, options);
      // Only the real Everything stands for every track
      expect(found?.target.scope ?? null, trackId).toBe(
        trackId === "*" ? "everything" : null,
      );
    }
  });
});

describe("running a reset", () => {
  let kept: Map<string, string>;
  let calls: { method: string; path: string; body: unknown }[];
  let answers: (() => Response)[];

  const reply =
    (status: number, body: object | null = null) =>
    () =>
      new Response(body && JSON.stringify(body), { status });
  const dropped = () => {
    throw new TypeError("Failed to fetch");
  };

  beforeEach(() => {
    kept = new Map([
      ["meritory.practice.dsa.two-sum.v1", "{}"],
      ["meritory.code.system-design.x.python", "pass"],
    ]);
    calls = [];
    answers = [];
    vi.stubGlobal("window", {
      localStorage: {
        get length() {
          return kept.size;
        },
        key: (i: number) => [...kept.keys()][i] ?? null,
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
        removeItem: (key: string) => void kept.delete(key),
      },
    });
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      calls.push({
        method: init.method ?? "GET",
        path,
        body: init.body ? JSON.parse(String(init.body)) : null,
      });
      const answer = answers.shift();
      if (!answer) throw new Error("No answer left");
      return answer();
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  const drafts = () => [...kept.keys()].filter((key) => !/resets$/.test(key));

  it("sends the typed words once, then clears that track here", async () => {
    answers = [reply(204)];
    expect(await runReset(track, " Reset ")).toEqual({ kind: "done" });
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/v1/me/progress/reset",
        body: { trackId: "dsa", confirm: "Reset" },
      },
    ]);
    expect(drafts()).toEqual(["meritory.code.system-design.x.python"]);
  });

  it("clears every track here for everything, and the owner sends no words", async () => {
    answers = [reply(204)];
    expect(await runReset(everything, null)).toEqual({ kind: "done" });
    expect(calls[0]?.body).toEqual({ everything: true });
    expect(drafts()).toEqual([]);
  });

  it("asks an old sign-in to confirm, with nothing cleared and nothing sent again", async () => {
    answers = [reply(403, { code: "confirm_password", message: "" })];
    expect(await runReset(track, "reset")).toEqual({ kind: "confirm" });
    expect(calls).toHaveLength(1);
    expect(drafts()).toHaveLength(2);
  });

  it("goes to sign in when signed out", async () => {
    answers = [reply(401)];
    expect(await runReset(track, "reset")).toEqual({ kind: "signed_out" });
    expect(drafts()).toHaveLength(2);
  });

  it("says how long to wait after too many", async () => {
    answers = [reply(429, { code: "rate_limited", message: "" })];
    expect(await runReset(track, "reset")).toEqual({
      kind: "failed",
      text: "Too many tries. Wait 1 minute, then try again.",
    });
    expect(drafts()).toHaveLength(2);
  });

  it.each([
    ["the words are refused", 400, RESET_ERRORS.confirm],
    ["the track isn't there", 404, "not_found"],
  ])("fails when %s, without asking twice", async (_case, status, code) => {
    answers = [reply(status, { code, message: "" })];
    expect(await runReset(track, "reset")).toEqual({
      kind: "failed",
      text: RESET_FAILED,
    });
    expect(calls).toHaveLength(1);
    expect(drafts()).toHaveLength(2);
  });

  it.each([
    ["the server fails", reply(500)],
    ["the connection drops", dropped],
  ])("fails when %s and the progress is still there", async (_case, answer) => {
    answers = [answer, reply(200, COUNTS)];
    expect(await runReset(track, "reset")).toEqual({
      kind: "failed",
      text: RESET_FAILED,
    });
    expect(calls.map(({ method }) => method)).toEqual(["POST", "GET"]);
    expect(drafts()).toHaveLength(2);
  });

  it("doesn't claim either way when nothing can be reached", async () => {
    answers = [dropped, dropped];
    expect(await runReset(track, "reset")).toEqual({
      kind: "failed",
      text: "We didn't hear back, so we can't tell yet if Data structures and algorithms is reset. Reload in a minute to check.",
    });
    expect(drafts()).toHaveLength(2);
  });

  it("counts a reset whose answer got lost on the way back", async () => {
    answers = [dropped, reply(200, countsAfter(COUNTS, track))];
    expect(await runReset(track, "reset")).toEqual({ kind: "done" });
    expect(drafts()).toEqual(["meritory.code.system-design.x.python"]);
  });
});
