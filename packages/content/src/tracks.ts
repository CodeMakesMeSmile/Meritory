import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { subfolders } from "./yaml-file.ts";

/** Folders beside the tracks that aren't tracks, like private reference material */
const NOT_TRACKS = new Set(["resources"]);

/** The open example track, for running the app and its tests without any lessons */
export const SAMPLE_TRACK = "sample";

const PRIVATE_PREFIX = "private-";

export type FoundTracks =
  | { folders: string[]; error?: undefined }
  | { folders?: undefined; error: string };

/** Every track folder in a content folder, sorted by name */
export async function trackFolders(dir: string): Promise<string[]> {
  const names = await subfolders(dir);
  return names
    .filter((name) => !NOT_TRACKS.has(name))
    .map((name) => path.join(dir, name));
}

/**
 * Finds the track folders to read. That's everything in `content/`, unless
 * `lessonsDir` names another folder of tracks. Then it's the tracks in that
 * folder, with only the private tracks and the sample from `content/`.
 *
 * A folder that can't be right is an error, so a wrong setting never builds
 * an app with no lessons. A relative `lessonsDir` starts at the repo root.
 */
export async function findTracks(
  root: string,
  lessonsDir: string | undefined,
): Promise<FoundTracks> {
  const contentDir = path.join(root, "content");
  const own = await trackFolders(contentDir);
  if (lessonsDir === undefined) {
    if (await anyChapters(own)) return { folders: own };
    return { error: `${contentDir} has no track with chapters` };
  }
  if (lessonsDir.trim() === "") {
    return {
      error:
        "LESSONS_DIR is blank. Set it to a folder of tracks, or remove it to read content/",
    };
  }

  const dir = path.resolve(root, lessonsDir);
  const points = `LESSONS_DIR points to ${dir}, which`;
  if (!(await isFolder(dir))) return { error: `${points} isn't a folder` };
  if (await isInside(root, dir)) {
    return {
      error: `${points} is inside this repo. Move it out, so its tracks can't be committed here`,
    };
  }
  const lessons = await trackFolders(dir);
  if (!(await anyChapters(lessons))) {
    return { error: `${points} has no track with chapters` };
  }

  const names = new Set(lessons.map((folder) => path.basename(folder)));
  const kept = own.filter((folder) => staysInContent(path.basename(folder)));
  const twice = kept.find((folder) => names.has(path.basename(folder)));
  if (twice) {
    const name = path.basename(twice);
    return {
      error: `The ${name} track is in both ${contentDir} and ${dir}. Remove one of them`,
    };
  }
  return { folders: [...lessons, ...kept].sort(byName) };
}

const staysInContent = (name: string) =>
  name === SAMPLE_TRACK || name.startsWith(PRIVATE_PREFIX);

// Tracks with no order of their own are listed by folder name
function byName(a: string, b: string): number {
  return path.basename(a) < path.basename(b) ? -1 : 1;
}

async function anyChapters(folders: string[]): Promise<boolean> {
  for (const folder of folders) {
    const chapters = await subfolders(path.join(folder, "chapters"));
    if (chapters.length > 0) return true;
  }
  return false;
}

async function isFolder(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}

// Real paths, so a link can't hide where the folder is
async function isInside(root: string, dir: string): Promise<boolean> {
  const relative = path.relative(await realpath(root), await realpath(dir));
  return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
}
