import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "@meritory/content";
import { buildBundle, SAMPLE_TRACK } from "@meritory/content/node";
import { indexContent, type ServedContent } from "./content.ts";

const CONTENT_DIR = fileURLToPath(
  new URL("../../../content/", import.meta.url),
);

export const SAMPLE_DIR = path.join(CONTENT_DIR, SAMPLE_TRACK);

let built: Promise<ServedContent> | undefined;

/** The sample track, built the way `pnpm content:build` writes it */
export function builtContent(): Promise<ServedContent> {
  built ??= buildBundle(CONTENT_DIR, { only: SAMPLE_TRACK }).then(
    ({ bundle }) => {
      if (!bundle)
        throw new Error("The content has problems, so run pnpm content:build");
      return {
        hash: bundle.hash,
        text: `${canonicalJson(bundle)}\n`,
        chapters: indexContent(bundle),
      };
    },
  );
  return built;
}
