import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type BuiltBundle, canonicalJson } from "@meritory/content";
import { buildBundle, SAMPLE_TRACK } from "@meritory/content/node";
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

let lessons: Promise<ServedContent> | undefined;

/** The sample track under another id, as a bundle only approved accounts get */
export function lessonContent(): Promise<ServedContent> {
  lessons ??= builtBundle().then((sample) => {
    const tracks = sample.tracks.map((track) => ({
      ...track,
      id: LESSON_TRACK,
      title: "Lessons",
    }));
    const hash = createHash("sha256")
      .update(canonicalJson(tracks))
      .digest("hex");
    return serveContent({ hash, tracks });
  });
  return lessons;
}
