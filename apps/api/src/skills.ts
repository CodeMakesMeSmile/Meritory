import rateLimit from "@fastify/rate-limit";
import {
  type ErrorResponse,
  type SkillPass,
  SkillsResponse,
  TrackParams,
} from "@meritory/contracts";
import { cardHistories, recallDate, skillStanding } from "@meritory/learning";
import type {
  FinishedPractice,
  PracticeStore,
  RecallStore,
} from "@meritory/server";
import type { FastifyInstance } from "fastify";
import type { ServedChapter } from "./content.ts";
import type { CurrentSession } from "./session.ts";
import type { View } from "./view.ts";

export interface SkillsDependencies {
  practice: PracticeStore;
  recall: RecallStore;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
}

/** Answers kept in memory, so a learner's whole history isn't read again for an unchanged page */
const KEPT_ANSWERS = 200;

/** Reads each user may make in a minute */
export const SKILLS_READS = 60;

const keyOf = (chapterId: string, id: string) => `${chapterId}/${id}`;

/** How a finished session counts toward its skills, or null when it isn't a pass */
function passOf(session: FinishedPractice): SkillPass["as"] | null {
  if (!session.passed) return null;
  if (session.mode === "rehearsal") return "rehearsal";
  // A coding Debrief can pass with a test or two still failing
  if (session.kind === "coding" && !session.testsPassed) return null;
  if (session.lookedUp !== false) return null;
  return session.transferCheck ? "transfer-check" : "practice";
}

/**
 * Each skill's level in a track, which the skill map and Today both read, so
 * they never disagree. The last answer for each learner and track is reused
 * until their history changes.
 */
export function createSkillLevels(deps: SkillsDependencies) {
  const worked = new Map<string, { stamp: string; body: SkillsResponse }>();
  return async function skillLevels(
    userId: string,
    trackId: string,
  ): Promise<SkillsResponse> {
    const chapters = deps.chapters.filter((c) => c.trackId === trackId);
    const [{ learner, timeZone }, reviewed, finishes] = await Promise.all([
      deps.recall.settings(userId),
      deps.recall.answersStamp(userId, trackId),
      deps.practice.finishedStamp(userId, trackId),
    ]);
    const dayOf = (time: Date) =>
      recallDate(time, timeZone, learner.dayStartsAt);
    const today = dayOf(deps.now());
    // Everything the levels come from, so the same stamp means the same answer
    const stamp = [
      today,
      timeZone,
      learner.dayStartsAt,
      reviewed,
      finishes,
    ].join("|");
    const key = `${userId}/${trackId}`;
    const kept = worked.get(key);
    if (kept?.stamp === stamp) return kept.body;
    const [answers, finished] = await Promise.all([
      deps.recall.answers(userId, trackId),
      deps.practice.finishedIn(userId, trackId),
    ]);
    const histories = cardHistories(
      answers.map((answer) => ({
        ...answer,
        card: keyOf(answer.chapterId, answer.cardId),
      })),
      timeZone,
      learner.dayStartsAt,
    );

    const practised = new Set<string>();
    const passes = new Map<string, SkillPass[]>();
    for (const session of finished) {
      const key = keyOf(session.chapterId, session.exerciseId);
      if (session.mode === "practice") practised.add(key);
      const as = passOf(session);
      const earlier = passes.get(key) ?? [];
      // Newest first, so the first of each sort is the latest
      if (!as || earlier.some((pass) => pass.as === as)) continue;
      passes.set(key, [
        ...earlier,
        {
          exerciseId: session.exerciseId,
          as,
          scoredBy: session.kind === "coding" ? "tests" : "self",
          passedOn: dayOf(session.finishedAt),
        },
      ]);
    }

    const body = {
      skills: chapters.flatMap(({ chapterId, skills = [] }) =>
        skills.map((skill) => {
          const exercises = skill.exercises.map((id) => keyOf(chapterId, id));
          const passed = exercises
            .flatMap((key) => passes.get(key) ?? [])
            .sort((a, b) => b.passedOn.localeCompare(a.passedOn));
          const standing = skillStanding(
            {
              cards: skill.cards.map((id) =>
                histories.get(keyOf(chapterId, id)),
              ),
              hasExercise: exercises.length > 0,
              practised: exercises.some((key) => practised.has(key)),
              passed: passed.some((pass) => pass.as !== "rehearsal"),
            },
            today,
            dayOf,
          );
          return {
            chapterId,
            skillId: skill.id,
            ...standing,
            recallOnly: exercises.length === 0,
            passes: passed,
          };
        }),
      ),
    } satisfies SkillsResponse;
    // The oldest goes first, since a Map keeps the order things were added in
    worked.delete(key);
    if (worked.size >= KEPT_ANSWERS) {
      const oldest = worked.keys().next();
      if (!oldest.done) worked.delete(oldest.value);
    }
    worked.set(key, { stamp, body });
    return body;
  };
}

export type SkillLevels = ReturnType<typeof createSkillLevels>;

export async function registerSkillsRoutes(
  scope: FastifyInstance,
  view: View<Pick<SkillsDependencies, "chapters"> & { levels: SkillLevels }>,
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

  scope.get<{ Params: TrackParams }>(
    "/tracks/:trackId/skills",
    {
      schema: {
        summary: "Your level in each of a track's skills, with the evidence",
        tags: ["skills"],
        params: TrackParams,
        response: { 200: SkillsResponse },
      },
      config: {
        rateLimit: { max: SKILLS_READS, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      const { trackId } = request.params;
      if (!deps.chapters.some((c) => c.trackId === trackId)) {
        return reply.code(404).send({
          code: "not_found",
          message: "That track doesn't exist.",
        } satisfies ErrorResponse);
      }
      return deps.levels(user.id, trackId);
    },
  );
}
