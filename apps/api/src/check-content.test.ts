import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { builtBundle, builtContent, bundleFile } from "./test-content.ts";

const COMMAND = fileURLToPath(new URL("./check-content.ts", import.meta.url));

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "meritory-check-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function check(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [COMMAND, ...args],
    { encoding: "utf8" },
  );
  return { status, stdout, stderr };
}

describe("the check-content command", () => {
  it("passes lessons the api can read, and prints the hash it sends them with", async () => {
    const bundle = await builtBundle();
    const { hash } = await builtContent();
    expect(hash).not.toBe(bundle.hash);
    const file = path.join(dir, "good.json");
    await writeFile(file, bundleFile(bundle));
    expect(check(file)).toMatchObject({
      status: 0,
      stdout: `The api can read the lessons, and sends them with hash ${hash}\n`,
    });
  });

  it("fails on lessons the api would refuse, and says why", async () => {
    const bundle = await builtBundle();
    const file = path.join(dir, "edited.json");
    await writeFile(
      file,
      bundleFile(bundle).replace(bundle.hash, "0".repeat(64)),
    );
    const result = check(file);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("doesn't match its hash");
    expect(result.stdout).toBe("");
  });

  it.each([
    ["a missing file", ["missing.json"]],
    ["no file named", []],
  ])("fails on %s", (_name, args) => {
    const result = check(...args.map((name) => path.join(dir, name)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("No content bundle at");
  });
});
