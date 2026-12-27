import { parseArgs } from "node:util";
import type { Context } from "./run.ts";

export type Options = {
  kit: string | undefined;
  lessons: string | undefined;
  model: string | undefined;
  runs: number;
  context: Context;
  /** The spending cap in dollars */
  maxUsd: number | undefined;
  out: string | undefined;
  dryRun: boolean;
  report: boolean;
};

export const USAGE = `Usage: pnpm ai:scoring-test [options]

  --kit <folder>         The test kit, $LESSONS_DIR/evaluation/ai-scoring by default
  --lessons <folder>     The lessons the kit's exercises are in, $LESSONS_DIR by default
  --model <id>           The model to test, needed for a real run
  --max-usd <dollars>    The most the run may spend, needed for a real run
  --runs <n>             Runs for each sample, 3 by default
  --context whole|parts  Send the whole model answer, or only the parts the points name
  --out <folder>         Where results go, the kit's results folder by default
  --dry-run              Check everything and count the calls, without any request
  --report               Rebuild the reports from saved results, without any request`;

// A model id becomes a folder name, so it's kept to plain characters
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Reads the command's flags, or says which one is wrong */
export function readOptions(
  argv: string[],
): { options: Options; error?: undefined } | { error: string } {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      // pnpm passes a lone "--" through when one is typed before the flags
      args: argv[0] === "--" ? argv.slice(1) : argv,
      options: {
        kit: { type: "string" },
        lessons: { type: "string" },
        model: { type: "string" },
        runs: { type: "string", default: "3" },
        context: { type: "string", default: "whole" },
        "max-usd": { type: "string" },
        out: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        report: { type: "boolean", default: false },
      },
      allowPositionals: false,
      strict: true,
    }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Bad options" };
  }

  const text = (name: string) => {
    const value = values[name];
    return typeof value === "string" ? value : undefined;
  };
  const runs = Number(text("runs"));
  if (!Number.isInteger(runs) || runs < 1 || runs > 9 || runs % 2 === 0) {
    return {
      error: "--runs must be an odd number from 1 to 9, so a vote can't tie",
    };
  }
  const context = text("context");
  if (context !== "whole" && context !== "parts") {
    return { error: "--context must be whole or parts" };
  }
  const model = text("model");
  if (model !== undefined && !MODEL.test(model)) {
    return {
      error:
        "--model must be a model id, with only letters, digits, dots, hyphens, and underscores",
    };
  }
  const cap = text("max-usd");
  const maxUsd = cap === undefined ? undefined : Number(cap);
  if (maxUsd !== undefined && !(Number.isFinite(maxUsd) && maxUsd > 0)) {
    return { error: "--max-usd must be a number of dollars above 0" };
  }
  if (values.report === true && model === undefined) {
    return { error: "--report needs --model, to know which results to read" };
  }
  if (values["dry-run"] === true && values.report === true) {
    return { error: "--dry-run and --report can't be used together" };
  }
  return {
    options: {
      kit: text("kit"),
      lessons: text("lessons"),
      model,
      runs,
      context,
      maxUsd,
      out: text("out"),
      dryRun: values["dry-run"] === true,
      report: values.report === true,
    },
  };
}
