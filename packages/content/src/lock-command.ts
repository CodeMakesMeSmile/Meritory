import path from "node:path";
import { fileURLToPath } from "node:url";
import { lockTrack, type Written } from "./lock.ts";
import { findTracks } from "./tracks.ts";
import { formatProblem } from "./yaml-file.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const { folders, error } = await findTracks(root, process.env.LESSONS_DIR);

let added = 0;
let failed = false;
const report = (written: Written[], what: [string, string], verb: string) => {
  for (const { file, added: count } of written) {
    const where = path.relative(root, file).replaceAll(path.sep, "/");
    const noun = count === 1 ? what[0] : what[1];
    console.log(`${verb} ${count} new ${noun} in ${where}`);
    added += count;
  }
};
for (const trackDir of folders ?? []) {
  const result = await lockTrack(trackDir);
  report(result.written, ["case", "cases"], "Locked");
  report(result.versions, ["version", "versions"], "Recorded");
  report(result.chapters, ["card chapter", "card chapters"], "Recorded");
  for (const problem of result.problems) {
    console.error(`${formatProblem(problem, root)}, so it was left as it is`);
    failed = true;
  }
}
if (error !== undefined) {
  console.error(error);
} else if (failed) {
  console.error("Run pnpm content:build to see every problem");
} else if (added === 0) {
  console.log("Every case and version is already recorded");
}
process.exitCode = failed || error !== undefined ? 1 : 0;
