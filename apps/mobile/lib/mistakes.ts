import type { ContentResponse, Mistake } from "@meritory/contracts";
import { mistakeRows, recallItems } from "@meritory/recall-client";
import { webOrigin } from "./auth-client";
import { mistakePaths, thisYear } from "./mistake-paths";

export const phoneRows = (
  mistakes: readonly Mistake[],
  content: ContentResponse,
) =>
  mistakeRows(mistakes, content.tracks, thisYear(), mistakePaths(webOrigin()));

export const phoneRecallItems = (
  content: ContentResponse,
  mistakes: readonly Mistake[],
) =>
  recallItems(content, mistakes, thisYear(), mistakePaths(webOrigin()).chapter);

/** Said under a transfer check, which is an exercise and runs on the website */
export const CHECK_ON_WEB =
  "Transfer checks are exercises, so they're on the website.";
