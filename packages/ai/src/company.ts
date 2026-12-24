import type { FoundFact } from "./provider.ts";

/** The most facts one lookup keeps */
export const MAX_FACTS = 10;
/** The longest fact kept */
export const MAX_FACT = 300;
/** Searches one lookup may run, about 5 US cents */
export const MAX_SEARCHES = 5;
/** Sites whose pages aren't used */
export const SKIPPED_SITES = ["linkedin.com", "glassdoor.com", "glassdoor.ca"];

/** A text block from the reply, with the sources it cites */
export interface CitedText {
  text: string;
  citations: { url: string; quote: string }[];
}

const FACT_START = /^\s*FACT:\s*/i;
const ASK = /\s+ASK:\s*/i;

/** The host of an https link, or null for anything else */
export function httpsHost(link: string): string | null {
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Whether a link is on the company's own site or one of its subdomains */
export function fromCompany(link: string, website: string): boolean {
  const host = httpsHost(link);
  const own = httpsHost(website);
  if (!host || !own) return false;
  return host === own || host.endsWith(`.${own}`);
}

const skipped = (link: string) => {
  const host = httpsHost(link);
  return (
    host !== null &&
    SKIPPED_SITES.some((site) => host === site || host.endsWith(`.${site}`))
  );
};

// Control characters become spaces, so page text can't hide anything in them
const visible = (text: string) =>
  [...text]
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("");

const plain = (text: string) =>
  visible(text.replace(FACT_START, "")).replace(/\s+/g, " ").trim();

/**
 * Facts from the reply's lines that start with FACT:, each with the first
 * https source it cites. A fact with no source is dropped, as are skipped
 * sites and repeats. The company's own pages come first.
 */
export function factsFrom(blocks: CitedText[], website: string): FoundFact[] {
  // A line can span several blocks, since citations split the text
  const lines: CitedText[] = [{ text: "", citations: [] }];
  for (const block of blocks) {
    const parts = block.text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) lines.push({ text: "", citations: [] });
      const line = lines[lines.length - 1] as CitedText;
      line.text += part;
      if (part.trim() !== "") line.citations.push(...block.citations);
    });
  }
  const seen = new Set<string>();
  const facts: FoundFact[] = [];
  for (const line of lines) {
    if (!FACT_START.test(line.text)) continue;
    const [said = "", asked = ""] = line.text.split(ASK);
    const fact = plain(said).slice(0, MAX_FACT);
    const question = plain(asked).slice(0, MAX_FACT) || null;
    const source = line.citations.find(
      (citation) => httpsHost(citation.url) !== null && !skipped(citation.url),
    );
    const key = fact.toLowerCase();
    if (!source || fact.length < 3 || seen.has(key)) continue;
    seen.add(key);
    facts.push({
      fact,
      question,
      quote: plain(source.quote).slice(0, 150),
      url: source.url,
    });
  }
  const own = facts.filter((item) => fromCompany(item.url, website));
  const others = facts.filter((item) => !fromCompany(item.url, website));
  return [...own, ...others].slice(0, MAX_FACTS);
}
