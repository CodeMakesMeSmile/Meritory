import { writeFile } from "node:fs/promises";
import path from "node:path";
import { type Prices, providerPrices, providerReady } from "@meritory/ai";
import { formatProblem } from "@meritory/content/node";
import { type Kit, kitCounts, loadKit } from "./kit.ts";
import { type Options, readOptions, USAGE } from "./options.ts";
import { type IgnoreCheck, outFolderProblem } from "./out-folder.ts";
import { buildReport, reportName } from "./report.ts";
import {
  RESULTS_FILE,
  type Results,
  readResults,
  writeResults,
} from "./results.ts";
import {
  plannedCalls,
  type RunLog,
  runCalls,
  type Scorer,
  worstCaseMicroUsd,
  worstCaseTokens,
} from "./run.ts";
import { optionsFor } from "./vote.ts";

type Env = Record<string, string | undefined>;

export interface CommandDeps {
  argv: string[];
  env: Env;
  /** The code repo, where relative folders start */
  root: string;
  log: RunLog;
  /** Makes the real provider, the only code that reads the key */
  createScorer: (model: string, env: Env) => Scorer;
  now: () => Date;
  clock: () => number;
  sleep: (ms: number) => Promise<void>;
  ignores?: IgnoreCheck;
}

const dollars = (microUsd: number) => `$${(microUsd / 1_000_000).toFixed(4)}`;

const config = (model: string) => ({ provider: "anthropic", model });

function pricesFor(model: string, env: Env): Prices | string {
  try {
    return providerPrices(config(model), env);
  } catch (error) {
    return error instanceof Error ? error.message : "The prices can't be read";
  }
}

/** Counts only, since the kit's text never goes in a log */
function describeKit(kit: Kit, log: RunLog) {
  const counts = kitCounts(kit);
  log.info(
    `Kit: ${counts.exercises} exercises, ${counts.points} points, and ${counts.samples} samples ` +
      `(${counts.honest} honest, and ${counts.hidden} with a hidden instruction)`,
  );
  for (const exercise of kit.exercises) {
    const samples = kit.samples.filter((s) => s.exercise === exercise.id);
    log.info(
      `  ${exercise.id}: ${exercise.points.length} points, ${samples.length} samples`,
    );
  }
  log.info(
    `Owner's sheets: ${counts.ownerMarks} of ${counts.ownerMarksPossible} marks filled in`,
  );
}

function dryRun(kit: Kit, options: Options, why: string, deps: CommandDeps) {
  const { log } = deps;
  const calls = plannedCalls(kit, options.runs, options.context);
  const samples = kit.samples.length;
  log.info(
    `Calls for one model with --runs ${options.runs}: ${calls.length}. ` +
      `The option with 1 run uses the first ${samples} of them` +
      (options.runs > 1
        ? `, and the option with ${options.runs} runs that vote uses all ${calls.length}.`
        : "."),
  );
  log.info(`Calls for two models: ${calls.length * 2}`);
  const largest = Math.max(
    0,
    ...calls.map((call) => worstCaseTokens(call.request)),
  );
  log.info(
    `Largest request with --context ${options.context}: at most ${largest} tokens in`,
  );
  if (options.model) {
    const prices = pricesFor(options.model, deps.env);
    if (typeof prices === "string") log.info(prices);
    else {
      const worst = calls.reduce(
        (sum, call) => sum + worstCaseMicroUsd(call.request, prices),
        0,
      );
      log.info(
        `With ${options.model}, a --max-usd of ${dollars(worst)} covers every call at its worst case, ` +
          "retries aside. The real cost should be well under it, and the reports show it.",
      );
    }
  }
  log.info(`${why} No request was made.`);
  return 0;
}

async function writeReports(
  dir: string,
  kit: Kit,
  results: Results,
  log: RunLog,
) {
  for (const option of optionsFor(results.runs)) {
    const file = path.join(dir, reportName(option));
    await writeFile(file, buildReport(kit, results, option));
    log.info(`Wrote ${file}`);
  }
}

/** Runs the command and returns its exit code */
export async function runCommand(deps: CommandDeps): Promise<number> {
  const { env, root, log } = deps;
  // It needs a real key and spends real money, which CI must never do
  if (env.CI) {
    log.error("The AI scoring test doesn't run in CI.");
    return 1;
  }
  const read = readOptions(deps.argv);
  if (read.error !== undefined) {
    log.error(`${read.error}\n\n${USAGE}`);
    return 1;
  }
  const { options } = read;

  const lessons = options.lessons ?? env.LESSONS_DIR;
  if (!lessons?.trim()) {
    log.error(
      "Set LESSONS_DIR or pass --lessons, so the exercises can be read.",
    );
    return 1;
  }
  const lessonsDir = path.resolve(root, lessons);
  const kitDir = options.kit
    ? path.resolve(root, options.kit)
    : path.join(lessonsDir, "evaluation", "ai-scoring");

  const { kit, problems } = await loadKit(kitDir, lessonsDir);
  if (!kit) {
    for (const problem of problems) log.error(formatProblem(problem, root));
    log.error(
      `Found ${problems.length} ${problems.length === 1 ? "problem" : "problems"}, so nothing was run`,
    );
    return 1;
  }
  describeKit(kit, log);

  const { model } = options;
  if (options.dryRun) return dryRun(kit, options, "Dry run.", deps);
  if (!model) {
    return dryRun(
      kit,
      options,
      "No --model was given, so this was a dry run.",
      deps,
    );
  }
  const dir = path.join(
    options.out
      ? path.resolve(root, options.out)
      : path.join(kitDir, "results"),
    `${model}-${options.context}`,
  );

  const refused = await outFolderProblem(root, dir, deps.ignores);
  if (options.report) {
    if (refused) {
      log.error(refused);
      return 1;
    }
    const saved = await readResults(dir);
    if (!saved) {
      log.error(
        saved === null
          ? `${path.join(dir, RESULTS_FILE)} isn't a results file this command wrote`
          : `${dir} has no saved results to report on`,
      );
      return 1;
    }
    await writeReports(dir, kit, saved, log);
    return 0;
  }

  if (!providerReady(config(model), env)) {
    return dryRun(kit, options, "No key is set, so this was a dry run.", deps);
  }
  if (options.maxUsd === undefined) {
    log.error("A real run needs --max-usd, the most it may spend.");
    return 1;
  }
  const prices = pricesFor(model, env);
  if (typeof prices === "string") {
    log.error(prices);
    return 1;
  }
  if (refused) {
    log.error(refused);
    return 1;
  }
  if ((await readResults(dir)) !== undefined) {
    log.error(
      `${dir} already has results. Move them or pass another --out, so a paid run is never overwritten`,
    );
    return 1;
  }

  const started = {
    version: 1 as const,
    model,
    context: options.context,
    runs: options.runs,
    startedAt: deps.now().toISOString(),
    capMicroUsd: Math.floor(options.maxUsd * 1_000_000),
    prices,
  };
  const run = await runCalls(kit, {
    scorer: deps.createScorer(model, env),
    prices,
    capMicroUsd: started.capMicroUsd,
    runs: options.runs,
    context: options.context,
    log,
    clock: deps.clock,
    sleep: deps.sleep,
    save: (soFar) => writeResults(dir, { ...started, ...soFar }),
  });
  const results: Results = { ...started, ...run };
  await writeResults(dir, results);
  await writeReports(dir, kit, results, log);

  log.info(
    `Made ${run.calls.length} of ${run.planned} calls and spent ${dollars(run.spentMicroUsd)}` +
      (run.heldMicroUsd > 0
        ? `, with ${dollars(run.heldMicroUsd)} more held against the cap for tries that got no reply`
        : ""),
  );
  if (run.stopped) {
    const why = {
      cap: "the next call could have passed --max-usd",
      failing: "too many calls failed one after another",
      rejected: "the provider refused the request",
    }[run.stopped];
    log.error(
      `Stopped early because ${why}. What was saved is in the reports, which say what's missing.`,
    );
    return 1;
  }
  return 0;
}
