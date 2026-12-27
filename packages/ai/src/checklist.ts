import type { PointMark } from "./provider.ts";

/** The longest quote a mark can carry, in characters */
export const MAX_MARK_QUOTE = 300;

const FIELDS = ["id", "met", "quote"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const onlyFields = (value: Record<string, unknown>, fields: string[]) => {
  const keys = Object.keys(value);
  return (
    keys.length === fields.length && fields.every((key) => keys.includes(key))
  );
};

/**
 * Reads the model's marks, in the order the points were asked about. Every
 * point needs exactly one mark and nothing else may be there. A reply that
 * breaks this is refused whole, since a patched reply would be a guess.
 */
export function readMarks(
  parsed: unknown,
  ids: readonly string[],
): PointMark[] | null {
  if (!isRecord(parsed) || !onlyFields(parsed, ["marks"])) return null;
  const list = parsed.marks;
  if (!Array.isArray(list) || list.length !== ids.length) return null;

  const marks = new Map<string, PointMark>();
  for (const item of list) {
    if (!isRecord(item) || !onlyFields(item, FIELDS)) return null;
    const { id, met, quote } = item;
    if (
      typeof id !== "string" ||
      typeof met !== "boolean" ||
      typeof quote !== "string"
    ) {
      return null;
    }
    if (!ids.includes(id) || marks.has(id)) return null;
    if (quote.length > MAX_MARK_QUOTE) return null;
    marks.set(id, { id, met, quote });
  }

  const ordered: PointMark[] = [];
  for (const id of ids) {
    const mark = marks.get(id);
    if (!mark) return null;
    ordered.push(mark);
  }
  return ordered;
}
