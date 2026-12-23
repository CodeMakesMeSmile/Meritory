import type { SkillsResponse } from "@meritory/contracts";
import { chapterViews, type Track } from "@meritory/recall-client";
import { webOrigin } from "./auth-client";
import { mistakePaths, thisYear } from "./mistake-paths";

/** A track's chapters and skills, with next steps that open on the website */
export const phoneChapters = (track: Track, skills: SkillsResponse) =>
  chapterViews(track, skills, thisYear(), mistakePaths(webOrigin()));
