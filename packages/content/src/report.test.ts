import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HTML_ATTACKS } from "@meritory/security-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LoadedCertification } from "./certifications.ts";
import type { LoadedFact } from "./load.ts";
import { recheckReport } from "./recheck.ts";
import {
  CERTIFICATIONS,
  escapeData,
  escapeProperty,
  FACTS,
  formatAnnotations,
  formatSummary,
  formatText,
  runRecheck,
} from "./report.ts";
import { trackFolders } from "./tracks.ts";

const TODAY = "2026-11-12";
const ROOT = path.join(tmpdir(), "repo");
const FILE = path.join(ROOT, "content", "stack-decisions", "facts", "kv.yaml");

function fact(
  id: string,
  checkedOn: string,
  extra: Partial<LoadedFact> = {},
): LoadedFact {
  return {
    id,
    claim: "A claim.",
    sources: [{ url: `https://docs.example.test/${id}`, title: "Docs" }],
    checkedOn,
    category: "key-value",
    file: FILE,
    line: 3,
    ...extra,
  };
}

const LIST = path.join(ROOT, "content", "sample", "certifications.yaml");

function certification(
  id: string,
  checkedOn: string,
  extra: Partial<LoadedCertification> = {},
): LoadedCertification {
  return {
    id,
    name: "Ledger Basics Badge",
    provider: "Example Ledger School",
    link: { url: `https://www.example.com/${id}`, text: "See the badge page" },
    skills: ["whole-cents"],
    time: "A 30-minute quiz. Free.",
    sources: [
      { url: `https://www.example.com/${id}`, title: "The badge" },
      { url: "https://www.example.com/help/retakes", title: "Retake rules" },
    ],
    checkedOn,
    file: LIST,
    line: 1,
    ...extra,
  };
}

const overdue = fact("stale-fact", "2026-05-02");
const dueSoon = fact("soon-fact", "2026-06-01", { line: 12 });
const fresh = fact("fresh-fact", "2026-11-02");
const report = recheckReport([fresh, dueSoon, overdue], TODAY);
const empty = recheckReport([], TODAY);

describe("escapeData and escapeProperty", () => {
  it("escapes what would end a workflow command", () => {
    expect(escapeData("50%\r\n::error::x")).toBe("50%25%0D%0A::error::x");
  });

  it("also escapes the separators between properties", () => {
    expect(escapeProperty("a:b,c\n%")).toBe("a%3Ab%2Cc%0A%25");
  });
});

describe("formatText", () => {
  it("says so when nothing is due", () => {
    expect(formatText(empty, ROOT, FACTS)).toBe(
      "No facts are due for a recheck in the next 30 days.",
    );
  });

  it("lists overdue facts, then facts due soon, with source and date", () => {
    expect(formatText(report, ROOT, FACTS)).toBe(
      [
        "1 fact is past the recheck date and hidden from learners:",
        "  stale-fact (key-value), due 2026-11-02",
        "    checked on 2026-05-02 in content/stack-decisions/facts/kv.yaml:3",
        "    https://docs.example.test/stale-fact",
        "",
        "1 fact is due within 30 days:",
        "  soon-fact (key-value), due 2026-12-01",
        "    checked on 2026-06-01 in content/stack-decisions/facts/kv.yaml:12",
        "    https://docs.example.test/soon-fact",
      ].join("\n"),
    );
  });

  it("counts more than one fact", () => {
    const two = recheckReport([overdue, fact("b", "2026-01-01")], TODAY);
    expect(formatText(two, ROOT, FACTS)).toMatch(/^2 facts are past/);
  });
});

describe("certifications in the report", () => {
  const listed = recheckReport(
    [
      certification("fresh-badge", "2026-11-02"),
      certification("soon-badge", "2026-06-01", { line: 17 }),
      certification("stale-badge", "2026-05-02"),
    ],
    TODAY,
  );

  it("says so when none is due", () => {
    expect(formatText(recheckReport([], TODAY), ROOT, CERTIFICATIONS)).toBe(
      "No certifications are due for a recheck in the next 30 days.",
    );
  });

  it("lists a hidden entry with its provider and every page to read again", () => {
    expect(formatText(listed, ROOT, CERTIFICATIONS)).toBe(
      [
        "1 certification is past the recheck date and hidden from learners:",
        "  stale-badge (Example Ledger School), due 2026-11-02",
        "    checked on 2026-05-02 in content/sample/certifications.yaml:1",
        "    https://www.example.com/stale-badge",
        "    https://www.example.com/help/retakes",
        "",
        "1 certification is due within 30 days:",
        "  soon-badge (Example Ledger School), due 2026-12-01",
        "    checked on 2026-06-01 in content/sample/certifications.yaml:17",
        "    https://www.example.com/soon-badge",
        "    https://www.example.com/help/retakes",
      ].join("\n"),
    );
  });

  it("adds the link when it isn't among the sources", () => {
    const apart = certification("apart", "2026-01-01", {
      link: { url: "https://www.example.com/start", text: "See the page" },
    });
    expect(
      formatText(recheckReport([apart], TODAY), ROOT, CERTIFICATIONS),
    ).toContain(
      [
        "    https://www.example.com/start",
        "    https://www.example.com/apart",
      ].join("\n"),
    );
  });

  it("names them in annotations and in the summary", () => {
    expect(formatAnnotations(listed, ROOT, CERTIFICATIONS)[0]).toMatch(
      /^::warning file=content\/sample\/certifications\.yaml,line=1,title=Certification past its recheck date::stale-badge was due on 2026-11-02 and is hidden from learners\./,
    );
    const summary = formatSummary(listed, ROOT, TODAY, CERTIFICATIONS);
    expect(summary).toContain("## Certifications due for a recheck");
    expect(summary).toContain(
      "| Status | Due on | Certification | Provider | Checked on | Where | Sources |",
    );
    expect(summary).toContain(
      "| Overdue, hidden | 2026-11-02 | `stale-badge` | Example Ledger School | 2026-05-02 | content/sample/certifications.yaml:1 | [The badge](https://www.example.com/stale-badge)<br>[Retake rules](https://www.example.com/help/retakes) |",
    );
  });

  it.each(HTML_ATTACKS)("writes a provider of %s as text", (provider) => {
    const marked = certification("marked", "2026-01-01", { provider });
    const summary = formatSummary(
      recheckReport([marked], TODAY),
      ROOT,
      TODAY,
      CERTIFICATIONS,
    );
    expect(summary).not.toMatch(/<(script|img|svg|a)\b/i);
  });
});

describe("formatAnnotations", () => {
  it("warns about overdue facts and notes facts due soon", () => {
    expect(formatAnnotations(report, ROOT, FACTS)).toEqual([
      "::warning file=content/stack-decisions/facts/kv.yaml,line=3,title=Fact past its recheck date::stale-fact was due on 2026-11-02 and is hidden from learners. Checked on 2026-05-02. Sources: https://docs.example.test/stale-fact",
      "::notice file=content/stack-decisions/facts/kv.yaml,line=12,title=Fact due for a recheck::soon-fact is due on 2026-12-01. Checked on 2026-06-01. Sources: https://docs.example.test/soon-fact",
    ]);
  });

  it("leaves out the line when it isn't known", () => {
    const [line] = formatAnnotations(
      recheckReport([fact("no-line", "2026-01-01", { line: null })], TODAY),
      ROOT,
      FACTS,
    );
    expect(line).toMatch(/^::warning file=[^,]+,title=/);
  });

  it("keeps every annotation on one line", () => {
    const sneaky = fact("sneaky", "2026-01-01", {
      sources: [
        { url: "https://docs.example.test/a\n::error::forged", title: "A" },
      ],
      file: path.join(ROOT, "content", "a,b:c.yaml"),
    });
    const [line] = formatAnnotations(
      recheckReport([sneaky], TODAY),
      ROOT,
      FACTS,
    );
    expect(line?.split("\n")).toHaveLength(1);
    expect(line).toContain("file=content/a%2Cb%3Ac.yaml,");
    expect(line).toContain("a%0A::error::forged");
  });
});

describe("formatSummary", () => {
  it("says so when nothing is due", () => {
    expect(formatSummary(empty, ROOT, TODAY, FACTS)).toContain(
      "Nothing is due.",
    );
  });

  it("puts each fact on a table row with its sources linked", () => {
    const summary = formatSummary(report, ROOT, TODAY, FACTS);
    expect(summary).toContain(
      "| Overdue, hidden | 2026-11-02 | `stale-fact` | key-value | 2026-05-02 | content/stack-decisions/facts/kv.yaml:3 | [Docs](https://docs.example.test/stale-fact) |",
    );
    expect(summary).toContain("| Due soon | 2026-12-01 | `soon-fact` |");
  });

  it("keeps a title from breaking the table or the link", () => {
    const tricky = fact("tricky", "2026-01-01", {
      sources: [
        { url: "https://docs.example.test/a_(b)", title: "x | y ] z\nw" },
      ],
    });
    const summary = formatSummary(
      recheckReport([tricky], TODAY),
      ROOT,
      TODAY,
      FACTS,
    );
    expect(summary).toContain(
      "[x \\| y \\] z w](https://docs.example.test/a_%28b%29)",
    );
  });

  it.each(HTML_ATTACKS)("writes markup in %s as text", (title) => {
    const marked = fact("marked", "2026-01-01", {
      sources: [{ url: "https://docs.example.test/", title }],
    });
    const summary = formatSummary(
      recheckReport([marked], TODAY),
      ROOT,
      TODAY,
      FACTS,
    );
    expect(summary).not.toMatch(/<(script|img|svg|a)\b/i);
  });
});

describe("runRecheck", () => {
  let root: string;
  let out: string[];
  let err: string[];

  const track = () => path.join(root, "content", "stack-decisions");

  async function write(name: string, text: string) {
    const file = path.join(track(), name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }

  const run = async (
    extra: { github?: boolean; summaryFile?: string; strict?: boolean } = {},
  ) =>
    runRecheck({
      trackDirs: await trackFolders(path.join(root, "content")),
      root,
      today: TODAY,
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      ...extra,
    });

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "meritory-recheck-"));
    out = [];
    err = [];
    await write("track.yaml", "id: stack-decisions\n");
    await write("categories.yaml", "- id: key-value\n  name: Key-value\n");
    await write(
      "facts/key-value.yaml",
      `category: key-value
facts:
  - id: stale-fact
    claim: A claim.
    sources:
      - url: https://docs.example.test/stale
        title: Docs
    checkedOn: 2026-05-02
`,
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("prints the report and passes with an overdue fact", async () => {
    expect(await run()).toBe(0);
    expect(out.join("\n")).toContain("stale-fact (key-value), due 2026-11-02");
    expect(out.join("\n")).not.toContain("::");
    expect(err).toEqual([]);
  });

  it("adds annotations and a summary on GitHub Actions", async () => {
    const summaryFile = path.join(root, "summary.md");
    expect(await run({ github: true, summaryFile })).toBe(0);
    expect(out).toContainEqual(
      expect.stringMatching(
        /^::warning file=content\/stack-decisions\/facts\/key-value\.yaml,line=3,/,
      ),
    );
    expect(await readFile(summaryFile, "utf8")).toContain("`stale-fact`");
  });

  it("fails on content with problems, before any report", async () => {
    await write("facts/key-value.yaml", "category: key-value\nfacts: oops\n");
    expect(await run({ github: true })).toBe(1);
    expect(err).toEqual([
      "content/stack-decisions/facts/key-value.yaml:2 facts must be array",
    ]);
    expect(out).toEqual([
      "::error file=content/stack-decisions/facts/key-value.yaml,line=2::facts must be array",
    ]);
  });

  it("fails a strict run on an overdue fact", async () => {
    expect(await run({ strict: true })).toBe(1);
    expect(out.join("\n")).toContain("stale-fact (key-value), due 2026-11-02");
  });

  it("says how much it checked, and skips folders that aren't tracks", async () => {
    const dsa = path.join(root, "content", "dsa");
    await mkdir(dsa, { recursive: true });
    await writeFile(path.join(dsa, "track.yaml"), "id: dsa\n");
    await mkdir(path.join(root, "content", "resources"));
    expect(await run()).toBe(0);
    expect(out[0]).toBe("Checked 1 fact and 0 certifications in 2 tracks.");
  });

  it("checks facts in a folder with no track file", async () => {
    await rm(path.join(track(), "track.yaml"));
    expect(await run({ strict: true })).toBe(1);
    expect(out[0]).toBe("Checked 1 fact and 0 certifications in 1 track.");
  });

  it("passes a strict run for a track with no facts", async () => {
    await rm(path.join(track(), "facts"), { recursive: true });
    await rm(path.join(track(), "categories.yaml"));
    expect(await run({ strict: true })).toBe(0);
    expect(out).toEqual([
      "Checked 0 facts and 0 certifications in 1 track.",
      "No facts are due for a recheck in the next 30 days.",
      "No certifications are due for a recheck in the next 30 days.",
    ]);
  });

  const BADGE = `- id: stale-badge
  name: Ledger Basics Badge
  provider: Example Ledger School
  link:
    url: https://www.example.com/badges/ledger-basics
    text: See the badge page
  skills:
    - whole-cents
  time: A 30-minute quiz. Free.
  sources:
    - url: https://www.example.com/badges/ledger-basics
      title: Ledger Basics Badge
  checkedOn: 2026-05-02
`;

  it("lists a certification past its recheck date, and fails a strict run on it", async () => {
    await rm(path.join(track(), "facts"), { recursive: true });
    await rm(path.join(track(), "categories.yaml"));
    await write("certifications.yaml", BADGE);
    const summaryFile = path.join(root, "summary.md");
    expect(await run({ github: true, summaryFile })).toBe(0);
    expect(out[0]).toBe("Checked 0 facts and 1 certification in 1 track.");
    expect(out.join("\n")).toContain(
      "stale-badge (Example Ledger School), due 2026-11-02",
    );
    expect(out).toContainEqual(
      expect.stringMatching(
        /^::warning file=content\/stack-decisions\/certifications\.yaml,line=1,title=Certification past/,
      ),
    );
    expect(await readFile(summaryFile, "utf8")).toContain("`stale-badge`");
    expect(await run({ strict: true })).toBe(1);
  });

  it("fails on a certifications file with problems, before any report", async () => {
    await write(
      "certifications.yaml",
      BADGE.replace(
        "https://www.example.com/badges/ledger-basics\n    text",
        "http://www.example.com/badges\n    text",
      ),
    );
    expect(await run()).toBe(1);
    expect(err).toContain(
      "content/stack-decisions/certifications.yaml:5 0/link/url must be an https link with no user name, query string, or fragment",
    );
    expect(out).toEqual([]);
  });

  it("fails when there are no tracks to check", async () => {
    await rm(track(), { recursive: true });
    expect(await run()).toBe(1);
    expect(err).toEqual(["There are no tracks, so nothing was checked"]);
    expect(out).toEqual([]);
  });

  it("reads the tracks in this repo", async () => {
    const repo = fileURLToPath(new URL("../../../", import.meta.url));
    const lines: string[] = [];
    const code = await runRecheck({
      trackDirs: await trackFolders(path.join(repo, "content")),
      root: repo,
      out: (text) => lines.push(text),
      err: (text) => lines.push(text),
    });
    expect(code).toBe(0);
    expect(lines[0]).toMatch(
      /^Checked \d+ facts? and \d+ certifications? in \d+ tracks?\.$/,
    );
  });
});
