import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  BuiltBundle,
  briefStanding,
  type ChecklistPoint,
  canonicalJson,
  certificationProblems,
  dueOn,
  learnerTracks,
  todayUtc,
} from "@meritory/content";
import { markdownText } from "@meritory/content/markdown";
import { ContentResponse } from "@meritory/contracts";
import type { FastifyInstance } from "fastify";
import Type from "typebox";
import Value from "typebox/value";
import type { View } from "./view.ts";

/** A coding exercise's signature and cases, which the code runner checks against */
export interface ServedCoding {
  id: string;
  signature: Record<string, unknown>;
  cases: unknown[];
}

/** What a good answer to a design exercise covers, which is never sent to learners */
export interface ServedChecklist {
  /** The exercise's id */
  id: string;
  /** The checklist's own version, which says which points an answer was scored against */
  version: number;
  points: ChecklistPoint[];
}

/** What a practice session fixes when it starts, and the rubric its scores are checked against */
export interface ServedExercise {
  id: string;
  title: string;
  kind: "coding" | "design";
  difficulty: "easy" | "medium" | "hard";
  /** The paired exercise in the same chapter, tried a few days later */
  sibling: string;
  version: number;
  requires: string[];
  rubric: {
    id: string;
    version: number;
    criteria: { id: string; name: string; scoredBy: string }[];
    pass: { total: number; lowest: number };
  };
  /** Set when the answer is a decision record against a brief */
  brief?: ServedBrief;
}

/** What checking a decision record and pausing its brief needs */
export interface ServedBrief extends ServedFacts {
  patterns: { id: string }[];
}

/** Whether a brief is off for now, because one of its facts is due for a recheck */
export const briefPaused = factsPaused;

/** A skill with the cards and exercises its level comes from */
export interface ServedSkill {
  id: string;
  /** Left out by tests that don't need it */
  name?: string;
  cards: string[];
  exercises: string[];
}

/** A card, with its question as plain words to name its mistake */
export interface ServedCard {
  id: string;
  version: number;
  title: string;
  /** Set when the card leans on dated facts, and left out of recall while one is due */
  facts?: ServedFacts;
}

/** The facts something leans on, and those facts as the track has them */
export interface ServedFacts {
  /** The ids it lists */
  facts: string[];
  /** Those facts in the track, which may be fewer */
  known: { id: string; checkedOn: string }[];
}

/** Whether one of the facts is due for a recheck, or gone from the track */
export function factsPaused(served: ServedFacts, now: Date): boolean {
  return briefStanding(served, served.known, todayUtc(now)).paused;
}

/** The UTC day the first of its facts is due for a recheck, or null when it leans on none */
export function pausesOn(served: ServedFacts): string | null {
  return served.known.map((fact) => dueOn(fact.checkedOn)).sort()[0] ?? null;
}

/** A chapter's cards, which recall needs to start and check reviews */
export interface ServedChapter {
  trackId: string;
  /** Left out by tests that don't need it */
  trackTitle?: string;
  chapterId: string;
  /** Chapters in the same track whose problems look alike */
  confusedWith?: string[];
  /** Chapters in the same track to finish first */
  prerequisites?: string[];
  cards: ServedCard[];
  coding?: ServedCoding[];
  /** One for each design exercise that has a checklist */
  checklists?: ServedChecklist[];
  exercises?: ServedExercise[];
  skills?: ServedSkill[];
}

export interface ChapterKey {
  trackId: string;
  chapterId: string;
}

export interface ExerciseKey extends ChapterKey {
  exerciseId: string;
}

export interface CardKey extends ChapterKey {
  cardId: string;
}

export function findCard(
  chapters: ServedChapter[],
  key: CardKey,
): ServedCard | undefined {
  return findChapter(chapters, key)?.cards.find((c) => c.id === key.cardId);
}

export function findChapter(
  chapters: ServedChapter[],
  key: ChapterKey,
): ServedChapter | undefined {
  return chapters.find(
    (c) => c.trackId === key.trackId && c.chapterId === key.chapterId,
  );
}

export function findExercise(
  chapters: ServedChapter[],
  key: ExerciseKey,
): ServedExercise | undefined {
  return findChapter(chapters, key)?.exercises?.find(
    (e) => e.id === key.exerciseId,
  );
}

/** The built bundle, with what learners get kept as the exact text that's sent */
export interface ServedContent {
  /** A hash of the tracks as they're sent, which is also the ETag */
  hash: string;
  /** The bundle without its checklists */
  text: string;
  /** Every chapter, in the bundle's own order */
  chapters: ServedChapter[];
}

// One list for a track, shared by everything in it that leans on facts
const known = new WeakMap<object, ServedFacts["known"]>();

function knownFacts(
  track: BuiltBundle["tracks"][number],
): ServedFacts["known"] {
  let list = known.get(track);
  if (!list) {
    list = (track.facts ?? []).map(({ id, checkedOn }) => ({ id, checkedOn }));
    known.set(track, list);
  }
  return list;
}

export function indexContent(
  bundle: Pick<BuiltBundle, "tracks">,
): ServedChapter[] {
  return bundle.tracks.flatMap((track) =>
    track.chapters.map((chapter) => ({
      trackId: track.id,
      trackTitle: track.title,
      chapterId: chapter.id,
      confusedWith: chapter.confusedWith ?? [],
      prerequisites: chapter.prerequisites ?? [],
      cards: chapter.cards.map((card) => ({
        id: card.id,
        version: card.version,
        title: markdownText(card.prompt),
        ...(card.facts
          ? { facts: { facts: card.facts, known: knownFacts(track) } }
          : {}),
      })),
      coding: chapter.exercises.flatMap((exercise) =>
        exercise.kind === "coding"
          ? [
              {
                id: exercise.id,
                signature: exercise.signature as Record<string, unknown>,
                cases: exercise.cases,
              },
            ]
          : [],
      ),
      checklists: chapter.exercises.flatMap((exercise) =>
        exercise.kind === "design" && exercise.checklist
          ? [
              {
                id: exercise.id,
                version: exercise.checklist.version,
                points: exercise.checklist.points,
              },
            ]
          : [],
      ),
      skills: chapter.skills.map(({ id, name }) => ({
        id,
        name,
        cards: chapter.cards
          .filter((card) => card.skill === id)
          .map((card) => card.id),
        exercises: chapter.exercises
          .filter((exercise) => exercise.skills.includes(id))
          .map((exercise) => exercise.id),
      })),
      exercises: chapter.exercises.flatMap((exercise) => {
        const rubric = track.rubrics.find((r) => r.id === exercise.rubric);
        if (!rubric) return [];
        return [
          {
            id: exercise.id,
            title: exercise.title,
            kind: exercise.kind,
            difficulty: exercise.difficulty,
            sibling: exercise.sibling,
            version: exercise.version,
            requires: exercise.requires ?? [],
            ...(exercise.brief
              ? {
                  brief: {
                    patterns: exercise.brief.patterns.map(({ id }) => ({ id })),
                    facts: exercise.brief.facts,
                    known: knownFacts(track),
                  },
                }
              : {}),
            rubric: {
              id: rubric.id,
              version: rubric.version,
              criteria: rubric.criteria.map(({ id, name, scoredBy }) => ({
                id,
                name,
                scoredBy,
              })),
              pass: rubric.pass,
            },
          },
        ];
      }),
    })),
  );
}

/** The hash the build makes of a bundle's tracks */
const tracksHash = (tracks: unknown) =>
  createHash("sha256").update(canonicalJson(tracks)).digest("hex");

/**
 * What the API works from, given a built bundle. Checklists stay in the index
 * for the server and are left out of the text, which is all `/v1/content` sends.
 * The hash sent is made from the sent tracks, so it can't show a checklist changed.
 */
export function serveContent(bundle: BuiltBundle): ServedContent {
  const tracks = learnerTracks(bundle.tracks);
  const sent = { hash: tracksHash(tracks), tracks };
  // The sent schema refuses unknown fields, so nothing built for the server alone gets out
  if (!Value.Check(ContentResponse, sent)) {
    throw new Error(
      "The content bundle holds a field that learners aren't sent, and it wasn't removed.",
    );
  }
  return {
    hash: sent.hash,
    // Canonical JSON, as the build writes it, so a bundle with no checklist is sent as built
    text: `${canonicalJson(sent)}\n`,
    chapters: indexContent(bundle),
  };
}

const REBUILD = "Build it again with pnpm content:build.";

/** How many schema errors to print, since one bad item can cause many */
const SHOWN_ERRORS = 5;

/** Reads the built bundle and refuses one that's missing, malformed, or edited */
export async function loadContent(file: string): Promise<ServedContent> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        `No content bundle at ${file}. Build it with pnpm content:build.`,
      );
    }
    throw error;
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `The content bundle at ${file} isn't valid JSON. ${REBUILD}`,
    );
  }

  if (!Value.Check(BuiltBundle, data)) {
    const errors = [...Value.Errors(BuiltBundle, data)]
      .slice(0, SHOWN_ERRORS)
      .map((error) => `  ${error.instancePath || "/"} ${error.message}`);
    throw new Error(
      `The content bundle at ${file} doesn't fit its schema. ${REBUILD}\n${errors.join("\n")}`,
    );
  }

  // The build's own check of each link and name, which the schema can't make
  const refused = data.tracks.flatMap((track, at) =>
    (track.certifications ?? []).flatMap((entry, index) =>
      certificationProblems(entry).map(
        ({ field, message }) =>
          `  /tracks/${at}/certifications/${index}/${field} ${message}`,
      ),
    ),
  );
  if (refused.length > 0) {
    throw new Error(
      `The content bundle at ${file} doesn't fit its schema. ${REBUILD}\n${refused.slice(0, SHOWN_ERRORS).join("\n")}`,
    );
  }

  // Checked against the build's own hash, which covers the checklists too
  if (tracksHash(data.tracks) !== data.hash) {
    throw new Error(
      `The content bundle at ${file} doesn't match its hash. ${REBUILD}`,
    );
  }
  return serveContent(data);
}

const ENTITY_TAG = /(?:W\/)?"([^"]*)"/g;

/** Whether If-None-Match names this tag, by weak comparison as RFC 9110 asks */
export function ifNoneMatchHits(
  header: string | string[] | undefined,
  tag: string,
): boolean {
  if (header === undefined) return false;
  const value = Array.isArray(header) ? header.join(",") : header;
  if (value.trim() === "*") return true;
  for (const match of value.matchAll(ENTITY_TAG)) {
    if (match[1] === tag) return true;
  }
  return false;
}

/** Only for the signed-in scope, since the curriculum isn't public */
export function registerContentRoutes(
  scope: FastifyInstance,
  view: View<ServedContent>,
) {
  scope.get(
    "/content",
    {
      schema: {
        summary:
          "Every track's chapters, cards, exercises, rubrics, and certifications. Where lessons are for approved accounts, the others get the sample track.",
        tags: ["content"],
        response: {
          200: ContentResponse,
          304: Type.Null({ description: "Unchanged since that ETag" }),
        },
      },
    },
    async (request, reply) => {
      const content = view(request);
      reply
        .header("etag", `"${content.hash}"`)
        .header("cache-control", "private, no-cache");
      if (ifNoneMatchHits(request.headers["if-none-match"], content.hash)) {
        return reply.code(304).send();
      }
      // Strings are sent unmodified, so the text is never serialized again
      return reply.type("application/json; charset=utf-8").send(content.text);
    },
  );
}
