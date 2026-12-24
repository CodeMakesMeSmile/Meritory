import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import { SOURCE_URL_PATTERN } from "./source-url.ts";

/** A parsed Markdown document */
export type MarkdownRoot = ReturnType<typeof fromMarkdown>;

// Links may leave only for https pages or jump within the text
const SAFE_URL = /^(https:\/\/[^/\\]|#)/;
const NO_USER_NAME = new RegExp(SOURCE_URL_PATTERN);

/** Whether a link or image may point here */
export function isSafeUrl(url: string): boolean {
  if (!SAFE_URL.test(url)) return false;
  return url.startsWith("#") || NO_USER_NAME.test(url);
}

/**
 * Parses CommonMark plus GFM tables, the only extension content may use.
 * The content check and every renderer read text through this, so what's
 * checked is what's shown.
 */
export function parseMarkdown(text: string): MarkdownRoot {
  return fromMarkdown(text.replaceAll("\r\n", "\n"), {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  });
}

interface TextNode {
  type: string;
  value?: string;
  children?: TextNode[];
}

// Their children are blocks, so a space goes between them
const BLOCKS = new Set([
  "root",
  "list",
  "listItem",
  "blockquote",
  "table",
  "tableRow",
]);

function words(node: TextNode): string {
  if (node.type === "html") return "";
  if (node.type === "break") return " ";
  if (node.value !== undefined) return node.value;
  const join = BLOCKS.has(node.type) ? " " : "";
  return (node.children ?? []).map(words).join(join);
}

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** Markdown's words without its marks, for a title such as a card's question */
export function markdownText(text: string): string {
  return tidy(words(parseMarkdown(text)));
}

/** A heading's words without its marks, and its level from 1 */
export type MarkdownHeading = { text: string; level: number };

/** The headings that split a text into parts, in order */
export function markdownHeadings(text: string): MarkdownHeading[] {
  return parseMarkdown(text).children.flatMap((node) =>
    node.type === "heading"
      ? [{ text: tidy(words(node)), level: node.depth }]
      : [],
  );
}
