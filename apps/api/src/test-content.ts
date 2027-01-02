import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BuiltBundle,
  CHECKLIST_FILE,
  canonicalJson,
} from "@meritory/content";
import { buildBundle, lockTrack, SAMPLE_TRACK } from "@meritory/content/node";
import { type ServedContent, serveContent } from "./content.ts";

export const SAMPLE_DIR = fileURLToPath(
  new URL(`../../../content/${SAMPLE_TRACK}`, import.meta.url),
);

let bundle: Promise<BuiltBundle> | undefined;

/** The sample track's bundle, built the way `pnpm content:build` does */
export function builtBundle(): Promise<BuiltBundle> {
  bundle ??= buildBundle([SAMPLE_DIR]).then((result) => {
    if (!result.bundle)
      throw new Error("The content has problems, so run pnpm content:build");
    return result.bundle;
  });
  return bundle;
}

/** The sample exercise that has a checklist */
export const CHECKLIST_EXERCISE = "group-trip-costs";

let edited: Promise<BuiltBundle> | undefined;

/** The sample track built again after only a checklist changed and was locked */
export function checklistEditedBundle(): Promise<BuiltBundle> {
  edited ??= (async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "meritory-edited-"));
    try {
      const track = path.join(dir, SAMPLE_TRACK);
      await cp(SAMPLE_DIR, track, { recursive: true });
      const file = path.join(
        track,
        "chapters",
        "splitting-amounts",
        "exercises",
        CHECKLIST_EXERCISE,
        CHECKLIST_FILE,
      );
      const text = await readFile(file, "utf8");
      await writeFile(file, text.replace("text: ", "text: Edited. "));
      await lockTrack(track);
      const { bundle } = await buildBundle([track]);
      if (!bundle) throw new Error("The edited sample has problems");
      return bundle;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();
  return edited;
}

/** A bundle as the text of the file `pnpm content:build` writes */
export const bundleFile = (built: BuiltBundle) => `${canonicalJson(built)}\n`;

let built: Promise<ServedContent> | undefined;

/** The sample track, as the API serves it */
export function builtContent(): Promise<ServedContent> {
  built ??= builtBundle().then(serveContent);
  return built;
}

/** The track that stands in for the lessons in tests of who gets them */
export const LESSON_TRACK = "lessons";

/** Starts the id of every certification in that track */
export const LESSON_CERTIFICATION = "lesson-only-";

let lessons: Promise<ServedContent> | undefined;

/** The sample track under another id, as a bundle only approved accounts get */
export function lessonContent(): Promise<ServedContent> {
  lessons ??= builtBundle().then((sample) => {
    const tracks = sample.tracks.map((track) => ({
      ...track,
      id: LESSON_TRACK,
      title: "Lessons",
      certifications: track.certifications?.map((certification) => ({
        ...certification,
        id: `${LESSON_CERTIFICATION}${certification.id}`,
      })),
    }));
    const hash = createHash("sha256")
      .update(canonicalJson(tracks))
      .digest("hex");
    return serveContent({ hash, tracks });
  });
  return lessons;
}
