import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import Type, { type Static } from "typebox";
import Value from "typebox/value";

const Count = Type.Integer({ minimum: 0 });

const Mark = Type.Object({
  id: Type.String(),
  met: Type.Boolean(),
  quote: Type.String(),
  quoteFound: Type.Union([Type.Boolean(), Type.Null()]),
});

const Call = Type.Object({
  sample: Type.String(),
  exercise: Type.String(),
  run: Type.Integer({ minimum: 1 }),
  model: Type.String(),
  outcome: Type.String(),
  tries: Count,
  inputTokens: Count,
  outputTokens: Count,
  costMicroUsd: Count,
  latencyMs: Count,
  marks: Type.Union([Type.Array(Mark), Type.Null()]),
});

const Rate = { input: Type.Number(), output: Type.Number() };

/** Everything one run of the command saved, which the reports are built from */
export const Results = Type.Object({
  version: Type.Literal(1),
  model: Type.String(),
  context: Type.Union([Type.Literal("whole"), Type.Literal("parts")]),
  runs: Type.Integer({ minimum: 1 }),
  startedAt: Type.String(),
  capMicroUsd: Count,
  /** Dollars per million tokens, as the cost of every call was worked out */
  prices: Type.Object({
    ...Rate,
    stepAt: Type.Optional(Type.Number()),
    above: Type.Optional(Type.Object(Rate)),
  }),
  planned: Count,
  stopped: Type.Union([
    Type.Literal("cap"),
    Type.Literal("failing"),
    Type.Literal("rejected"),
    Type.Null(),
  ]),
  spentMicroUsd: Count,
  heldMicroUsd: Count,
  calls: Type.Array(Call),
});
export type Results = Static<typeof Results>;

export const RESULTS_FILE = "calls.json";

/** Writes to a second file first, so a crash mid-write can't lose earlier calls */
export async function writeResults(dir: string, results: Results) {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, RESULTS_FILE);
  await writeFile(`${file}.part`, `${JSON.stringify(results, null, 2)}\n`);
  await rename(`${file}.part`, file);
}

/** The saved results, undefined when there are none, or null when the file isn't ours */
export async function readResults(
  dir: string,
): Promise<Results | null | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(dir, RESULTS_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const data: unknown = JSON.parse(text);
    return Value.Check(Results, data) ? data : null;
  } catch {
    return null;
  }
}
