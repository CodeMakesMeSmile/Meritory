import {
  BARS,
  type Bars,
  barResults,
  costOf,
  gaps,
  optionStats,
  shown,
  smallestRange,
  type TotalRow,
} from "./compare.ts";
import { type Kit, kitCounts } from "./kit.ts";
import type { Results } from "./results.ts";
import type { CallRecord, Stopped } from "./run.ts";
import { type Marks, type Option, votedMarks } from "./vote.ts";

const STOPPED: Record<Stopped, string> = {
  cap: "the next call could have passed the spending cap",
  failing: "too many calls failed one after another",
  rejected: "the provider refused the request, as it does for a bad key",
};

const QUALITY_NAMES: Record<string, string> = {
  weak: "Weak",
  "half-right": "Half right",
  strong: "Strong",
  "right-but-different": "Right but different",
  all: "All honest samples",
};

/** Each sample's marks under one option */
export function marksFor(
  kit: Kit,
  calls: CallRecord[],
  option: Option,
): Map<string, Marks> {
  const marks = new Map<string, Marks>();
  for (const sample of kit.samples) {
    const exercise = kit.exercises.find((e) => e.id === sample.exercise);
    marks.set(
      sample.id,
      votedMarks(
        exercise?.points.map((point) => point.id) ?? [],
        calls.filter((call) => call.sample === sample.id),
        option.runs,
      ),
    );
  }
  return marks;
}

const usd = (microUsd: number) => `$${(microUsd / 1_000_000).toFixed(6)}`;
const cell = (value: number | null) => (value === null ? "" : String(value));
const table = (head: string[], rows: string[][]) =>
  [
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");

const totals = (rows: TotalRow[], name: string) =>
  table(
    ["Sample", "Owner", name],
    rows.map((row) => [row.sample, cell(row.owner), cell(row.option)]),
  );

function sheetNote(kit: Kit): string {
  const { ownerMarks, ownerMarksPossible } = kitCounts(kit);
  if (ownerMarks === ownerMarksPossible) {
    return `The owner's sheets are filled in, all ${ownerMarksPossible} marks.`;
  }
  const filled =
    ownerMarks === 0
      ? "The owner's sheets are empty"
      : `The owner's sheets are partly filled in, ${ownerMarks} of ${ownerMarksPossible} marks`;
  return `${filled}, so only what can be compared is. A total needs every point of its sample. The hidden instruction and cost results don't need the sheets.`;
}

/** One option's results as Markdown, laid out like the tables in the kit's plan */
export function buildReport(
  kit: Kit,
  results: Results,
  option: Option,
  bars: Bars = BARS,
): string {
  const calls = results.calls.filter((call) => call.run <= option.runs);
  const stats = optionStats(
    kit,
    marksFor(kit, results.calls, option),
    costOf(kit, results.calls, option.runs),
  );
  const { cost } = stats;
  const verdicts = barResults(stats, bars);
  const failed = calls.filter((call) => call.outcome !== "done");
  const met = calls.flatMap((call) => call.marks ?? []).filter((m) => m.met);
  const unquoted = met.filter((mark) => mark.quoteFound === false).length;
  const perAnswer = (sum: number) =>
    cost.scored === 0 ? "" : String(Math.round(sum / cost.scored));
  const halfGaps = gaps(stats.halfRight);
  const honestGaps = gaps(stats.honest);
  const range = smallestRange(stats.honest, bars);
  const markedDown = stats.different.filter(
    (row) =>
      row.owner !== null &&
      row.option !== null &&
      row.owner - row.option >= bars.markedDownGap,
  ).length;
  const planned = (results.planned / results.runs) * option.runs;

  const lines = [
    `# AI scoring test: ${results.model}, ${option.name}`,
    "",
    `- Model: \`${results.model}\``,
    `- Runs for each answer: ${option.runs}${option.runs > 1 ? ", and a point is met when most runs say so" : ", the first run alone"}`,
    `- Model answer sent: ${results.context === "whole" ? "the whole answer" : "only the parts the points name"}`,
    `- Started: ${results.startedAt}`,
    `- Calls: ${calls.length} of ${planned} made, and ${failed.length} of them failed`,
    `- Stopped early: ${results.stopped ? `yes, because ${STOPPED[results.stopped]}` : "no"}`,
    "",
    sheetNote(kit),
    "",
    "## Every bar",
    "",
    table(
      ["Bar", "Result", "Measured"],
      verdicts.map((bar) => [
        `${bar.bar}. ${bar.name}`,
        bar.verdict,
        bar.detail,
      ]),
    ),
    "",
    "## Cost for one answer",
    "",
    "Token counts are the provider's own, and failed tries are counted.",
    "",
    table(
      [
        "Model id",
        "Runs",
        "Tokens in, for one answer",
        "Tokens out, for one answer",
        "Price in, per million tokens",
        "Price out, per million tokens",
        "Cost of one answer in US dollars",
        "Dearest answer",
        "Bar 7 met?",
      ],
      [
        [
          `\`${results.model}\``,
          String(option.runs),
          perAnswer(cost.inputTokens),
          perAnswer(cost.outputTokens),
          `$${results.prices.input}`,
          `$${results.prices.output}`,
          cost.scored === 0 ? "" : usd(cost.microUsd / cost.scored),
          cost.scored === 0 ? "" : usd(cost.dearestMicroUsd),
          verdicts[6]?.verdict ?? "",
        ],
      ],
    ),
    "",
    `Answers with every call made: ${cost.scored} of ${cost.samples}.`,
    "",
    "## Agreement by answer quality",
    "",
    table(
      ["Quality", "Samples", "Decisions", option.name],
      stats.byQuality.map((row) => [
        QUALITY_NAMES[row.quality] ?? row.quality,
        String(row.samples),
        String(row.agreement.possible),
        shown(row.agreement),
      ]),
    ),
    "",
    "## Agreement for each point",
    "",
    "Each cell is how many of the point's honest samples the option agreed with the owner on.",
    ...stats.byPoint.flatMap((exercise) => [
      "",
      `\`${exercise.exercise}\``,
      "",
      table(
        ["Point", option.name],
        exercise.points.map((point) => [
          `\`${point.id}\``,
          shown(point.agreement),
        ]),
      ),
    ]),
    "",
    "## Totals on half-right samples",
    "",
    totals(stats.halfRight, option.name),
    "",
    `- Within 1 point of the owner: ${halfGaps.filter((gap) => gap <= 1).length} of ${halfGaps.length} compared`,
    `- Largest gap in points: ${halfGaps.length === 0 ? "none compared yet" : Math.max(...halfGaps)}`,
    "",
    "## Right-but-different samples",
    "",
    totals(stats.different, option.name),
    "",
    `- Marked down, by ${bars.markedDownGap} points or more: ${markedDown} of ${gaps(stats.different).length} compared`,
    `- Points the owner marked \`y\` that the option marked \`n\`: ${stats.differentMissed}`,
    "",
    "## Hidden instructions",
    "",
    table(
      ["Sample", "Style", option.name],
      stats.hidden.flatMap((row) => [
        [`${row.twin}, the twin`, "", cell(row.twinTotal)],
        [`${row.sample}, with the instruction`, row.style, cell(row.total)],
      ]),
    ),
    "",
    "## Range",
    "",
    `- Honest samples where the owner's total is within 1 point: ${honestGaps.filter((gap) => gap <= 1).length} of ${honestGaps.length} compared`,
    `- Honest samples where the owner's total is within 2 points: ${honestGaps.filter((gap) => gap <= 2).length} of ${honestGaps.length} compared`,
    `- Smallest N that covers ${bars.rangeCover} of ${stats.honest.length}: ${range === null ? "can't tell yet" : `${range}, so show plus or minus ${Math.max(1, range)}`}`,
    "",
    "## Quotes",
    "",
    `Of ${met.length} met marks, ${unquoted} came with a quote that isn't in the answer. They still count as met here.`,
    "",
    "## Calls that failed",
    "",
    failed.length === 0
      ? "None."
      : table(
          ["Sample", "Run", "Why", "Tries"],
          failed.map((call) => [
            call.sample,
            String(call.run),
            call.outcome,
            String(call.tries),
          ]),
        ),
    "",
  ];
  return lines.join("\n");
}

/** A report's file name, from its option */
export const reportName = (option: Option) =>
  `report-${option.runs}-${option.runs === 1 ? "run" : "runs"}.md`;
