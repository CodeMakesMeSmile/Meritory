import rateLimit from "@fastify/rate-limit";
import {
  type ErrorResponse,
  MISTAKE_ERRORS,
  MistakeParams,
  MistakeRecallBody,
  MistakeRecallResponse,
  MistakesResponse,
  type PracticeSession,
} from "@meritory/contracts";
import {
  checkAgain,
  checkExercise,
  firstRecall,
  firstUnsolved,
} from "@meritory/learning";
import type { CardChecks, MistakeStore, StoredMistake } from "@meritory/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  type ChapterKey,
  type ExerciseKey,
  findCard,
  findChapter,
  findExercise,
  type ServedChapter,
  type ServedExercise,
} from "./content.ts";
import type { CurrentSession } from "./session.ts";
import type { View } from "./view.ts";

export interface MistakeDependencies {
  store: MistakeStore;
  chapters: ServedChapter[];
  /** The server's clock, which tests replace */
  now: () => Date;
  /** The learner's own calendar day, as YYYY-MM-DD */
  today: (userId: string) => Promise<string>;
}

interface MistakeRouteDependencies extends MistakeDependencies {
  /** The learner's own calendar day at a time, as YYYY-MM-DD */
  dayOf: (userId: string, at: Date) => Promise<string>;
}

/** Requests each user may make in a minute */
export const MISTAKE_LIMITS = { reads: 60, recalls: 60 } as const;

type Solved = ReadonlyMap<string, ReadonlySet<string>>;

/** What a mistake is about: an exercise, or a card missed on 3 days */
interface Missed extends ChapterKey {
  exerciseId?: string | null;
  cardId?: string | null;
}

/** The exercises on a card's skill, in the chapter's order, which could check its mistake */
export const cardChecks =
  (chapters: ServedChapter[]): CardChecks =>
  (key) => {
    const chapter = findChapter(chapters, key);
    const served = new Set(chapter?.exercises?.map(({ id }) => id));
    const skill = chapter?.skills?.find(({ cards }) =>
      cards.includes(key.cardId),
    );
    return skill?.exercises.filter((id) => served.has(id)) ?? [];
  };

/** The missed exercise's title or the card's question, while the content still has it */
export function missedTitle(
  chapters: ServedChapter[],
  { trackId, chapterId, exerciseId, cardId }: Missed,
): string | undefined {
  if (cardId) return findCard(chapters, { trackId, chapterId, cardId })?.title;
  return exerciseId
    ? findExercise(chapters, { trackId, chapterId, exerciseId })?.title
    : undefined;
}

/** The exercise that would check a miss, or nothing once all are solved */
function checkOf(
  chapters: ServedChapter[],
  missed: Missed,
  solved: Solved,
  taken?: ReadonlySet<string>,
): ServedExercise | undefined {
  const { exercises = [], skills = [] } = findChapter(chapters, missed) ?? {};
  const inTrack = solved.get(missed.trackId) ?? new Set();
  if (missed.cardId) {
    const id = firstUnsolved(
      cardChecks(chapters)({ ...missed, cardId: missed.cardId }),
      inTrack,
      taken,
    );
    return exercises.find((e) => e.id === id);
  }
  const exercise = exercises.find(({ id }) => id === missed.exerciseId);
  if (!exercise) return undefined;
  const sharing = new Set(
    skills
      .map((skill) => skill.exercises)
      .filter((ids) => ids.includes(exercise.id))
      .flat(),
  );
  const id = checkExercise(
    {
      id: exercise.id,
      sibling: exercises.find((e) => e.id === exercise.sibling)?.id ?? null,
      related: exercises.map((e) => e.id).filter((e) => sharing.has(e)),
    },
    inTrack,
    taken,
  );
  return exercises.find((e) => e.id === id);
}

export interface DueMistakeCheck {
  mistake: StoredMistake;
  exercise: ServedExercise;
}

/** The exercise for each transfer check that's due, one for each mistake where there are enough */
function checksDue(
  chapters: ServedChapter[],
  open: StoredMistake[],
  solved: Solved,
  today: string,
): DueMistakeCheck[] {
  const taken = new Map<string, Set<string>>();
  return open.flatMap((mistake) => {
    if (mistake.step !== "check" || mistake.dueOn > today) return [];
    const inTrack = taken.get(mistake.trackId) ?? new Set();
    const exercise = checkOf(chapters, mistake, solved, inTrack);
    if (!exercise) return [];
    taken.set(mistake.trackId, inTrack.add(exercise.id));
    return [{ mistake, exercise }];
  });
}

/** Whether nothing unsolved is left to check a mistake that's waiting on its check */
const isUncheckable = (
  chapters: ServedChapter[],
  mistake: StoredMistake,
  solved: Solved,
) => mistake.step === "check" && !checkOf(chapters, mistake, solved);

/** The learner's transfer checks for mistakes, due on or before today */
export async function dueMistakeChecks(
  store: MistakeStore,
  chapters: ServedChapter[],
  userId: string,
  today: string,
): Promise<DueMistakeCheck[]> {
  const open = await store.open(userId);
  if (!open.some(({ step, dueOn }) => step === "check" && dueOn <= today)) {
    return [];
  }
  return checksDue(chapters, open, await store.solved(userId), today);
}

/** Mistakes waiting on a check that solving this exercise leaves with nothing to check them */
export async function leftUncheckable(
  store: MistakeStore,
  chapters: ServedChapter[],
  userId: string,
  { trackId, exerciseId }: ExerciseKey,
): Promise<string[]> {
  // One whose exercise or card left the content stays, in case it comes back
  const waiting = (await store.open(userId)).filter(
    (mistake) =>
      mistake.step === "check" &&
      mistake.trackId === trackId &&
      missedTitle(chapters, mistake) !== undefined,
  );
  if (waiting.length === 0) return [];
  const solved = await store.solved(userId);
  const now = new Map([
    [trackId, new Set([...(solved.get(trackId) ?? []), exerciseId])],
  ]);
  return waiting
    .filter((mistake) => isUncheckable(chapters, mistake, now))
    .map(({ id }) => id);
}

/** What missing a session would set, worked out before it's saved so the Debrief can say it */
export async function setByMiss(
  store: MistakeStore,
  chapters: ServedChapter[],
  userId: string,
  session: ExerciseKey & { mistakeId: string | null },
  open: StoredMistake[],
  today: string,
): Promise<NonNullable<PracticeSession["ifMissed"]>> {
  const checking = open.find(
    ({ id, step }) => id === session.mistakeId && step === "check",
  );
  const solved = await store.solved(userId);
  return {
    recallOn: firstRecall(today).dueOn,
    check: checkOf(chapters, checking ?? session, solved) !== undefined,
    checkAgainOn: checking ? checkAgain(today).dueOn : null,
  };
}

function refuse(reply: FastifyReply, status: number, body: ErrorResponse) {
  return reply.code(status).send(body);
}

/** Open mistakes that can still be worked, with the step each one is on */
export async function openMistakes(
  { store, chapters, now, today }: MistakeDependencies,
  userId: string,
): Promise<MistakesResponse> {
  const [day, open, solved] = await Promise.all([
    today(userId),
    store.open(userId),
    store.solved(userId),
  ]);
  const at = now();
  const checks = checksDue(chapters, open, solved, day);
  return {
    // One that lost its exercises or card to a content change can't be worked, so it's left out
    mistakes: open.flatMap((mistake) => {
      const { trackId, chapterId, exerciseId, cardId } = mistake;
      const named = (exercise: ServedExercise) => ({
        trackId,
        chapterId,
        exerciseId: exercise.id,
        title: exercise.title,
      });
      const title = missedTitle(chapters, mistake);
      if (title === undefined || isUncheckable(chapters, mistake, solved)) {
        return [];
      }
      const exerciseOf = (id: string | null) =>
        id
          ? findExercise(chapters, { trackId, chapterId, exerciseId: id })
          : undefined;
      const written =
        exerciseOf(mistake.lineExerciseId) ?? exerciseOf(exerciseId);
      // A card's recalls are its answers in Recall until a missed check gives it a line
      const inRecall = mistake.lineExerciseId === null;
      if (!inRecall && !written) return [];
      const cardDue =
        !inRecall ||
        mistake.step === "check" ||
        (mistake.cardDueAt !== null && mistake.cardDueAt <= at);
      const check = checks.find((due) => due.mistake.id === mistake.id);
      return [
        {
          id: mistake.id,
          trackId,
          chapterId,
          exerciseId,
          cardId,
          title,
          missedOn: mistake.missedOn,
          cause: mistake.cause,
          line: mistake.line,
          lineFor: written && !inRecall ? named(written) : null,
          recall1On: mistake.recall1On,
          recall2On: mistake.recall2On,
          step: mistake.step,
          dueOn: mistake.dueOn,
          due: mistake.dueOn <= day && cardDue,
          check: check ? named(check.exercise) : null,
        },
      ];
    }),
  } satisfies MistakesResponse;
}

const perMinute = (max: number, groupId: string) => ({
  rateLimit: { max, timeWindow: "1 minute", groupId },
});

export async function registerMistakeRoutes(
  scope: FastifyInstance,
  view: View<MistakeRouteDependencies>,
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
    "/mistakes",
    {
      schema: {
        summary: "Your open mistakes, with the step each one is on",
        tags: ["mistakes"],
        response: { 200: MistakesResponse },
      },
      config: perMinute(MISTAKE_LIMITS.reads, "mistake-reads"),
    },
    async (request) => {
      const deps = view(request);
      const { user } = request.current as CurrentSession;
      return openMistakes(deps, user.id);
    },
  );

  scope.post<{ Params: MistakeParams; Body: MistakeRecallBody }>(
    "/mistakes/:id/recalls",
    {
      bodyLimit: 1024,
      schema: {
        summary:
          "Save how a recall went. A retry with the same id is stored once.",
        tags: ["mistakes"],
        params: MistakeParams,
        body: MistakeRecallBody,
        response: { 200: MistakeRecallResponse },
      },
      config: perMinute(MISTAKE_LIMITS.recalls, "mistake-recalls"),
    },
    async (request, reply) => {
      const deps = view(request);
      const { store, chapters, dayOf } = deps;
      const { user } = request.current as CurrentSession;
      const { id, step, rating, answeredAt } = request.body;
      const now = deps.now();
      const claimed = answeredAt === undefined ? now : new Date(answeredAt);
      if (Number.isNaN(claimed.getTime())) {
        return refuse(reply, 400, {
          code: "validation_failed",
          message: "body/answeredAt must be a real date and time",
        });
      }
      const recalled = rating === "got-it";
      const [day, open, solved] = await Promise.all([
        // A phone's clock can run fast, and no answer is from the future
        dayOf(user.id, new Date(Math.min(claimed.getTime(), now.getTime()))),
        store.open(user.id),
        store.solved(user.id),
      ]);
      const mistake = open.find((one) => one.id === request.params.id);
      const result = await store.recall(
        user.id,
        request.params.id,
        { id, step, recalled },
        day,
        now,
        // One whose lessons left the content stays open, in case they come back
        mistake !== undefined &&
          (missedTitle(chapters, mistake) === undefined ||
            checkOf(chapters, mistake, solved) !== undefined),
      );
      switch (result.kind) {
        case "saved":
          return { next: result.next } satisfies MistakeRecallResponse;
        case "not_due":
          return refuse(reply, 409, {
            code: MISTAKE_ERRORS.notDue,
            message: "That recall isn't due. Open Mistakes to see what is.",
          });
        case "id_reused":
          return refuse(reply, 422, {
            code: MISTAKE_ERRORS.idReused,
            message: "That recall id was already used for a different answer.",
          });
        default:
          return refuse(reply, 404, {
            code: MISTAKE_ERRORS.gone,
            message: "That mistake doesn't exist.",
          });
      }
    },
  );
}
