import { createHash } from "node:crypto";
import path from "node:path";
import type { BuiltBundle, BuiltTrack } from "./bundle.ts";
import { loadTrackChapters } from "./chapters.ts";
import { loadTrackFacts } from "./load.ts";
import { SAMPLE_TRACK } from "./tracks.ts";
import { canonicalJson } from "./values.ts";
import {
  bundleTrack,
  checkVersions,
  readVersions,
  trackItems,
  VERSIONS_FILE,
} from "./versions.ts";
import type { Problem } from "./yaml-file.ts";

export type BuildResult = {
  /** Only built when there are no problems */
  bundle: BuiltBundle | undefined;
  problems: Problem[];
  /** Worth fixing, but they don't stop the build */
  warnings: Problem[];
};

/**
 * Checks each track folder, with its facts, chapters, rubrics, and recorded
 * versions, and builds the bundle the API reads. Tracks with no chapters yet
 * are checked but left out, and so is the sample track when there's another one.
 */
export async function buildBundle(trackDirs: string[]): Promise<BuildResult> {
  const problems: Problem[] = [];
  const warnings: Problem[] = [];
  const tracks: { id: string; order: number; build: () => BuiltTrack }[] = [];

  for (const trackDir of trackDirs) {
    const facts = await loadTrackFacts(trackDir);
    problems.push(...facts.problems);
    const loaded = await loadTrackChapters(trackDir);
    problems.push(...loaded.problems, ...loaded.unpracticed);
    warnings.push(...loaded.warnings);
    const { track, chapters, rubrics } = loaded;
    if (!track) continue;

    const versions = await readVersions(
      path.join(trackDir, VERSIONS_FILE),
      problems,
    );
    checkVersions(trackItems(chapters, rubrics), versions, problems);
    tracks.push({
      id: track.id,
      order: track.order ?? Number.POSITIVE_INFINITY,
      build: () =>
        bundleTrack(
          track,
          chapters,
          rubrics,
          versions,
          facts.facts.map(({ file, line, ...fact }) => fact),
        ),
    });
  }

  if (problems.length > 0) return { bundle: undefined, problems, warnings };
  // The sort is stable, so tracks with no order stay in the order they came
  const built = tracks
    .filter((track) => track.id !== SAMPLE_TRACK || tracks.length === 1)
    .sort((a, b) => (a.order === b.order ? 0 : a.order - b.order))
    .map((track) => track.build());
  const hash = createHash("sha256").update(canonicalJson(built)).digest("hex");
  return { bundle: { hash, tracks: built }, problems, warnings };
}
