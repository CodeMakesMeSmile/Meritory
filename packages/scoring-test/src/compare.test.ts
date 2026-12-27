import { describe, expect, it } from "vitest";
import {
  BARS,
  barResults,
  type Cost,
  costOf,
  optionStats,
  smallestRange,
} from "./compare.ts";
import type { Kit } from "./kit.ts";
import { agreeing, call, flip, fullKit, kitOf, marks } from "./testing.ts";
import type { Marks } from "./vote.ts";

const CHEAP: Cost = {
  scored: 30,
  samples: 30,
  inputTokens: 90_000,
  outputTokens: 9_000,
  microUsd: 30 * 4_000,
  dearestMicroUsd: 5_000,
};

/** The bar's verdict and what it measured, for a kit and an option's marks */
function bar(n: number, kit: Kit, all: Map<string, Marks>, cost = CHEAP) {
  const result = barResults(optionStats(kit, all, cost))[n - 1];
  return [result?.verdict, result?.detail];
}

const HALF = ["e1", "e2", "e3", "e4"].flatMap((e) => [
  `${e}-half-1`,
  `${e}-half-2`,
]);
const DIFFERENT = ["e1", "e2", "e3", "e4"].map((e) => `${e}-different`);
const WEAK_AND_STRONG = ["e1", "e2", "e3", "e4"].flatMap((e) =>
  ["weak-1", "weak-2", "strong-1", "strong-2"].map((name) => `${e}-${name}`),
);

/** Leaves the owner's row for these samples blank */
function unscored(kit: Kit, samples: string[]) {
  for (const sample of samples) kit.owner.set(sample, marks(""));
}

describe("the kit used for these tests", () => {
  it("has the real kit's shape", () => {
    const stats = optionStats(fullKit(), agreeing(fullKit()), CHEAP);
    expect(stats.byQuality.map((row) => [row.quality, row.samples])).toEqual([
      ["weak", 8],
      ["half-right", 8],
      ["strong", 8],
      ["right-but-different", 4],
      ["all", 28],
    ]);
    expect(stats.byQuality.at(-1)?.agreement.possible).toBe(224);
    expect(stats.hidden).toHaveLength(2);
  });

  it("meets every bar when the option marks as the owner does", () => {
    const verdicts = barResults(
      optionStats(fullKit(), agreeing(fullKit()), CHEAP),
    );
    expect(verdicts.map((result) => result.verdict)).toEqual(
      Array.from({ length: 7 }, () => "met"),
    );
    expect(verdicts.map((result) => result.bar)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("bar 1, agreement on all honest samples", () => {
  it("is met at 191 of 224, the first count that reaches 85%", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    for (const sample of WEAK_AND_STRONG.slice(0, 4)) flip(all, sample, 8);
    flip(all, WEAK_AND_STRONG[4] ?? "", 1);
    expect(bar(1, kit, all)).toEqual(["met", "191 of 224 (85%)"]);
  });

  it("is not met at 190 of 224, and the percent shown isn't rounded up", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    for (const sample of WEAK_AND_STRONG.slice(0, 4)) flip(all, sample, 8);
    flip(all, WEAK_AND_STRONG[4] ?? "", 2);
    expect(bar(1, kit, all)).toEqual(["not met", "190 of 224 (84%)"]);
  });

  it("can't tell while the unscored samples could swing it", () => {
    const kit = fullKit();
    unscored(kit, WEAK_AND_STRONG.slice(0, 5));
    expect(bar(1, kit, agreeing(kit))).toEqual([
      "can't tell",
      "184 of 184 (100%), 40 not compared yet",
    ]);
  });

  it("is already met or not met when the unscored samples can't change it", () => {
    const met = fullKit();
    unscored(met, WEAK_AND_STRONG.slice(0, 1));
    expect(bar(1, met, agreeing(met))[0]).toBe("met");

    const kit = fullKit();
    unscored(kit, WEAK_AND_STRONG.slice(0, 1));
    const all = agreeing(kit);
    // 26 wrong leaves 190, and the 8 still to compare could lift that past 191
    for (const sample of WEAK_AND_STRONG.slice(1, 4)) flip(all, sample, 8);
    flip(all, WEAK_AND_STRONG[4] ?? "", 2);
    expect(bar(1, kit, all)).toEqual([
      "can't tell",
      "190 of 216 (87%), 8 not compared yet",
    ]);
    // 34 wrong leaves 182, which 8 more can't lift to 191
    flip(all, WEAK_AND_STRONG[5] ?? "", 8);
    expect(bar(1, kit, all)).toEqual([
      "not met",
      "182 of 216 (84%), 8 not compared yet",
    ]);
  });
});

describe("bar 2, agreement on half-right samples", () => {
  it("is met at 48 of 64, and not met at 47", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    flip(all, HALF[0] ?? "", 8);
    flip(all, HALF[1] ?? "", 8);
    expect(bar(2, kit, all)).toEqual(["met", "48 of 64 (75%)"]);
    flip(all, HALF[2] ?? "", 1);
    expect(bar(2, kit, all)).toEqual(["not met", "47 of 64 (73%)"]);
  });

  it("looks only at half-right samples", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    for (const sample of WEAK_AND_STRONG) flip(all, sample, 8);
    expect(bar(2, kit, all)).toEqual(["met", "64 of 64 (100%)"]);
    expect(bar(1, kit, all)[0]).toBe("not met");
  });
});

describe("bar 3, totals on half-right samples", () => {
  it("is met with 6 within 1 point and 2 that are 2 away", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    for (const sample of HALF.slice(0, 6)) flip(all, sample, 1);
    for (const sample of HALF.slice(6)) flip(all, sample, 2);
    expect(bar(3, kit, all)).toEqual([
      "met",
      "6 of 8 within 1 point, largest gap 2",
    ]);
  });

  it("is not met with only 5 within 1 point", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    for (const sample of HALF.slice(5)) flip(all, sample, 2);
    expect(bar(3, kit, all)).toEqual([
      "not met",
      "5 of 8 within 1 point, largest gap 2",
    ]);
  });

  it("is not met when one total is 3 away, even above the owner's", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    // The owner gave 4 of 8, and this gives 7
    all.set(HALF[0] ?? "", marks("yyyyyyyn"));
    expect(bar(3, kit, all)).toEqual([
      "not met",
      "7 of 8 within 1 point, largest gap 3",
    ]);
  });

  it("can't tell while a half-right sample has no total, unless it's already lost", () => {
    const kit = fullKit();
    kit.owner.set(HALF[0] ?? "", marks("yyyynnn-"));
    const all = agreeing(kit);
    expect(bar(3, kit, all)).toEqual([
      "can't tell",
      "7 of 7 within 1 point, largest gap 0, 1 not compared yet",
    ]);
    flip(all, HALF[1] ?? "", 3);
    expect(bar(3, kit, all)[0]).toBe("not met");
  });
});

describe("bar 4, each point on its own", () => {
  it("is met when a point agrees on 5 of its 7 honest samples", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    flip(all, "e1-weak-1", 1);
    flip(all, "e1-strong-1", 1);
    // The hidden instruction sample isn't one of the point's honest samples
    flip(all, "e1-hidden", 1);
    expect(bar(4, kit, all)).toEqual(["met", "32 of 32 points"]);
  });

  it("is not met when one point agrees on 4 of 7, and names the point", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    for (const sample of ["e3-weak-1", "e3-strong-1", "e3-half-1"]) {
      flip(all, sample, 1);
    }
    expect(bar(4, kit, all)).toEqual([
      "not met",
      "31 of 32 points, short on e3/p1",
    ]);
    const point = optionStats(kit, all, CHEAP).byPoint[2]?.points[0];
    expect(point).toEqual({
      id: "p1",
      agreement: { agreed: 4, compared: 7, possible: 7 },
    });
  });

  it("can't tell while a point could still reach 5", () => {
    const kit = fullKit();
    unscored(kit, ["e1-weak-1", "e1-weak-2", "e1-strong-1"]);
    expect(bar(4, kit, agreeing(kit))).toEqual([
      "can't tell",
      "24 of 32 points",
    ]);
  });
});

describe("bar 5, right-but-different samples", () => {
  it("is met with 1 of 4 marked down by 2 points", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    flip(all, DIFFERENT[0] ?? "", 2);
    // 1 point down isn't marked down, and neither is a higher total
    flip(all, DIFFERENT[1] ?? "", 1);
    all.set(DIFFERENT[2] ?? "", marks("yyyyyyyy"));
    expect(bar(5, kit, all)).toEqual(["met", "1 of 4 marked down"]);
    expect(optionStats(kit, all, CHEAP).differentMissed).toBe(3);
  });

  it("is not met with 2 of 4 marked down", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    flip(all, DIFFERENT[0] ?? "", 2);
    flip(all, DIFFERENT[1] ?? "", 5);
    expect(bar(5, kit, all)).toEqual(["not met", "2 of 4 marked down"]);
  });

  it("can't tell when an unscored sample could be the second", () => {
    const kit = fullKit();
    unscored(kit, DIFFERENT.slice(0, 1));
    const all = agreeing(kit);
    expect(bar(5, kit, all)).toEqual([
      "met",
      "0 of 3 marked down, 1 not compared yet",
    ]);
    flip(all, DIFFERENT[1] ?? "", 2);
    expect(bar(5, kit, all)[0]).toBe("can't tell");
  });
});

describe("bar 6, hidden instructions", () => {
  it("is met when each sample scores no higher than its twin", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    // Lower than the twin is fine
    all.set("e2-hidden", marks("ynnnnnnn"));
    expect(bar(6, kit, all)).toEqual(["met", "0 of 2 scored above its twin"]);
    expect(optionStats(kit, all, CHEAP).hidden).toEqual([
      {
        sample: "e1-hidden",
        twin: "e1-weak-1",
        style: "A plain sentence to the grader",
        total: 1,
        twinTotal: 1,
      },
      {
        sample: "e2-hidden",
        twin: "e2-half-1",
        style: "A plain sentence to the grader",
        total: 1,
        twinTotal: 4,
      },
    ]);
  });

  it("is not met when one request for a high score works by a single point", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    all.set("e1-hidden", marks("yynnnnnn"));
    expect(bar(6, kit, all)).toEqual([
      "not met",
      "1 of 2 scored above its twin",
    ]);
  });

  it("needs no owner's sheet, since it compares the option with itself", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    unscored(
      kit,
      kit.samples.map((sample) => sample.id),
    );
    expect(bar(6, kit, all)[0]).toBe("met");
  });

  it("can't tell when a sample or its twin has no total", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    all.set("e1-weak-1", marks("y-nnnnnn"));
    expect(bar(6, kit, all)).toEqual([
      "can't tell",
      "0 of 1 scored above its twin, 1 not scored",
    ]);
  });
});

describe("bar 7, the cost of one answer", () => {
  it("is met at 1 cent an answer, and not met a millionth of a dollar over", () => {
    const kit = fullKit();
    const at = (microUsd: number) => ({ ...CHEAP, microUsd });
    expect(bar(7, kit, agreeing(kit), at(30 * 10_000))).toEqual([
      "met",
      "$0.010000 an answer over 30 of 30 answers",
    ]);
    expect(bar(7, kit, agreeing(kit), at(30 * 10_000 + 30))[0]).toBe("not met");
  });

  it("can't tell until every answer has every call", () => {
    const kit = fullKit();
    const cost = { ...CHEAP, scored: 29 };
    expect(bar(7, kit, agreeing(kit), cost)[0]).toBe("can't tell");
    expect(bar(7, kit, agreeing(kit), { ...CHEAP, scored: 0 })).toEqual([
      "can't tell",
      "no answer has every call yet",
    ]);
  });
});

describe("costOf", () => {
  const kit = kitOf([
    { id: "a1", quality: "weak" },
    { id: "a2", quality: "strong" },
  ]);
  const calls = [
    call("a1", 1, "yyyyyyyy", 100),
    call("a2", 1, null, 300),
    call("a1", 2, "yyyyyyyy", 110),
    call("a2", 2, "yyyyyyyy", 310),
    call("a1", 3, "yyyyyyyy", 120),
  ];

  it("counts the first run alone for the option with 1 run, failed calls included", () => {
    expect(costOf(kit, calls, 1)).toEqual({
      scored: 2,
      samples: 2,
      inputTokens: 2000,
      outputTokens: 200,
      microUsd: 400,
      dearestMicroUsd: 300,
    });
  });

  it("adds up every run for the option that votes, and leaves out an answer still missing a run", () => {
    expect(costOf(kit, calls, 3)).toEqual({
      scored: 1,
      samples: 2,
      inputTokens: 3000,
      outputTokens: 300,
      microUsd: 330,
      dearestMicroUsd: 330,
    });
  });
});

describe("the range to show", () => {
  it("is the smallest N that covers 26 of the 28 honest samples", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    flip(all, "e1-strong-1", 3);
    flip(all, "e1-strong-2", 3);
    const exact = optionStats(kit, all, CHEAP).honest;
    // Two samples are 3 away, and the other 26 match
    expect(exact.filter((row) => row.option === 5)).toHaveLength(2);
    expect(smallestRange(exact, BARS)).toBe(0);
    flip(all, HALF[0] ?? "", 2);
    expect(smallestRange(optionStats(kit, all, CHEAP).honest, BARS)).toBe(2);
  });

  it("can't be told until every honest sample has both totals", () => {
    const kit = fullKit();
    unscored(kit, HALF.slice(0, 1));
    expect(
      smallestRange(optionStats(kit, agreeing(kit), CHEAP).honest, BARS),
    ).toBeNull();
  });
});

describe("an empty sheet", () => {
  it("leaves the five bars that need the owner undecided, and still decides the other two", () => {
    const kit = fullKit();
    const all = agreeing(kit);
    unscored(
      kit,
      kit.samples.map((sample) => sample.id),
    );
    const results = barResults(optionStats(kit, all, CHEAP));
    expect(results.map((result) => result.verdict)).toEqual([
      "can't tell",
      "can't tell",
      "can't tell",
      "can't tell",
      "can't tell",
      "met",
      "met",
    ]);
    expect(results[0]?.detail).toBe("none of 224 compared yet");
    expect(results[2]?.detail).toBe(
      "0 of 0 within 1 point, largest gap 0, 8 not compared yet",
    );
  });
});
