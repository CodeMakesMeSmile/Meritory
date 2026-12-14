import { fileURLToPath } from "node:url";
import { runRecheck } from "./report.ts";
import { findTracks } from "./tracks.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const { folders, error } = await findTracks(root, process.env.LESSONS_DIR);
if (error !== undefined) {
  console.error(error);
  process.exitCode = 1;
} else {
  process.exitCode = await runRecheck({
    trackDirs: folders,
    strict: process.argv.includes("--strict"),
    root,
    github: process.env.GITHUB_ACTIONS === "true",
    summaryFile: process.env.GITHUB_STEP_SUMMARY,
  });
}
