import rateLimit from "@fastify/rate-limit";
import { type Stamp, StampsResponse } from "@meritory/contracts";
import {
  type EarnedStamp,
  judgedWeeks,
  recordStamps,
  retainedStamp,
} from "@meritory/learning";
import type { RecordStore, StampStore } from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { ServedChapter } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import type { SkillLevels } from "./skills.ts";

export interface StampDependencies {
  stamps: StampStore;
  record: RecordStore;
  levels: SkillLevels;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Reads each user may make in a minute */
export const STAMP_READS = 60;

/**
 * Awards the stamps a write may have earned. Rank reached is stamped where the
 * rank is raised. Only a write awards, since GET never changes anything.
 */
export function createStampAwards(deps: StampDependencies) {
  const trackIds = new Set(deps.chapters.map(({ trackId }) => trackId));
  return {
    /** Call after saving a mark, with the track when a skill level may have changed */
    async award(userId: string, trackId?: string): Promise<void> {
      const now = deps.now();
      const [inputs, levels] = await Promise.all([
        deps.record.inputs(userId),
        trackId && trackIds.has(trackId) ? deps.levels(userId, trackId) : null,
        deps.stamps.addFirstEntry(userId),
      ]);
      const earned: EarnedStamp[] = recordStamps(
        judgedWeeks({ ...inputs, now }),
      );
      // A skill is only Retained after a successful recall 30 days on
      for (const skill of levels?.skills ?? []) {
        if (skill.level === "retained" && trackId) {
          earned.push(retainedStamp(trackId, skill.skillId, now));
        }
      }
      // TODO: MER-288 award first-mock-loop when a mock loop is signed off, once mock loops exist
      await deps.stamps.add(userId, earned);
    },
  };
}

export type StampAwards = ReturnType<typeof createStampAwards>;

export async function registerStampRoutes(
  scope: FastifyInstance,
  deps: { stamps: StampStore },
) {
  await scope.register(rateLimit, {
    global: false,
    // After the session check, so each user has their own count
    hook: "preHandler",
    keyGenerator: (request) => request.user?.id ?? request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Too many requests. Try again in ${context.after}.`,
    }),
  });

  scope.get(
    "/me/stamps",
    {
      schema: {
        summary: "The milestones you've reached, newest first",
        tags: ["stamps"],
        response: { 200: StampsResponse },
      },
      config: {
        rateLimit: { max: STAMP_READS, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      // Only ever the session's own user, so no one else's stamps can be asked for
      const { user } = request.current as CurrentSession;
      const stored = await deps.stamps.list(user.id);
      return {
        stamps: stored.map(
          (stamp): Stamp => ({
            kind: stamp.kind,
            ...(stamp.trackId !== null && { trackId: stamp.trackId }),
            ...(stamp.skillId !== null && { skillId: stamp.skillId }),
            ...(stamp.rank !== null && { rank: stamp.rank }),
            ...(stamp.weeks !== null && { weeks: stamp.weeks }),
            earnedAt: stamp.earnedAt.toISOString(),
          }),
        ),
      } satisfies StampsResponse;
    },
  );
}
