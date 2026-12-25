import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (file: string) => readFileSync(path.join(repo, file), "utf8");

/** Every source file under a folder that ships, so tests are left out */
function sources(folder: string): string[] {
  return readdirSync(path.join(repo, folder)).flatMap((name) => {
    const file = `${folder}/${name}`;
    if (name === "node_modules") return [];
    if (statSync(path.join(repo, file)).isDirectory()) return sources(file);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [file] : [];
  });
}

/** Workspace packages a folder's code loads when it runs, which type-only imports don't */
function loaded(folder: string): string[] {
  const found = new Set<string>();
  for (const file of sources(folder)) {
    const text = read(file);
    const froms = text.matchAll(
      /^\s*(?:import|export)\s+(type\s+)?[^;]*?from\s+"(@meritory\/[a-z-]+)"/gms,
    );
    for (const [, typeOnly, name] of froms) {
      if (!typeOnly && name) found.add(name);
    }
    for (const [, name] of text.matchAll(/import\("(@meritory\/[a-z-]+)"\)/g)) {
      if (name) found.add(name);
    }
  }
  return [...found];
}

const folders = new Map(
  readdirSync(path.join(repo, "packages")).map((name) => [
    JSON.parse(read(`packages/${name}/package.json`)).name as string,
    `packages/${name}`,
  ]),
);

/** Every package folder an app needs at run time, through the packages it loads */
function needed(app: string): string[] {
  const seen = new Set<string>();
  const todo = loaded(`apps/${app}/src`);
  for (let name = todo.pop(); name; name = todo.pop()) {
    const folder = folders.get(name);
    if (!folder || seen.has(folder)) continue;
    seen.add(folder);
    todo.push(...loaded(`${folder}/src`));
  }
  return [...seen].sort();
}

/** The package folders the image's last stage copies in */
function copied(app: string): string[] {
  const dockerfile = read(`apps/${app}/Dockerfile`);
  const run = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));
  return [...run.matchAll(/^COPY (packages\/[a-z-]+) packages\//gm)]
    .map(([, folder]) => folder as string)
    .sort();
}

// The images are built on main and never started in CI, so a package left out only shows as a crash on the server
describe.each(["api", "worker"])("the %s image", (app) => {
  it("copies every package the app loads when it runs, and no other", () => {
    expect(copied(app)).toEqual(needed(app));
  });
});
