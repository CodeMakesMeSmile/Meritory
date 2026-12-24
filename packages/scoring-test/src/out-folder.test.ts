import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitIgnores, outFolderProblem } from "./out-folder.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

let outside: string;

beforeEach(async () => {
  outside = await mkdtemp(path.join(tmpdir(), "meritory-scoring-out-"));
});

afterEach(async () => {
  await rm(outside, { recursive: true, force: true });
});

describe("outFolderProblem", () => {
  it("allows a folder outside the repo without asking git", async () => {
    const ignores = () => Promise.reject(new Error("git was asked"));
    expect(
      await outFolderProblem(repo, path.join(outside, "results"), ignores),
    ).toBeNull();
  });

  it("refuses a folder in the repo that git tracks", async () => {
    expect(
      await outFolderProblem(repo, path.join(repo, "docs", "results")),
    ).toMatch(/inside this repo and git doesn't ignore it/);
    expect(await outFolderProblem(repo, repo)).toMatch(/inside this repo/);
  });

  it("allows a folder in the repo that git ignores", async () => {
    const ignored = path.join(repo, "packages", "content", "dist", "results");
    expect(await outFolderProblem(repo, ignored)).toBeNull();
  });

  it("refuses a folder in the repo when git can't say", async () => {
    expect(
      await outFolderProblem(
        repo,
        path.join(repo, "results"),
        async () => null,
      ),
    ).toMatch(/git couldn't say/);
  });

  it("sees through a path that leaves the repo and comes back", async () => {
    const sneaky = path.join(outside, "..", path.relative(tmpdir(), outside));
    expect(await outFolderProblem(repo, sneaky, async () => false)).toBeNull();
    const back = path.join(repo, "docs", "..", "docs", "results");
    expect(await outFolderProblem(repo, back)).toMatch(/inside this repo/);
  });
});

describe("gitIgnores", () => {
  it("can't say for a folder that isn't a repo", async () => {
    expect(
      await gitIgnores(outside, path.join(outside, "calls.json")),
    ).toBeNull();
  });
});
