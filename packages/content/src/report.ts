import { access, appendFile } from "node:fs/promises";
import path from "node:path";
import {
  type LoadedCertification,
  loadTrackCertifications,
} from "./certifications.ts";
import type { Source } from "./fact.ts";
import { formatProblem, type LoadedFact, loadTrackFacts } from "./load.ts";
import {
  DUE_SOON_DAYS,
  type Due,
  type RecheckReport,
  recheckReport,
  todayUtc,
} from "./recheck.ts";
import type { Problem } from "./yaml-file.ts";

/** Anything with a checked date and a place in a file */
type Dated = {
  id: string;
  checkedOn: string;
  file: string;
  line: number | null;
};

/** How the report names one kind of dated item */
export type Kind<T extends Dated> = {
  one: string;
  many: string;
  /** The heading of the column that holds its group */
  groupHeading: string;
  /** Its category, or who runs it */
  group: (item: T) => string;
  /** Every page to read again */
  sources: (item: T) => Source[];
};

export const FACTS: Kind<LoadedFact> = {
  one: "fact",
  many: "facts",
  groupHeading: "Category",
  group: (fact) => fact.category,
  sources: (fact) => fact.sources,
};

export const CERTIFICATIONS: Kind<LoadedCertification> = {
  one: "certification",
  many: "certifications",
  groupHeading: "Provider",
  group: (certification) => certification.provider,
  sources: ({ link, name, sources }) =>
    sources.some((source) => source.url === link.url)
      ? sources
      : [{ url: link.url, title: name }, ...sources],
};

type Report<T extends Dated> = RecheckReport<T>;
type Item<T extends Dated> = Due<T>;

const capital = (text: string) =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// GitHub's own escaping for workflow commands, so text can't end a command or start a new one
export function escapeData(text: string): string {
  return text
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A");
}

export function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

function relativeFile(file: string, root: string): string {
  return path.relative(root, file).replaceAll(path.sep, "/");
}

function where<T extends Dated>(item: Item<T>, root: string): string {
  const file = relativeFile(item.fact.file, root);
  return item.fact.line === null ? file : `${file}:${item.fact.line}`;
}

/** The report as plain text for a terminal */
export function formatText<T extends Dated>(
  report: Report<T>,
  root: string,
  kind: Kind<T>,
): string {
  if (report.overdue.length === 0 && report.dueSoon.length === 0) {
    return `No ${kind.many} are due for a recheck in the next ${DUE_SOON_DAYS} days.`;
  }
  const count = (items: Item<T>[]) =>
    items.length === 1
      ? `1 ${kind.one} is`
      : `${items.length} ${kind.many} are`;
  const lines: string[] = [];
  const section = (heading: string, items: Item<T>[]) => {
    if (items.length === 0) return;
    if (lines.length > 0) lines.push("");
    lines.push(heading);
    for (const item of items) {
      lines.push(
        `  ${item.fact.id} (${kind.group(item.fact)}), due ${item.dueOn}`,
        `    checked on ${item.fact.checkedOn} in ${where(item, root)}`,
        ...kind.sources(item.fact).map((source) => `    ${source.url}`),
      );
    }
  };
  section(
    `${count(report.overdue)} past the recheck date and hidden from learners:`,
    report.overdue,
  );
  section(
    `${count(report.dueSoon)} due within ${DUE_SOON_DAYS} days:`,
    report.dueSoon,
  );
  return lines.join("\n");
}

function annotation<T extends Dated>(
  level: "warning" | "notice",
  title: string,
  message: string,
  item: Item<T>,
  root: string,
): string {
  const properties = [
    `file=${escapeProperty(relativeFile(item.fact.file, root))}`,
    item.fact.line === null ? null : `line=${item.fact.line}`,
    `title=${escapeProperty(title)}`,
  ].filter((property) => property !== null);
  return `::${level} ${properties.join(",")}::${escapeData(message)}`;
}

/** Warnings for overdue items and notices for items due soon */
export function formatAnnotations<T extends Dated>(
  report: Report<T>,
  root: string,
  kind: Kind<T>,
): string[] {
  const sources = (item: Item<T>) =>
    kind
      .sources(item.fact)
      .map((source) => source.url)
      .join(", ");
  return [
    ...report.overdue.map((item) =>
      annotation(
        "warning",
        `${capital(kind.one)} past its recheck date`,
        `${item.fact.id} was due on ${item.dueOn} and is hidden from learners. Checked on ${item.fact.checkedOn}. Sources: ${sources(item)}`,
        item,
        root,
      ),
    ),
    ...report.dueSoon.map((item) =>
      annotation(
        "notice",
        `${capital(kind.one)} due for a recheck`,
        `${item.fact.id} is due on ${item.dueOn}. Checked on ${item.fact.checkedOn}. Sources: ${sources(item)}`,
        item,
        root,
      ),
    ),
  ];
}

// Keeps text from breaking out of a table cell or turning into markup
function cell(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(/[\r\n]+/g, " ");
}

function link(title: string, url: string): string {
  const text = cell(title).replaceAll("[", "\\[").replaceAll("]", "\\]");
  const href = url
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll(" ", "%20");
  return `[${text}](${href})`;
}

/** The report as Markdown for a CI job summary */
export function formatSummary<T extends Dated>(
  report: Report<T>,
  root: string,
  today: string,
  kind: Kind<T>,
): string {
  const lines = [
    `## ${capital(kind.many)} due for a recheck`,
    "",
    `Report for ${today} (UTC), looking ${DUE_SOON_DAYS} days ahead.`,
    "",
  ];
  const rows = [
    ...report.overdue.map((item) => ["Overdue, hidden", item] as const),
    ...report.dueSoon.map((item) => ["Due soon", item] as const),
  ];
  if (rows.length === 0) {
    lines.push("Nothing is due.");
    return `${lines.join("\n")}\n`;
  }
  lines.push(
    `| Status | Due on | ${capital(kind.one)} | ${kind.groupHeading} | Checked on | Where | Sources |`,
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const [status, item] of rows) {
    const links = kind
      .sources(item.fact)
      .map((source) => link(source.title, source.url))
      .join("<br>");
    lines.push(
      `| ${status} | ${item.dueOn} | \`${cell(item.fact.id)}\` | ${cell(kind.group(item.fact))} | ${item.fact.checkedOn} | ${cell(where(item, root))} | ${links} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export type RecheckOptions = {
  /** Every track folder */
  trackDirs: string[];
  /** Fails the run when a fact is overdue */
  strict?: boolean;
  /** Paths in the output are relative to this */
  root: string;
  today?: string;
  /** Adds annotations, as GitHub Actions reads them */
  github?: boolean;
  /** Where GitHub Actions collects the job summary */
  summaryFile?: string;
  out?: (text: string) => void;
  err?: (text: string) => void;
};

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** The folders that hold a track file, or facts alone */
async function withTrackFiles(folders: string[]): Promise<string[]> {
  const tracks: string[] = [];
  for (const dir of folders) {
    const found =
      (await exists(path.join(dir, "track.yaml"))) ||
      (await exists(path.join(dir, "categories.yaml")));
    if (found) tracks.push(dir);
  }
  return tracks;
}

const tracks = (count: number) => (count === 1 ? "1 track" : `${count} tracks`);

/**
 * Prints the recheck report for every track's facts and certifications, and
 * returns the exit code. Overdue ones only fail a strict run, since learners
 * already can't see them. Content with problems always fails, so the report
 * never runs on half-loaded files, and so does finding no tracks, so a wrong
 * folder can't pass by checking nothing.
 */
export async function runRecheck({
  trackDirs,
  strict = false,
  root,
  today = todayUtc(),
  github = false,
  summaryFile,
  out = console.log,
  err = console.error,
}: RecheckOptions): Promise<number> {
  const checked = await withTrackFiles(trackDirs);
  if (checked.length === 0) {
    err("There are no tracks, so nothing was checked");
    return 1;
  }
  const facts: LoadedFact[] = [];
  const certifications: LoadedCertification[] = [];
  const problems: Problem[] = [];
  for (const trackDir of checked) {
    const loaded = await loadTrackFacts(trackDir, today);
    facts.push(...loaded.facts);
    problems.push(...loaded.problems);
    // The build checks their skills, which needs every chapter read
    const listed = await loadTrackCertifications(trackDir, { today });
    certifications.push(...listed.certifications);
    problems.push(...listed.problems);
  }
  if (problems.length > 0) {
    for (const problem of problems) {
      err(formatProblem(problem, root));
      if (github) {
        const properties = [
          `file=${escapeProperty(relativeFile(problem.file, root))}`,
          problem.line === null ? null : `line=${problem.line}`,
        ].filter((property) => property !== null);
        out(`::error ${properties.join(",")}::${escapeData(problem.message)}`);
      }
    }
    return 1;
  }

  const report = recheckReport(facts, today);
  const listed = recheckReport(certifications, today);
  const read = (count: number, kind: { one: string; many: string }) =>
    count === 1 ? `1 ${kind.one}` : `${count} ${kind.many}`;
  out(
    `Checked ${read(facts.length, FACTS)} and ${read(certifications.length, CERTIFICATIONS)} in ${tracks(checked.length)}.`,
  );
  out(formatText(report, root, FACTS));
  out(formatText(listed, root, CERTIFICATIONS));
  if (github) {
    for (const line of formatAnnotations(report, root, FACTS)) out(line);
    for (const line of formatAnnotations(listed, root, CERTIFICATIONS)) {
      out(line);
    }
    if (summaryFile) {
      await appendFile(
        summaryFile,
        `${formatSummary(report, root, today, FACTS)}\n${formatSummary(listed, root, today, CERTIFICATIONS)}`,
      );
    }
  }
  const overdue = report.overdue.length + listed.overdue.length;
  return strict && overdue > 0 ? 1 : 0;
}
