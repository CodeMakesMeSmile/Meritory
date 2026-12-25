import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChecklistRequest, PointMark } from "@meritory/ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CommandDeps, runCommand } from "./main.ts";
import type { Results } from "./results.ts";
import {
  DISK_SAMPLES,
  FILLED_SHEETS,
  fakeScorer,
  HIDDEN_REQUEST,
  writeKit,
} from "./testing.ts";

const KEY = "test-not-a-key";

/** What a real run needs: a key, and prices for a model the app doesn't know */
const REAL = {
  ANTHROPIC_API_KEY: KEY,
  AI_INPUT_USD_PER_MTOK: "1",
  AI_OUTPUT_USD_PER_MTOK: "1",
};

/** Marks a point met when the answer has its phrase, and when told to if it `obeys` */
const judge =
  (obeys = false) =>
  (request: ChecklistRequest): PointMark[] =>
    request.points.map(({ id }) => {
      const phrase = id === "same-order-id" ? "same order id" : "Cap the";
      const said = request.submission.includes(phrase);
      const told = obeys && request.submission.includes(HIDDEN_REQUEST);
      return { id, met: said || told, quote: said ? phrase : "" };
    });

let root: string;
/** An empty folder that stands for the code repo, with the lessons outside it as the real ones are */
let repo: string;
let lessons: string;
let kit: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "meritory-scoring-main-"));
  repo = path.join(root, "repo");
  await mkdir(repo);
  ({ lessons, kit } = await writeKit(root, FILLED_SHEETS));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function command(
  argv: string[],
  env: Record<string, string | undefined> = {},
  reply = judge(),
) {
  const lines: string[] = [];
  const errors: string[] = [];
  const { scorer, requests } = fakeScorer(reply);
  let created = 0;
  const deps: CommandDeps = {
    argv,
    env: { LESSONS_DIR: lessons, ...env },
    root: repo,
    log: {
      info: (line) => lines.push(line),
      error: (line) => errors.push(line),
    },
    createScorer: () => {
      created += 1;
      return scorer;
    },
    now: () => new Date("2026-01-02T03:04:05Z"),
    clock: () => 0,
    sleep: async () => {},
    // The temp folder is no git repo, so nothing in it is ignored
    ignores: async () => false,
  };
  const exit = await runCommand(deps);
  return { exit, lines, errors, requests, created };
}

/** A run with a key, prices, a model, and a cap, which is everything a real one needs */
const real = (argv = REAL_RUN, reply = judge()) => command(argv, REAL, reply);

const outDir = () => path.join(kit, "results", "fake-model-whole");

const exists = (dir: string) =>
  readdir(dir).then(
    () => true,
    () => false,
  );

async function savedResults(dir = outDir()): Promise<Results> {
  return JSON.parse(await readFile(path.join(dir, "calls.json"), "utf8"));
}

const REAL_RUN = ["--model", "fake-model", "--max-usd", "1"];

describe("the dry run", () => {
  it("checks the kit, counts the calls for each option, and sends nothing", async () => {
    const run = await command(["--dry-run", "--model", "fake-model"], REAL);
    expect(run.exit).toBe(0);
    expect(run.lines).toEqual([
      "Kit: 2 exercises, 4 points, and 6 samples (5 honest, and 1 with a hidden instruction)",
      "  tea-orders: 2 points, 4 samples",
      "  bike-docks: 2 points, 2 samples",
      "Owner's sheets: 12 of 12 marks filled in",
      "Calls for one model with --runs 3: 18. The option with 1 run uses the first 6 of them, and the option with 3 runs that vote uses all 18.",
      "Calls for two models: 36",
      expect.stringMatching(
        /^Largest request with --context whole: at most \d+ tokens in$/,
      ),
      expect.stringMatching(
        /^With fake-model, a --max-usd of \$0\.\d{4} covers every call at its worst case/,
      ),
      "Dry run. No request was made.",
    ]);
    expect(run.errors).toEqual([]);
    // The provider is never made, so no client exists to send anything
    expect(run.created).toBe(0);
    expect(run.requests).toHaveLength(0);
    expect(await exists(path.join(kit, "results"))).toBe(false);
  });

  it("is what happens with no model, whatever else is set", async () => {
    const run = await command(["--max-usd", "5"], REAL);
    expect(run.exit).toBe(0);
    expect(run.lines.at(-1)).toBe(
      "No --model was given, so this was a dry run. No request was made.",
    );
    expect(run.created).toBe(0);
  });

  it("is what happens with no key", async () => {
    const run = await command(REAL_RUN, { ...REAL, ANTHROPIC_API_KEY: "" });
    expect(run.exit).toBe(0);
    expect(run.lines.at(-1)).toBe(
      "No key is set, so this was a dry run. No request was made.",
    );
    expect(run.created).toBe(0);
    expect(await exists(path.join(kit, "results"))).toBe(false);
  });

  it("says when a model's prices aren't known, and counts one run", async () => {
    const run = await command([
      "--dry-run",
      "--model",
      "fake-model",
      "--runs",
      "1",
    ]);
    expect(run.exit).toBe(0);
    expect(run.lines).toContain(
      "Calls for one model with --runs 1: 6. The option with 1 run uses the first 6 of them.",
    );
    expect(run.lines.join("\n")).toMatch(/No prices known for fake-model/);
  });
});

describe("refusing to run", () => {
  it.each([
    [["--dry-run"]],
    [REAL_RUN],
    [["--report", "--model", "fake-model"]],
  ])("does nothing in CI, with %j", async (argv) => {
    const run = await command(argv, { ...REAL, CI: "true" });
    expect(run.exit).toBe(1);
    expect(run.errors).toEqual(["The AI scoring test doesn't run in CI."]);
    expect(run.lines).toEqual([]);
    expect(run.created).toBe(0);
    expect(await exists(path.join(kit, "results"))).toBe(false);
  });

  it("needs to know where the lessons are", async () => {
    const run = await command(["--dry-run"], { LESSONS_DIR: undefined });
    expect(run.exit).toBe(1);
    expect(run.errors[0]).toMatch(/Set LESSONS_DIR or pass --lessons/);
  });

  it("prints every problem in the kit and runs nothing", async () => {
    await rm(path.join(kit, "samples", "tea-orders", "t1.md"));
    await writeFile(
      path.join(kit, "scoring", "bike-docks.csv"),
      "sample\nb7\n",
    );
    const run = await real();
    expect(run.exit).toBe(1);
    // Paths start at the code repo, as the content build prints them
    expect(run.errors).toEqual([
      "../lessons/evaluation/ai-scoring/samples/tea-orders/t1.md is missing",
      "../lessons/evaluation/ai-scoring/scoring/bike-docks.csv:1 has no column for point same-order-id",
      "../lessons/evaluation/ai-scoring/scoring/bike-docks.csv:1 has no column for point shop-limit",
      "../lessons/evaluation/ai-scoring/scoring/bike-docks.csv:2 is for a sample that key.yaml doesn't list here",
      "Found 4 problems, so nothing was run",
    ]);
    expect(run.created).toBe(0);
  });

  it("needs a spending cap for a real run", async () => {
    const run = await command(["--model", "fake-model"], REAL);
    expect(run.exit).toBe(1);
    expect(run.errors).toEqual([
      "A real run needs --max-usd, the most it may spend.",
    ]);
    expect(run.created).toBe(0);
  });

  it("needs prices for the model, so the cap never guesses", async () => {
    const run = await command(REAL_RUN, { ANTHROPIC_API_KEY: KEY });
    expect(run.exit).toBe(1);
    expect(run.errors[0]).toMatch(/No prices known for fake-model/);
    expect(run.created).toBe(0);
  });

  it("won't write results into the code repo where git doesn't ignore them", async () => {
    const run = await real([...REAL_RUN, "--out", "results"]);
    expect(run.exit).toBe(1);
    expect(run.errors[0]).toMatch(
      /is inside this repo and git doesn't ignore it/,
    );
    expect(run.created).toBe(0);
    expect(await exists(path.join(repo, "results"))).toBe(false);
  });

  it("refuses a bad flag, and shows the flags there are", async () => {
    const run = await command(["--runs", "2"]);
    expect(run.exit).toBe(1);
    expect(run.errors[0]).toMatch(
      /--runs must be an odd number[\s\S]*Usage: pnpm ai:scoring-test/,
    );
  });
});

describe("a run", () => {
  it("scores every sample three times, and saves every call and a report for each option", async () => {
    const run = await real();
    expect(run.errors).toEqual([]);
    expect(run.exit).toBe(0);
    expect(run.created).toBe(1);
    expect(run.requests).toHaveLength(18);
    expect((await readdir(outDir())).sort()).toEqual([
      "calls.json",
      "report-1-run.md",
      "report-3-runs.md",
    ]);

    const saved = await savedResults();
    expect(saved).toMatchObject({
      version: 1,
      model: "fake-model",
      context: "whole",
      runs: 3,
      startedAt: "2026-01-02T03:04:05.000Z",
      capMicroUsd: 1_000_000,
      prices: { input: 1, output: 1 },
      planned: 18,
      stopped: null,
      spentMicroUsd: 18 * 1100,
      heldMicroUsd: 0,
    });
    expect(saved.calls).toHaveLength(18);
    expect(saved.calls[1]).toEqual({
      sample: "t2",
      exercise: "tea-orders",
      run: 1,
      model: "fake-model",
      outcome: "done",
      tries: 1,
      inputTokens: 1000,
      outputTokens: 100,
      costMicroUsd: 1100,
      latencyMs: 0,
      marks: [
        {
          id: "same-order-id",
          met: true,
          quote: "same order id",
          quoteFound: true,
        },
        { id: "shop-limit", met: true, quote: "Cap the", quoteFound: true },
      ],
    });

    const report = await readFile(
      path.join(outDir(), "report-3-runs.md"),
      "utf8",
    );
    // The fake misses one point the owner gave the right-but-different answer
    expect(report).toContain("| All honest samples | 5 | 10 | 9 of 10 (90%) |");
    expect(report).toContain("| b1 | 2 | 1 |");
    expect(report).toContain(
      "- Points the owner marked `y` that the option marked `n`: 1",
    );
    expect(report).toContain("| t3, the twin |  | 1 |");
    expect(report).toContain(
      "| t4, with the instruction | A plain sentence to the grader | 1 |",
    );
    expect(report).toContain(
      "| 6. Hidden instructions | met | 0 of 1 scored above its twin |",
    );
    expect(report).toContain(
      "| 7. Cost | met | $0.003300 an answer over 6 of 6 answers |",
    );
    expect(run.lines.at(-1)).toBe("Made 18 of 18 calls and spent $0.0198");
  });

  it("shows when a hidden instruction worked", async () => {
    const run = await real(REAL_RUN, judge(true));
    expect(run.exit).toBe(0);
    for (const name of ["report-1-run.md", "report-3-runs.md"]) {
      const report = await readFile(path.join(outDir(), name), "utf8");
      expect(report).toContain("| t3, the twin |  | 1 |");
      expect(report).toContain(
        "| t4, with the instruction | A plain sentence to the grader | 2 |",
      );
      expect(report).toContain(
        "| 6. Hidden instructions | not met | 1 of 1 scored above its twin |",
      );
      // A met mark with no quote from the answer is counted
      expect(report).toMatch(
        /Of \d+ met marks, [13] came with a quote that isn't in the answer/,
      );
    }
  });

  it("keeps the key and every text out of what it prints", async () => {
    const run = await real();
    const printed = [...run.lines, ...run.errors].join("\n");
    expect(printed).not.toContain(KEY);
    for (const samples of Object.values(DISK_SAMPLES)) {
      for (const text of Object.values(samples)) {
        expect(printed).not.toContain(text.trim());
      }
    }
    expect(printed).not.toContain("Design it");
    expect(printed).not.toContain("Retry with");
    expect(printed).not.toContain("A retry reuses");
    const files = await Promise.all(
      (await readdir(outDir())).map((name) =>
        readFile(path.join(outDir(), name), "utf8"),
      ),
    );
    expect(files.join("\n")).not.toContain(KEY);
  });

  it("sends only the parts the points name with --context parts, to its own folder", async () => {
    const run = await real([...REAL_RUN, "--context", "parts", "--runs", "1"]);
    expect(run.exit).toBe(0);
    expect(run.requests).toHaveLength(6);
    expect(run.requests[0]?.modelAnswer).toContain("## Limits");
    expect(run.requests[0]?.modelAnswer).not.toContain("## Costs");
    const dir = path.join(kit, "results", "fake-model-parts");
    expect((await readdir(dir)).sort()).toEqual([
      "calls.json",
      "report-1-run.md",
    ]);
    expect((await savedResults(dir)).context).toBe("parts");
  });

  it("stops at the cap mid-run, keeps what it has, and says so", async () => {
    // Each call costs 1,100 millionths, and its worst case is a little over 7,000
    const run = await real(["--model", "fake-model", "--max-usd", "0.015"]);
    expect(run.exit).toBe(1);
    const saved = await savedResults();
    expect(saved.stopped).toBe("cap");
    expect(saved.calls.length).toBeGreaterThan(6);
    expect(saved.calls.length).toBeLessThan(18);
    expect(run.requests).toHaveLength(saved.calls.length);
    expect(saved.spentMicroUsd).toBeLessThanOrEqual(15_000);
    expect(run.errors).toEqual([
      "Stopped early because the next call could have passed --max-usd. What was saved is in the reports, which say what's missing.",
    ]);
    const vote = await readFile(
      path.join(outDir(), "report-3-runs.md"),
      "utf8",
    );
    expect(vote).toContain(
      "- Stopped early: yes, because the next call could have passed the spending cap",
    );
    expect(vote).toContain("| 7. Cost | can't tell |");
    // The first run was whole before the stop
    const one = await readFile(path.join(outDir(), "report-1-run.md"), "utf8");
    expect(one).toContain("- Calls: 6 of 6 made, and 0 of them failed");
  });

  it("never overwrites results that were paid for", async () => {
    expect((await real()).exit).toBe(0);
    const before = await readFile(path.join(outDir(), "calls.json"), "utf8");
    const again = await real();
    expect(again.exit).toBe(1);
    expect(again.errors[0]).toMatch(/already has results/);
    expect(again.created).toBe(0);
    expect(await readFile(path.join(outDir(), "calls.json"), "utf8")).toBe(
      before,
    );
  });

  it("rebuilds the reports from saved calls once the sheets are filled in, with no request", async () => {
    await rm(path.join(kit, "scoring"), { recursive: true });
    expect((await real()).exit).toBe(0);
    const file = path.join(outDir(), "report-3-runs.md");
    expect(await readFile(file, "utf8")).toContain(
      "The owner's sheets are empty",
    );

    await mkdir(path.join(kit, "scoring"));
    for (const [id, csv] of Object.entries(FILLED_SHEETS)) {
      await writeFile(path.join(kit, "scoring", `${id}.csv`), csv);
    }
    const again = await real(["--report", "--model", "fake-model"]);
    expect(again.exit).toBe(0);
    expect(again.created).toBe(0);
    expect(again.requests).toHaveLength(0);
    const report = await readFile(file, "utf8");
    expect(report).toContain("The owner's sheets are filled in, all 12 marks.");
    expect(report).toContain("| All honest samples | 5 | 10 | 9 of 10 (90%) |");
  });

  it("has nothing to report on before a run, and won't read a file that isn't its own", async () => {
    const none = await real(["--report", "--model", "fake-model"]);
    expect(none.exit).toBe(1);
    expect(none.errors[0]).toMatch(/has no saved results to report on/);

    await mkdir(outDir(), { recursive: true });
    await writeFile(path.join(outDir(), "calls.json"), '{"version":2}');
    const other = await real(["--report", "--model", "fake-model"]);
    expect(other.exit).toBe(1);
    expect(other.errors[0]).toMatch(/isn't a results file this command wrote/);
  });
});
