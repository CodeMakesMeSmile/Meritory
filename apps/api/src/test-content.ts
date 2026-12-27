import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "@meritory/content";
import { buildBundle, SAMPLE_TRACK } from "@meritory/content/node";
import { indexContent, type ServedContent } from "./content.ts";

export const SAMPLE_DIR = fileURLToPath(
  new URL(`../../../content/${SAMPLE_TRACK}`, import.meta.url),
);

let built: Promise<ServedContent> | undefined;

/** The sample track, built the way `pnpm content:build` writes it */
export function builtContent(): Promise<ServedContent> {
  built ??= buildBundle([SAMPLE_DIR]).then(({ bundle }) => {
    if (!bundle)
      throw new Error("The content has problems, so run pnpm content:build");
    return {
      hash: bundle.hash,
      text: `${canonicalJson(bundle)}\n`,
      chapters: indexContent(bundle),
    };
  });
  return built;
}

/** The track that stands in for the lessons in tests of who gets them */
export const LESSON_TRACK = "lessons";

/** Starts the id of every certification in that track */
export const LESSON_CERTIFICATION = "lesson-only-";

let lessons: Promise<ServedContent> | undefined;

/** The sample track under another id, as a bundle only approved accounts get */
export function lessonContent(): Promise<ServedContent> {
  lessons ??= buildBundle([SAMPLE_DIR]).then(({ bundle }) => {
    if (!bundle)
      throw new Error("The content has problems, so run pnpm content:build");
    const tracks = bundle.tracks.map((track) => ({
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
    const built = { hash, tracks };
    return {
      hash,
      text: `${canonicalJson(built)}\n`,
      chapters: indexContent(built),
    };
  });
  return lessons;
}
