import { describe, expect, it } from "vitest";
import { expandInput, MAX_RECIPE_ITEMS } from "./recipes.ts";

/** Expands one parameter, with anything reported */
function expand(nums: unknown) {
  const reported: string[] = [];
  const input = expandInput({ nums }, (message) => reported.push(message));
  return { nums: input?.nums, reported };
}

describe("expandInput", () => {
  it.each([
    ["a value", { $repeat: 1, times: 3 }, [1, 1, 1]],
    [
      "a row",
      { $repeat: [0, 1], times: 2 },
      [
        [0, 1],
        [0, 1],
      ],
    ],
    ["a word into a list", { $repeat: "ab", times: 2 }, ["ab", "ab"]],
    [
      "text into longer text",
      { $repeat: "ab", times: 3, as: "text" },
      "ababab",
    ],
    [
      "a recipe",
      { $repeat: { $repeat: 1, times: 2 }, times: 2 },
      [
        [1, 1],
        [1, 1],
      ],
    ],
    ["a range", { $range: [-1, 2] }, [-1, 0, 1, 2]],
    ["a range of one", { $range: [5, 5] }, [5]],
    [
      "a chain",
      { $chain: 4 },
      [
        [0, 1],
        [1, 2],
        [2, 3],
      ],
    ],
    ["a recipe inside a list", [[9], { $range: [1, 2] }], [[9], [1, 2]]],
  ])("expands %s", (_, recipe, made) => {
    expect(expand(recipe)).toEqual({ nums: made, reported: [] });
  });

  it.each([
    ["plain data", [1, "a$b", null, [true]]],
    ["an object with no recipe", { repeat: 1, times: 3 }],
  ])("leaves %s as it is", (_, value) => {
    expect(expand(value)).toEqual({ nums: value, reported: [] });
  });

  it("makes rows that can change on their own", () => {
    const rows = expand({ $repeat: [0], times: 2 }).nums as number[][];
    rows[0]?.push(1);
    expect(rows).toEqual([[0, 1], [0]]);
  });

  it.each([
    [
      "a misspelled recipe",
      { $repaet: 1, times: 3 },
      "must use one recipe, $repeat, $range, or $chain",
    ],
    [
      "a name every object has",
      { $: 1, constructor: 1 },
      "must use one recipe, $repeat, $range, or $chain",
    ],
    [
      "two recipes at once",
      { $range: [1, 2], $chain: 3 },
      "must use one recipe, $repeat, $range, or $chain",
    ],
    [
      "a misspelled field",
      { $repeat: 1, time: 3 },
      "has a field that $repeat doesn't take",
    ],
    [
      "a field from another recipe",
      { $chain: 3, times: 2 },
      "has a field that $chain doesn't take",
    ],
    [
      "no times",
      { $repeat: 1 },
      "$repeat needs times, a whole number of at least 1",
    ],
    [
      "times of 0",
      { $repeat: 1, times: 0 },
      "$repeat needs times, a whole number of at least 1",
    ],
    [
      "times that isn't whole",
      { $repeat: 1, times: 1.5 },
      "$repeat needs times, a whole number of at least 1",
    ],
    [
      "an unknown as",
      { $repeat: "a", times: 2, as: "list" },
      '$repeat can only have as set to "text"',
    ],
    [
      "a number as text",
      { $repeat: 1, times: 2, as: "text" },
      '$repeat needs text when as is "text"',
    ],
    [
      "a backward range",
      { $range: [3, 1] },
      "$range must be two whole numbers, with the smaller one first",
    ],
    [
      "a range with one end",
      { $range: [3] },
      "$range must be two whole numbers, with the smaller one first",
    ],
    [
      "a chain of one",
      { $chain: 1 },
      "$chain must be a whole number of at least 2",
    ],
    [
      "a chain of text",
      { $chain: "3" },
      "$chain must be a whole number of at least 2",
    ],
  ])("refuses %s", (_, recipe, message) => {
    expect(expand(recipe)).toEqual({
      nums: undefined,
      reported: [`input/nums ${message}`],
    });
  });

  it("says where in a list the recipe is", () => {
    expect(expand([1, [{ $chain: 0 }]]).reported).toEqual([
      "input/nums/1/0 $chain must be a whole number of at least 2",
    ]);
  });

  it("reports each parameter, and never repeats an unsafe name", () => {
    const reported: string[] = [];
    const input = expandInput(
      { nums: { $chain: 0 }, "<b>": { $chain: 0 }, target: 9 },
      (message) => reported.push(message),
    );
    expect(input).toBeUndefined();
    expect(reported).toEqual([
      "input/nums $chain must be a whole number of at least 2",
      "input $chain must be a whole number of at least 2",
    ]);
  });

  const half = MAX_RECIPE_ITEMS / 2;
  it.each([
    ["values", { $repeat: 1, times: MAX_RECIPE_ITEMS }],
    ["letters", { $repeat: "ab", times: half, as: "text" }],
    ["a range", { $range: [1, MAX_RECIPE_ITEMS] }],
    ["a chain", { $chain: half + 1 }],
  ])("allows the most items from %s", (_, recipe) => {
    expect(expand(recipe).reported).toEqual([]);
  });

  it.each([
    ["values", { $repeat: 1, times: MAX_RECIPE_ITEMS + 1 }],
    ["letters", { $repeat: "ab", times: half + 1, as: "text" }],
    ["empty rows", { $repeat: [], times: MAX_RECIPE_ITEMS + 1 }],
    ["a range", { $range: [0, MAX_RECIPE_ITEMS] }],
    ["a chain", { $chain: half + 2 }],
    [
      "a recipe in a recipe",
      { $repeat: { $repeat: 1, times: 1000 }, times: 101 },
    ],
    ["a huge count", { $repeat: 1, times: Number.MAX_SAFE_INTEGER }],
  ])("refuses too many items from %s", (_, recipe) => {
    expect(expand(recipe)).toEqual({
      nums: undefined,
      reported: ["input/nums makes more than 100,000 items"],
    });
  });
});
