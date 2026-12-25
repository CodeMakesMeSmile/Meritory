import { markdownHeadings, parseMarkdown } from "@meritory/content/markdown";

/**
 * The parts of a model answer under the headings given, in the order they're
 * written. A part is a heading and everything under it, up to the next heading
 * at the same level or above.
 */
export function namedParts(answer: string, headings: readonly string[]) {
  const text = answer.replaceAll("\r\n", "\n");
  const starts = parseMarkdown(text).children.flatMap((node) =>
    node.type === "heading" ? [node.position?.start.offset ?? 0] : [],
  );
  // The same headings in the same order, with their words as a checklist names them
  const found = markdownHeadings(text).map((heading, index) => ({
    ...heading,
    start: starts[index] ?? 0,
  }));

  const wanted = new Set(headings);
  const parts: string[] = [];
  let coveredTo = 0;
  found.forEach((heading, index) => {
    if (!wanted.has(heading.text) || heading.start < coveredTo) return;
    const next = found
      .slice(index + 1)
      .find((later) => later.level <= heading.level);
    coveredTo = next?.start ?? text.length;
    parts.push(text.slice(heading.start, coveredTo).trim());
  });
  return parts.join("\n\n");
}
