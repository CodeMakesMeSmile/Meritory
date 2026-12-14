import { NAME_PATTERN } from "./exercise.ts";
import { isRecord } from "./yaml-file.ts";

/** The most single values or letters one recipe can make, so a typo can't fill the bundle */
export const MAX_RECIPE_ITEMS = 100_000;

const SAFE_NAME = new RegExp(NAME_PATTERN);

/** Each recipe, with the fields it takes besides its own */
const RECIPES = new Map([
  ["$repeat", ["times", "as"]],
  ["$range", []],
  ["$chain", []],
]);

class RecipeError extends Error {}

function fail(path: string, message: string): never {
  throw new RecipeError(`${path} ${message}`);
}

/**
 * Replaces each recipe in a case's input with the data it stands for. When one
 * doesn't work, it's reported and there's no input to use.
 */
export function expandInput(
  input: Record<string, unknown>,
  report: (message: string) => void,
): Record<string, unknown> | undefined {
  let broken = false;
  const entries = Object.entries(input).map(([key, value]) => {
    try {
      const path = SAFE_NAME.test(key) ? `input/${key}` : "input";
      return [key, expand(value, path)];
    } catch (error) {
      if (!(error instanceof RecipeError)) throw error;
      report(error.message);
      broken = true;
      return [key, value];
    }
  });
  return broken ? undefined : Object.fromEntries(entries);
}

function expand(value: unknown, path: string): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => expand(item, `${path}/${index}`));
  }
  if (!isRecord(value)) return value;
  const fields = Object.keys(value);
  const names = fields.filter((field) => field.startsWith("$"));
  // Left for the type check, since no input type is an object
  if (names.length === 0) return value;

  const name = names[0] as string;
  const known = RECIPES.get(name);
  if (!known || names.length > 1) {
    fail(path, "must use one recipe, $repeat, $range, or $chain");
  }
  if (fields.some((field) => field !== name && !known.includes(field))) {
    fail(path, `has a field that ${name} doesn't take`);
  }
  if (name === "$repeat") return repeat(value, path);
  return name === "$range"
    ? range(value.$range, path)
    : chain(value.$chain, path);
}

function repeat({ $repeat, times, as }: Record<string, unknown>, path: string) {
  if (!isWhole(times) || times < 1) {
    fail(path, "$repeat needs times, a whole number of at least 1");
  }
  if (as !== undefined && as !== "text") {
    fail(path, '$repeat can only have as set to "text"');
  }
  const item = expand($repeat, path);
  checkSize(sizeOf(item) * times, path);
  if (as === undefined) {
    return Array.from({ length: times }, () => structuredClone(item));
  }
  if (typeof item !== "string") {
    fail(path, '$repeat needs text when as is "text"');
  }
  return item.repeat(times);
}

/** Every whole number from the first to the last, with both included */
function range(ends: unknown, path: string): number[] {
  const [first, last] = Array.isArray(ends) && ends.length === 2 ? ends : [];
  if (!isWhole(first) || !isWhole(last) || first > last) {
    fail(path, "$range must be two whole numbers, with the smaller one first");
  }
  const length = last - first + 1;
  checkSize(length, path);
  return Array.from({ length }, (_, index) => first + index);
}

/** The links that join 0 to 1, 1 to 2, and so on, through this many numbers */
function chain(length: unknown, path: string): [number, number][] {
  if (!isWhole(length) || length < 2) {
    fail(path, "$chain must be a whole number of at least 2");
  }
  const links = length - 1;
  checkSize(links * 2, path);
  return Array.from({ length: links }, (_, index) => [index, index + 1]);
}

function isWhole(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

function checkSize(size: number, path: string) {
  if (size > MAX_RECIPE_ITEMS) {
    fail(
      path,
      `makes more than ${MAX_RECIPE_ITEMS.toLocaleString("en-US")} items`,
    );
  }
}

/** How many single values or letters there are, counting an empty one as 1 */
function sizeOf(value: unknown): number {
  if (typeof value === "string") return Math.max(value.length, 1);
  if (!Array.isArray(value)) return 1;
  return Math.max(
    value.reduce<number>((sum, item) => sum + sizeOf(item), 0),
    1,
  );
}
