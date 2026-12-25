import { describe, expect, it } from "vitest";
import { call, marks, POINT_IDS } from "./testing.ts";
import { optionsFor, total, votedMarks } from "./vote.ts";

describe("votedMarks", () => {
  it("meets a point when 2 of 3 runs say so", () => {
    const calls = [
      call("a1", 1, "yyynnnyn"),
      call("a1", 2, "yynynnny"),
      call("a1", 3, "ynyynnnn"),
    ];
    expect(votedMarks(POINT_IDS, calls, 3)).toEqual(marks("yyyynnnn"));
  });

  it("takes the first run alone for the option with 1 run", () => {
    const calls = [
      call("a1", 2, "nnnnnnnn"),
      call("a1", 1, "yyynnnyn"),
      call("a1", 3, "nnnnnnnn"),
    ];
    expect(votedMarks(POINT_IDS, calls, 1)).toEqual(marks("yyynnnyn"));
  });

  it("never fills in for a failed first run from a later one", () => {
    const calls = [call("a1", 1, null), call("a1", 2, "yyyyyyyy")];
    expect(votedMarks(POINT_IDS, calls, 1)).toEqual(marks("--------"));
  });

  it("decides only the points a failed run couldn't swing", () => {
    const calls = [
      call("a1", 1, "yynnyyyy"),
      call("a1", 2, null),
      call("a1", 3, "ynyn" + "yyyy"),
    ];
    // Two runs agree on points 1 and 4 to 8, and split on 2 and 3
    expect(votedMarks(POINT_IDS, calls, 3)).toEqual(marks("y--nyyyy"));
  });

  it("decides nothing from one run of three", () => {
    expect(votedMarks(POINT_IDS, [call("a1", 1, "yyyyyyyy")], 3)).toEqual(
      marks("--------"),
    );
  });

  it("needs 3 of 5", () => {
    const calls = [1, 2, 3, 4, 5].map((run) =>
      call("a1", run, run <= 3 ? "ynnnnnnn" : "nynnnnnn"),
    );
    expect(votedMarks(POINT_IDS, calls, 5)).toEqual(marks("ynnnnnnn"));
  });
});

describe("total", () => {
  it("counts the met points, and gives none when any point is unknown", () => {
    expect(total(marks("yynnynnn"))).toBe(3);
    expect(total(marks("nnnnnnnn"))).toBe(0);
    expect(total(marks("yy-nynnn"))).toBeNull();
    expect(total(undefined)).toBeNull();
  });
});

describe("optionsFor", () => {
  it("offers the first run alone, then every run voting", () => {
    expect(optionsFor(3)).toEqual([
      { name: "1 run", runs: 1 },
      { name: "3 runs that vote", runs: 3 },
    ]);
    expect(optionsFor(1)).toEqual([{ name: "1 run", runs: 1 }]);
  });
});
