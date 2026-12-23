import type { SkillProgress, SkillsResponse } from "@meritory/contracts";
import {
  type Chapter,
  type ChapterView,
  type SkillPaths,
  type SkillView,
  chapterViews as sharedChapterViews,
  skillDetails as sharedSkillDetails,
  type Track,
} from "@meritory/recall-client";
import { chapterPath } from "./content";
import { exercisePath } from "./practice";

export {
  type ChapterView,
  chapterCountWords,
  type DetailRow,
  LEVEL_MAX,
  LEVEL_PLACES,
  levelWords,
  mapLine,
  type SkillView,
  waitingLine,
} from "@meritory/recall-client";

const PATHS: SkillPaths = { chapter: chapterPath, exercise: exercisePath };

/** The rows a skill shows when it's opened, and where to go next */
export function skillDetails(
  progress: SkillProgress,
  context: { track: Track; chapter: Chapter; thisYear: string },
): Pick<SkillView, "rows" | "link"> {
  return sharedSkillDetails(progress, { ...context, paths: PATHS });
}

/** Every chapter of a track with its skills, in the track's own order */
export function chapterViews(
  track: Track,
  skills: SkillsResponse,
  thisYear: string,
): ChapterView[] {
  return sharedChapterViews(track, skills, thisYear, PATHS);
}
