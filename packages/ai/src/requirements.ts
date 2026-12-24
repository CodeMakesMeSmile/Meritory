import type { ReadRequirement } from "./provider.ts";

/** The most requirements kept from one posting */
export const MAX_REQUIREMENTS = 40;
/** The longest quote kept, in characters */
export const MAX_QUOTE = 300;

// Curly quotes, dashes, and spacing differ between a posting and a copy of it
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Whether the quote is really in the posting, word for word */
export function quotedFrom(posting: string, quote: string): boolean {
  const wanted = plain(quote);
  return wanted.length >= 3 && plain(posting).includes(wanted);
}

/**
 * Keeps only quotes found in the posting, and only skills from the list given.
 * An unknown skill becomes "not covered" rather than a guess.
 */
export function checkedRequirements(
  posting: string,
  read: ReadRequirement[],
  skillKeys: ReadonlySet<string>,
): ReadRequirement[] {
  const seen = new Set<string>();
  const kept: ReadRequirement[] = [];
  for (const item of read) {
    const quote = item.quote.replace(/\s+/g, " ").trim();
    if (quote.length > MAX_QUOTE || !quotedFrom(posting, quote)) continue;
    const key = plain(quote);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      quote,
      required: item.required,
      skill: item.skill && skillKeys.has(item.skill) ? item.skill : null,
    });
    if (kept.length === MAX_REQUIREMENTS) break;
  }
  return kept;
}
