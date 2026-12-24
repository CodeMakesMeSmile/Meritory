import type { PracticeSession } from "@meritory/contracts";
import * as contracts from "@meritory/contracts";
import { CONTROL_ATTACKS } from "@meritory/security-testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BLOCKED_TEXT,
  CODING_MINUTES,
  checkApproach,
  clockEnded,
  codeRun,
  codeStage,
  draftRefusal,
  hiddenRun,
  MAX_COST,
  MAX_PLAN,
  MAX_REHEARSAL_CODE,
  readKeptCode,
  sentApproach,
  writeKeptCode,
} from "./code-rehearsal";

const store = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
  removeItem: (key: string) => store.delete(key),
};
vi.stubGlobal("window", { localStorage });

const T0 = Date.parse("2026-12-02T14:00:00Z");
const MINUTE = 60_000;
const ID = "6eb9b581-dd5d-4009-9975-04eccd55e61a";

const session = (over: Partial<PracticeSession> = {}) =>
  ({
    id: ID,
    mode: "rehearsal",
    startedAt: new Date(T0).toISOString(),
    endsAt: new Date(T0 + 30 * MINUTE).toISOString(),
    lockedAt: null,
    approach: null,
    code: null,
    runs: [],
    ...over,
  }) as PracticeSession;

const saved = {
  id: "r1",
  language: "typescript" as const,
  status: "fail" as const,
  passed: 1,
  total: 2,
  tests: [
    { name: "an even split", status: "pass" as const },
    { name: "a leftover cent", status: "fail" as const },
  ],
  durationMs: 900,
  ranAt: new Date(T0 + 20 * MINUTE).toISOString(),
};

describe("a coding rehearsal's numbers", () => {
  it("match the ones the API checks", () => {
    expect(CODING_MINUTES).toBe(contracts.CODING_REHEARSAL_MINUTES);
    expect(MAX_PLAN).toBe(contracts.MAX_PLAN);
    expect(MAX_COST).toBe(contracts.MAX_COST);
    expect(MAX_REHEARSAL_CODE).toBe(contracts.MAX_REHEARSAL_CODE);
  });
});

describe("codeStage", () => {
  const open = codeRun(session());
  const approach = { plan: "One pass", cost: "O(n)" };

  it("starts with nothing open", () => {
    expect(codeStage(null, T0)).toBe("start");
  });

  it("asks for the approach until the editor opens", () => {
    expect(codeStage(open, T0 + MINUTE)).toBe("approach");
    expect(codeStage(codeRun(session({ approach })), T0 + MINUTE)).toBe(
      "running",
    );
  });

  it("locks when the clock reaches the end, with or without an approach", () => {
    expect(codeStage(open, T0 + 30 * MINUTE - 1)).toBe("approach");
    expect(codeStage(open, T0 + 30 * MINUTE)).toBe("locked");
    const running = codeRun(session({ approach }));
    expect(codeStage(running, T0 + 30 * MINUTE - 1)).toBe("running");
    expect(codeStage(running, T0 + 30 * MINUTE)).toBe("locked");
  });

  it("stays locked once the server has locked it", () => {
    const locked = codeRun(
      session({
        approach,
        lockedAt: new Date(T0 + 10 * MINUTE).toISOString(),
      }),
    );
    expect(codeStage(locked, T0 + 11 * MINUTE)).toBe("locked");
  });
});

describe("clockEnded", () => {
  const running = codeRun(
    session({ approach: { plan: "One pass", cost: "O(n)" } }),
  );

  it("locks the page at once when the server's clock ran out first", () => {
    if (!running) throw new Error("The session is a rehearsal");
    // This device's clock is behind, so its own count says 10 minutes are left
    const at = T0 + 20 * MINUTE;
    expect(codeStage(running, at)).toBe("running");
    const ended = clockEnded(running, at);
    expect(ended.endsAt).toBe(at);
    expect(codeStage(ended, at)).toBe("locked");
    expect(ended).toMatchObject({
      sessionId: ID,
      approach: running.approach,
      lockedAt: null,
    });
  });

  it("never moves the end later", () => {
    if (!running) throw new Error("The session is a rehearsal");
    const late = clockEnded(running, T0 + 31 * MINUTE);
    expect(late.endsAt).toBe(T0 + 30 * MINUTE);
  });
});

describe("draftRefusal", () => {
  it("ends the clock when the server says time is up", () => {
    expect(draftRefusal("practice_deadline_passed")).toBe("time-up");
  });

  it("says a draft is too long for either 413 answer", () => {
    expect(draftRefusal("code_too_large")).toBe("too-long");
    expect(draftRefusal("payload_too_large")).toBe("too-long");
  });

  it("leaves anything else for the next save", () => {
    for (const code of [
      undefined,
      "practice_approach_needed",
      "practice_finished",
      "not_found",
      "rate_limited",
    ]) {
      expect(draftRefusal(code)).toBeNull();
    }
  });
});

describe("blocked reasons", () => {
  it("says what to do when the runner is off", () => {
    expect(BLOCKED_TEXT["runner-offline"]).toBe(
      "The code runner isn't running, and a rehearsal needs it to run the hidden tests. Start it in Ubuntu, then open this page again.",
    );
  });
});

describe("codeRun", () => {
  it("reads only a rehearsal", () => {
    expect(codeRun(session({ mode: "practice", endsAt: null }))).toBeNull();
  });

  it("carries the one saved run, without messages it never had", () => {
    const run = codeRun(session({ runs: [saved] }))?.run;
    expect(run).toMatchObject({ passed: 1, total: 2 });
    expect(run?.tests[1]).toEqual({
      name: "a leftover cent",
      status: "fail",
      message: undefined,
    });
    expect(run?.ranAt).toEqual(new Date(T0 + 20 * MINUTE));
  });

  it("adds the runner's messages from the visit that ran the tests", () => {
    const run = hiddenRun(saved, {
      version: 3,
      status: "fail",
      tests: [
        { name: "an even split", status: "pass" },
        { name: "a leftover cent", status: "fail", message: "got [34, 33]" },
      ],
    });
    expect(run.tests[1]?.message).toBe("got [34, 33]");
  });
});

describe("checkApproach", () => {
  it("needs both fields, and says which one is missing", () => {
    expect(checkApproach({ plan: " \n ", cost: "" })).toEqual({
      plan: "Write your plan to open the editor. A rough one is fine.",
      cost: "Add the time and space cost to open the editor.",
    });
    expect(checkApproach({ plan: "One pass", cost: "O(n)" })).toEqual({});
  });

  it("names a field that's too long", () => {
    expect(
      checkApproach({
        plan: "x".repeat(MAX_PLAN + 1),
        cost: "x".repeat(MAX_COST + 1),
      }),
    ).toEqual({
      plan: "Plan must be 2,000 characters or less.",
      cost: "Time and space cost must be 200 characters or less.",
    });
    expect(
      checkApproach({ plan: "x".repeat(MAX_PLAN), cost: "x".repeat(MAX_COST) }),
    ).toEqual({});
  });
});

describe("sentApproach", () => {
  it("trims both fields and keeps the plan's line breaks", () => {
    expect(sentApproach({ plan: "  One\npass ", cost: " O(n) " })).toEqual({
      plan: "One\npass",
      cost: "O(n)",
    });
  });

  it("leaves out the characters the server refuses", () => {
    for (const attack of CONTROL_ATTACKS) {
      const sent = sentApproach({ plan: attack, cost: attack });
      expect(sent.plan).not.toContain("\u0000");
      const codes = [...sent.cost].map((char) => char.charCodeAt(0));
      expect(codes.filter((code) => code < 32 || code === 127)).toEqual([]);
    }
  });
});

describe("kept code", () => {
  beforeEach(() => store.clear());

  it("comes back for the same exercise", () => {
    const kept = {
      sessionId: ID,
      language: "python" as const,
      codes: { python: "pass", typescript: "export {}" },
    };
    writeKeptCode("dsa", "pair-sum", kept);
    expect(readKeptCode("dsa", "pair-sum")).toEqual(kept);
    expect(readKeptCode("dsa", "other")).toBeNull();
    writeKeptCode("dsa", "pair-sum", null);
    expect(readKeptCode("dsa", "pair-sum")).toBeNull();
  });

  it("drops anything that doesn't fit", () => {
    const key = "meritory.rehearsal.dsa.pair-sum.code";
    for (const stored of [
      "not json",
      "[]",
      JSON.stringify({ sessionId: "nope", language: "python", codes: {} }),
      JSON.stringify({ sessionId: ID, language: "ruby", codes: {} }),
    ]) {
      store.set(key, stored);
      expect(readKeptCode("dsa", "pair-sum")).toBeNull();
    }
    store.set(
      key,
      JSON.stringify({
        sessionId: ID,
        language: "python",
        codes: {
          python: "x".repeat(MAX_REHEARSAL_CODE + 5),
          ruby: "puts 1",
          typescript: 7,
        },
      }),
    );
    expect(readKeptCode("dsa", "pair-sum")).toEqual({
      sessionId: ID,
      language: "python",
      codes: { python: "x".repeat(MAX_REHEARSAL_CODE) },
    });
  });
});
