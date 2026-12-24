import { fileURLToPath } from "node:url";
import Value from "typebox/value";
import { describe, expect, it } from "vitest";
import { buildBundle } from "./build.ts";
import { BuiltBundle } from "./bundle.ts";
import { findTracks } from "./tracks.ts";
import { formatProblem } from "./yaml-file.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

describe("content", () => {
  // Building the whole curriculum can take longer than one test's time limit when every file runs at once
  it("builds every track with no problems", async () => {
    const { folders, error } = await findTracks(root, process.env.LESSONS_DIR);
    if (error !== undefined) throw new Error(error);
    const { bundle, problems } = await buildBundle(folders);
    expect(problems.map((problem) => formatProblem(problem))).toEqual([]);
    expect([...Value.Errors(BuiltBundle, bundle)]).toEqual([]);
  }, 60000);
});
