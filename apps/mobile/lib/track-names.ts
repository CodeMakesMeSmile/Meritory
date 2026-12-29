import type { ContentResponse } from "@meritory/contracts";
import { allChapters } from "@meritory/recall-client";

export interface TrackName {
  id: string;
  name: string;
}

/** Each track in the lessons once, in their order */
export function trackNames(content: ContentResponse): TrackName[] {
  const names = new Map<string, TrackName>();
  for (const { track } of allChapters(content)) {
    names.set(track.id, { id: track.id, name: track.title });
  }
  return [...names.values()];
}
