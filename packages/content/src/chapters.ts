import path from "node:path";
import type { Card } from "./card.ts";
import { checkChapterCards, loadCards, longAnswerWarnings } from "./cards.ts";
import {
  type LoadedCertification,
  loadTrackCertifications,
} from "./certifications.ts";
import { ChapterFile, TrackFile } from "./chapter.ts";
import {
  type LoadedExercise,
  loadExercises,
  type TrackIds,
} from "./exercises.ts";
import { checkExplanation } from "./explanation.ts";
import { loadTrackFacts } from "./load.ts";
import { todayUtc } from "./recheck.ts";
import { type LoadedRubric, loadRubrics } from "./rubrics.ts";
import {
  type Problem,
  readText,
  readYamlFile,
  subfolders,
} from "./yaml-file.ts";

/** A chapter with its explanation, its cards, and where it's written */
export type LoadedChapter = ChapterFile & {
  track: string;
  explanation: string;
  cards: Card[];
  exercises: LoadedExercise[];
  file: string;
};

export type TrackChapters = {
  track: TrackFile | undefined;
  chapters: LoadedChapter[];
  rubrics: LoadedRubric[];
  /** Every entry in the file, including those past their recheck date */
  certifications: LoadedCertification[];
  problems: Problem[];
  /** Worth fixing, but they don't stop the build */
  warnings: Problem[];
  /** Skills no exercise names, which the build treats as problems */
  unpracticed: Problem[];
};

/**
 * Reads a track's `track.yaml`, its `rubrics/`, its `certifications.yaml`,
 * and every folder in `chapters/`, with each chapter's explanation, cards,
 * and exercises, and reports each problem with its file and line. A track
 * with no chapters folder has no chapters.
 */
export async function loadTrackChapters(
  trackDir: string,
  today: string = todayUtc(),
): Promise<TrackChapters> {
  const problems: Problem[] = [];
  const warnings: Problem[] = [];
  const unpracticed: Problem[] = [];
  const chapters: LoadedChapter[] = [];
  const chaptersDir = path.join(trackDir, "chapters");
  const folders = await subfolders(chaptersDir);

  const trackFile = path.join(trackDir, "track.yaml");
  const trackRead = await readYamlFile<TrackFile>(
    TrackFile,
    trackFile,
    problems,
  );
  if (!trackRead && folders.length > 0) {
    problems.push({
      file: trackFile,
      line: null,
      message: "is missing, so the chapters have no track",
    });
  }
  const track = trackRead?.value;
  if (trackRead && track && track.id !== path.basename(trackDir)) {
    problems.push({
      file: trackFile,
      line: trackRead.parsed.lineAt("/id"),
      message: `id ${track.id} must match its folder name, ${path.basename(trackDir)}`,
    });
  }

  const rubrics = await loadRubrics(trackDir, problems);
  // Its track file and rubrics are still checked, but it's left out of the bundle
  if (folders.length === 0) {
    const listed = await loadTrackCertifications(trackDir, {
      today,
      skills: new Set(),
    });
    problems.push(...listed.problems);
    return {
      track: undefined,
      chapters,
      rubrics: [],
      certifications: [],
      problems,
      warnings,
      unpracticed,
    };
  }
  const lines = new Map<string, (pointer: string) => number | null>();
  const cardChapter = new Map<string, string>();
  // The facts' own problems are reported where the facts are loaded
  const { facts } = await loadTrackFacts(trackDir);
  const ids: TrackIds = {
    exercises: new Map(),
    cases: new Map(),
    facts: new Set(facts.map((fact) => fact.id)),
  };
  for (const folder of folders) {
    const dir = path.join(chaptersDir, folder);
    const file = path.join(dir, "chapter.yaml");
    const read = await readYamlFile<ChapterFile>(ChapterFile, file, problems);
    if (!read) {
      problems.push({ file, line: null, message: "is missing" });
      continue;
    }

    const explanationFile = path.join(dir, "explanation.md");
    const explanation = await readText(explanationFile);
    if (explanation === undefined) {
      problems.push({
        file: explanationFile,
        line: null,
        message: "is missing",
      });
    } else {
      checkExplanation(explanationFile, explanation, problems);
    }

    const cardsFile = path.join(dir, "cards.yaml");
    const cards = await loadCards(cardsFile, problems);
    if (!cards) {
      problems.push({ file: cardsFile, line: null, message: "is missing" });
    }

    const chapter = read.value;
    if (!chapter) continue;
    if (chapter.id !== folder) {
      problems.push({
        file,
        line: read.parsed.lineAt("/id"),
        message: `id ${chapter.id} must match its folder name, ${folder}`,
      });
    }
    if (cards) {
      checkChapterCards(cardsFile, chapter, cards, problems);
      warnings.push(...longAnswerWarnings(cardsFile, cards));
      for (const { card, index } of cards.cards) {
        const listed = new Set<string>();
        (card.facts ?? []).forEach((fact, at) => {
          const line = cards.lineAt(`/${index}/facts/${at}`);
          if (listed.has(fact)) {
            problems.push({
              file: cardsFile,
              line,
              message: `fact ${fact} is listed twice`,
            });
          } else if (!ids.facts?.has(fact)) {
            problems.push({
              file: cardsFile,
              line,
              message: `fact ${fact} is not in this track's facts`,
            });
          }
          listed.add(fact);
        });
        const owner = cardChapter.get(card.id);
        if (owner !== undefined) {
          problems.push({
            file: cardsFile,
            line: cards.lineAt(`/${index}/id`),
            message: `card ${card.id} is also in ${owner}`,
          });
        } else {
          cardChapter.set(card.id, chapter.id);
        }
      }
    }
    const exercises = await loadExercises(dir, chapter, rubrics, ids, problems);
    const practiced = new Set(exercises.flatMap((exercise) => exercise.skills));
    chapter.skills.forEach((skill, index) => {
      if (!practiced.has(skill.id)) {
        unpracticed.push({
          file,
          line: read.parsed.lineAt(`/skills/${index}/id`),
          message: `skill ${skill.id} has no exercise`,
        });
      }
    });
    lines.set(file, read.parsed.lineAt);
    chapters.push({
      ...chapter,
      track: track?.id ?? path.basename(trackDir),
      explanation: explanation ?? "",
      cards: cards?.cards.map(({ card }) => card) ?? [],
      exercises,
      file,
    });
  }

  checkAcrossChapters(chapters, lines, problems);
  chapters.sort((a, b) => a.order - b.order);
  const loaded = [...rubrics.values()].filter((rubric) => rubric !== undefined);
  const listed = await loadTrackCertifications(trackDir, {
    today,
    // A chapter that didn't load would make its skills look unknown
    skills:
      chapters.length === folders.length
        ? new Set(
            chapters.flatMap((chapter) =>
              chapter.skills.map((skill) => skill.id),
            ),
          )
        : undefined,
  });
  problems.push(...listed.problems);
  return {
    track,
    chapters,
    rubrics: loaded,
    certifications: listed.certifications,
    problems,
    warnings,
    unpracticed,
  };
}

function checkAcrossChapters(
  chapters: LoadedChapter[],
  lines: Map<string, (pointer: string) => number | null>,
  problems: Problem[],
) {
  const at = (chapter: LoadedChapter, pointer: string) =>
    lines.get(chapter.file)?.(pointer) ?? null;
  const byId = new Map<string, LoadedChapter>();
  const byOrder = new Map<number, LoadedChapter>();
  const skillChapter = new Map<string, string>();

  for (const chapter of chapters) {
    const sameId = byId.get(chapter.id);
    if (sameId) {
      problems.push({
        file: chapter.file,
        line: at(chapter, "/id"),
        message: `chapter ${chapter.id} is used by another chapter`,
      });
    } else {
      byId.set(chapter.id, chapter);
    }

    const sameOrder = byOrder.get(chapter.order);
    if (sameOrder) {
      problems.push({
        file: chapter.file,
        line: at(chapter, "/order"),
        message: `order ${chapter.order} is also used by ${sameOrder.id}`,
      });
    } else {
      byOrder.set(chapter.order, chapter);
    }

    chapter.skills.forEach((skill, index) => {
      const owner = skillChapter.get(skill.id);
      if (owner !== undefined) {
        problems.push({
          file: chapter.file,
          line: at(chapter, `/skills/${index}/id`),
          message: `skill ${skill.id} is also in ${owner}`,
        });
      } else {
        skillChapter.set(skill.id, chapter.id);
      }
    });
  }

  for (const chapter of chapters) {
    (chapter.prerequisites ?? []).forEach((id, index) => {
      const line = at(chapter, `/prerequisites/${index}`);
      if (id === chapter.id) {
        problems.push({
          file: chapter.file,
          line,
          message: "a chapter can't be its own prerequisite",
        });
      } else if (!byId.has(id)) {
        problems.push({
          file: chapter.file,
          line,
          message: `prerequisite ${id} is not a chapter in this track`,
        });
      }
    });
  }

  for (const chapter of chapters) {
    const seen = new Set<string>();
    (chapter.confusedWith ?? []).forEach((id, index) => {
      const line = at(chapter, `/confusedWith/${index}`);
      const other = byId.get(id);
      if (seen.has(id)) {
        problems.push({
          file: chapter.file,
          line,
          message: `${id} is listed twice in confusedWith`,
        });
      } else if (id === chapter.id) {
        problems.push({
          file: chapter.file,
          line,
          message: "a chapter can't be confused with itself",
        });
      } else if (!other) {
        problems.push({
          file: chapter.file,
          line,
          message: `confusedWith ${id} is not a chapter in this track`,
        });
      } else if (!(other.confusedWith ?? []).includes(chapter.id)) {
        problems.push({
          file: chapter.file,
          line,
          message: `${id} doesn't list ${chapter.id} back, so add it to the confusedWith in ${id}`,
        });
      }
      seen.add(id);
    });
  }

  for (const chapter of chapters) {
    const loop = findLoop(chapter.id, byId);
    // Reported once, by the chapter that sorts first in the loop
    if (loop && loop[0] === [...loop].sort()[0]) {
      problems.push({
        file: chapter.file,
        line: at(chapter, "/prerequisites"),
        message: `prerequisites go in a circle: ${[...loop, loop[0]].join(" -> ")}`,
      });
    }
  }
}

// Follows prerequisites from one chapter and returns the loop it's part of
function findLoop(
  start: string,
  byId: Map<string, LoadedChapter>,
): string[] | undefined {
  // Each chapter is walked once, or a long chain of prerequisites takes minutes
  const walked = new Set<string>();
  const walk = (id: string, trail: string[]): string[] | undefined => {
    for (const next of byId.get(id)?.prerequisites ?? []) {
      // A chapter listing itself is reported on its own
      if (next === start) {
        if (trail.length > 1) return trail;
        continue;
      }
      if (walked.has(next) || !byId.has(next)) continue;
      walked.add(next);
      const loop = walk(next, [...trail, next]);
      if (loop) return loop;
    }
    return undefined;
  };
  return walk(start, [start]);
}
