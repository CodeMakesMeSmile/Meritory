import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findTracks, trackFolders } from "./tracks.ts";

let base: string;
let root: string;
let lessons: string;

const addTrack = (dir: string, name: string) =>
  mkdir(path.join(dir, name, "chapters", "first"), { recursive: true });

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "meritory-tracks-")));
  root = path.join(base, "repo");
  lessons = path.join(base, "lessons");
  const content = path.join(root, "content");
  await addTrack(content, "sample");
  await addTrack(content, "old");
  await addTrack(content, "private-notes");
  await mkdir(path.join(content, "resources"));
  await addTrack(lessons, "dsa");
  await addTrack(lessons, "zoology");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** The folders found, relative to the test's own folder */
async function found(lessonsDir?: string) {
  const { folders, error } = await findTracks(root, lessonsDir);
  if (error !== undefined) throw new Error(error);
  return folders.map((dir) =>
    path.relative(base, dir).replaceAll(path.sep, "/"),
  );
}

const errorFor = async (lessonsDir?: string) =>
  (await findTracks(root, lessonsDir)).error;

describe("findTracks", () => {
  it("reads everything in content/ when nothing is set", async () => {
    expect(await found()).toEqual([
      "repo/content/old",
      "repo/content/private-notes",
      "repo/content/sample",
    ]);
  });

  it("reads the lessons folder, with only the private tracks and the sample from content/", async () => {
    expect(await found(lessons)).toEqual([
      "lessons/dsa",
      "repo/content/private-notes",
      "repo/content/sample",
      "lessons/zoology",
    ]);
  });

  it("starts a relative path at the repo root", async () => {
    expect(await found("../lessons")).toEqual(await found(lessons));
  });

  it("accepts a folder whose name starts like the repo's", async () => {
    await addTrack(path.join(base, "repo-lessons"), "dsa");
    expect(await found("../repo-lessons")).toContain("repo-lessons/dsa");
  });

  it.each(["", "  "])("refuses a blank setting, %j", async (blank) => {
    expect(await errorFor(blank)).toMatch(/^LESSONS_DIR is blank\./);
  });

  it("refuses a folder that isn't there, and says where it looked", async () => {
    const missing = path.join(base, "nowhere");
    expect(await errorFor("../nowhere")).toBe(
      `LESSONS_DIR points to ${missing}, which isn't a folder`,
    );
  });

  it("refuses a file, and a path below a file", async () => {
    await writeFile(path.join(base, "file"), "");
    expect(await errorFor("../file")).toMatch(/isn't a folder$/);
    expect(await errorFor("../file/lessons")).toMatch(/isn't a folder$/);
  });

  it("refuses a folder with no chapters", async () => {
    const empty = path.join(base, "empty");
    await mkdir(empty);
    expect(await errorFor(empty)).toMatch(/has no track with chapters$/);
    await mkdir(path.join(empty, "dsa", "chapters"), { recursive: true });
    expect(await errorFor(empty)).toMatch(/has no track with chapters$/);
    // One level too high
    expect(await errorFor(base)).toMatch(/has no track with chapters$/);
  });

  it("refuses a folder inside the repo", async () => {
    // Two dots can start a name without meaning the folder above
    for (const name of ["lessons", "..lessons"]) {
      await addTrack(path.join(root, name), "dsa");
      expect(await errorFor(name)).toMatch(/is inside this repo\./);
    }
    expect(await errorFor("content")).toMatch(/is inside this repo\./);
    expect(await errorFor(".")).toMatch(/is inside this repo\./);
  });

  it("refuses a link to a folder inside the repo", async () => {
    await symlink(
      path.join(root, "content"),
      path.join(base, "link"),
      "junction",
    );
    expect(await errorFor("../link")).toMatch(/is inside this repo\./);
  });

  it.each(["private-notes", "sample"])(
    "refuses %s in both folders, and names them",
    async (name) => {
      await addTrack(lessons, name);
      expect(await errorFor(lessons)).toBe(
        `The ${name} track is in both ${path.join(root, "content")} and ${lessons}. Remove one of them`,
      );
    },
  );

  it("refuses a content/ with no chapters", async () => {
    await rm(path.join(root, "content"), { recursive: true });
    expect(await errorFor()).toBe(
      `${path.join(root, "content")} has no track with chapters`,
    );
  });
});

describe("trackFolders", () => {
  it("skips folders that aren't tracks", async () => {
    const folders = await trackFolders(path.join(root, "content"));
    expect(folders.map((dir) => path.basename(dir))).toEqual([
      "old",
      "private-notes",
      "sample",
    ]);
  });
});

describe("content commands", () => {
  it.each(["build", "lock", "recheck"])(
    "stops %s before it reads or writes anything when LESSONS_DIR is wrong",
    async (name) => {
      const script = fileURLToPath(
        new URL(`./${name}-command.ts`, import.meta.url),
      );
      const missing = path.join(base, "nowhere");
      const result = await new Promise<{ code: unknown; out: string }>(
        (resolve) => {
          execFile(
            process.execPath,
            [script],
            { env: { ...process.env, LESSONS_DIR: missing } },
            (error, stdout, stderr) =>
              resolve({ code: error?.code ?? 0, out: stdout + stderr }),
          );
        },
      );
      expect(result).toEqual({
        code: 1,
        out: `LESSONS_DIR points to ${missing}, which isn't a folder\n`,
      });
    },
    20000,
  );
});
