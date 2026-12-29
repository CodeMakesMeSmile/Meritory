import Value from "typebox/value";
import { describe, expect, it } from "vitest";
import { ProgressResponse } from "./progress.ts";

const response = (recall: Record<string, unknown> = {}) => ({
  recall: {
    answered: 0,
    recalled: 0,
    missedThisWeek: 0,
    dueToday: 0,
    target: 90,
    ...recall,
  },
  tracks: [],
  ranks: [],
  rehearsals: [],
  gates: {
    firstTries: { passed: 0, goal: 8 },
    rehearsals: { passed: 0, goal: 3 },
  },
});

describe("ProgressResponse", () => {
  it("says whether any card was answered, and allows an older API to leave it out", () => {
    expect(Value.Check(ProgressResponse, response())).toBe(true);
    for (const answeredAny of [true, false]) {
      expect(Value.Check(ProgressResponse, response({ answeredAny }))).toBe(
        true,
      );
    }
    for (const answeredAny of [null, 1, "true"]) {
      expect(Value.Check(ProgressResponse, response({ answeredAny }))).toBe(
        false,
      );
    }
  });
});
