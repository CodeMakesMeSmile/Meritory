import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBundle } from "./build.ts";
import type { BuiltBundle } from "./bundle.ts";
import { findTracks, SAMPLE_TRACK } from "./tracks.ts";
import { canonicalJson } from "./values.ts";
import { formatProblem } from "./yaml-file.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dist = path.join(root, "packages", "content", "dist");
const output = path.join(dist, "bundle.json");
// What an account gets when lessons are for approved accounts only
const sampleOutput = path.join(dist, "sample.json");

const { folders, error } = await findTracks(root, process.env.LESSONS_DIR);
if (error === undefined) {
  process.exitCode = await build(folders);
} else {
  console.error(error);
  process.exitCode = 1;
}

/** Writes the bundle, or prints every problem, and returns the exit code */
async function build(trackDirs: string[]): Promise<number> {
  const { bundle, problems, warnings } = await buildBundle(trackDirs);
  for (const warning of warnings) {
    console.warn(`Warning: ${formatProblem(warning, root)}`);
  }
  if (warnings.length > 0) {
    console.warn(
      `${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}, which don't stop the build`,
    );
  }
  if (!bundle) {
    for (const problem of problems) console.error(formatProblem(problem, root));
    const count = `${problems.length} ${problems.length === 1 ? "problem" : "problems"}`;
    console.error(`Found ${count}, so no bundle was written`);
    return 1;
  }
  await mkdir(dist, { recursive: true });
  await write(output, bundle);
  const sampleDir = trackDirs.find(
    (dir) => path.basename(dir) === SAMPLE_TRACK,
  );
  // Already checked above, so it builds without problems
  const sample = sampleDir && (await buildBundle([sampleDir])).bundle;
  if (sample) await write(sampleOutput, sample);
  return 0;
}

async function write(file: string, bundle: BuiltBundle) {
  // Canonical JSON, so the same content always writes the same bytes
  await writeFile(file, `${canonicalJson(bundle)}\n`);
  const where = path.relative(root, file).replaceAll(path.sep, "/");
  console.log(`Built ${where} with hash ${bundle.hash}`);
}
