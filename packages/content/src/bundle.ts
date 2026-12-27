import Type, { type Static, type TProperties } from "typebox";
import { MatchingCard, OrderingCard, PickOneCard, PromptCard } from "./card.ts";
import { Certification } from "./certification.ts";
import { ChapterFile, TrackFile } from "./chapter.ts";
import { Checklist } from "./checklist.ts";
import {
  ClassSignature,
  ExerciseFile,
  FunctionSignature,
  TestCase,
} from "./exercise.ts";
import { Fact, ID_PATTERN, TEXT_PATTERN } from "./fact.ts";
import { RubricFile } from "./rubric.ts";

const Hash = Type.String({ pattern: "^[0-9a-f]{64}$" });

const versionedFields = {
  hash: Hash,
  /** How many versions the item has had, starting at 1 */
  version: Type.Integer({ minimum: 1 }),
};

/** A hash of an item's own content, and how many versions it has had */
export type Versioned = { hash: string; version: number };

const strict = <T extends TProperties>(properties: T) =>
  Type.Object(properties, { additionalProperties: false });

const Markdown = Type.String({ minLength: 1, pattern: TEXT_PATTERN });

const {
  kind: _kind,
  signature: _signature,
  ...exerciseFields
} = ExerciseFile.properties;

export const BundleCodingExercise = strict({
  ...exerciseFields,
  statement: Markdown,
  kind: Type.Literal("coding"),
  signature: Type.Union([FunctionSignature, ClassSignature]),
  cases: Type.Array(TestCase),
  ...versionedFields,
});
export type BundleCodingExercise = Static<typeof BundleCodingExercise>;

export const BundleDesignExercise = strict({
  ...exerciseFields,
  statement: Markdown,
  kind: Type.Literal("design"),
  answer: Markdown,
  ...versionedFields,
});
export type BundleDesignExercise = Static<typeof BundleDesignExercise>;

/** An exercise as learners get it, without its reference solutions */
export const BundleExercise = Type.Union([
  BundleCodingExercise,
  BundleDesignExercise,
]);
export type BundleExercise = Static<typeof BundleExercise>;

export const BundleCard = Type.Union([
  strict({ ...PromptCard.properties, ...versionedFields }),
  strict({ ...OrderingCard.properties, ...versionedFields }),
  strict({ ...MatchingCard.properties, ...versionedFields }),
  strict({ ...PickOneCard.properties, ...versionedFields }),
]);
export type BundleCard = Static<typeof BundleCard>;

export const BundleChapter = strict({
  ...ChapterFile.properties,
  explanation: Markdown,
  cards: Type.Array(BundleCard),
  exercises: Type.Array(BundleExercise),
  ...versionedFields,
});
export type BundleChapter = Static<typeof BundleChapter>;

export const BundleRubric = strict({
  ...RubricFile.properties,
  ...versionedFields,
});
export type BundleRubric = Static<typeof BundleRubric>;

/** A dated fact as learners get it, with the category it's filed under */
export const BundleFact = strict({
  ...Fact.properties,
  category: Type.String({ pattern: ID_PATTERN, maxLength: 80 }),
});
export type BundleFact = Static<typeof BundleFact>;

export const BundleTrack = strict({
  ...TrackFile.properties,
  chapters: Type.Array(BundleChapter),
  rubrics: Type.Array(BundleRubric),
  /** Left out when the track has none */
  facts: Type.Optional(Type.Array(BundleFact)),
  /** Left out when the track lists none, so a bundle built before these still loads */
  certifications: Type.Optional(Type.Array(Certification)),
});
export type BundleTrack = Static<typeof BundleTrack>;

/**
 * Every track's content as learners get it, with one hash for caching. The
 * hash covers these tracks and nothing else, so it says nothing of a checklist.
 */
export const Bundle = strict({
  hash: Hash,
  tracks: Type.Array(BundleTrack),
});
export type Bundle = Static<typeof Bundle>;

/** A checklist with a hash and a version of its own, apart from its exercise's */
export const BuiltChecklist = strict({
  points: Checklist,
  ...versionedFields,
});
export type BuiltChecklist = Static<typeof BuiltChecklist>;

/** A design exercise as the build writes it, with the checklist only the server reads */
export const BuiltDesignExercise = strict({
  ...BundleDesignExercise.properties,
  checklist: Type.Optional(BuiltChecklist),
});
export type BuiltDesignExercise = Static<typeof BuiltDesignExercise>;

export const BuiltExercise = Type.Union([
  BundleCodingExercise,
  BuiltDesignExercise,
]);
export type BuiltExercise = Static<typeof BuiltExercise>;

export const BuiltChapter = strict({
  ...BundleChapter.properties,
  exercises: Type.Array(BuiltExercise),
});
export type BuiltChapter = Static<typeof BuiltChapter>;

export const BuiltTrack = strict({
  ...BundleTrack.properties,
  chapters: Type.Array(BuiltChapter),
});
export type BuiltTrack = Static<typeof BuiltTrack>;

/** The bundle file the build writes, which holds more than learners get, all under its hash */
export const BuiltBundle = strict({
  hash: Hash,
  tracks: Type.Array(BuiltTrack),
});
export type BuiltBundle = Static<typeof BuiltBundle>;

/** The built tracks without their checklists, which is all a learner is sent */
export function learnerTracks(tracks: BuiltTrack[]): BundleTrack[] {
  return tracks.map((track) => ({
    ...track,
    chapters: track.chapters.map((chapter) => ({
      ...chapter,
      exercises: chapter.exercises.map((exercise) => {
        if (exercise.kind !== "design") return exercise;
        const { checklist: _checklist, ...sent } = exercise;
        return sent;
      }),
    })),
  }));
}
