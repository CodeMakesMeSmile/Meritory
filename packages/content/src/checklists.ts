import { readdir } from "node:fs/promises";
import path from "node:path";
import Type from "typebox";
import { CHECKLIST_FILE, ChecklistPoint, MAX_POINTS } from "./checklist.ts";
import type { ExerciseFile } from "./exercise.ts";
import { ID_PATTERN } from "./fact.ts";
import { markdownHeadings } from "./markdown.ts";
import type { TrackRubrics } from "./rubrics.ts";
import {
  checkSchema,
  isRecord,
  type Parsed,
  type Problem,
  parseYaml,
  readText,
} from "./yaml-file.ts";

const PointList = Type.Array(Type.Unknown(), { maxItems: MAX_POINTS });

const SAFE_ID = new RegExp(ID_PATTERN);

const CHECKLIST_NAME = /^checklist\.ya?ml$/i;

/** Names close enough to the checklist's that the file was meant to be one */
async function misnamed(dir: string): Promise<string[]> {
  const names = await readdir(dir);
  return names
    .filter((name) => CHECKLIST_NAME.test(name) && name !== CHECKLIST_FILE)
    .sort();
}

/** The file's text, undefined when there's none, or null when the name is a folder's */
async function readChecklist(file: string): Promise<string | null | undefined> {
  try {
    return await readText(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EISDIR") return null;
    throw error;
  }
}

/** Reports a checklist in a coding exercise, where nothing would ever read it */
export async function checkNoChecklist(dir: string, problems: Problem[]) {
  const file = path.join(dir, CHECKLIST_FILE);
  const names =
    (await readChecklist(file)) === undefined ? [] : [CHECKLIST_FILE];
  for (const name of [...names, ...(await misnamed(dir))]) {
    problems.push({
      file: path.join(dir, name),
      line: null,
      message: "is only for design exercises",
    });
  }
}

/**
 * Reads and checks a design exercise's `checklist.yaml`, or returns undefined
 * if there's none. Every point must fit the exercise, its rubric, and its
 * model answer, and every skill the exercise names needs a point.
 */
export async function loadChecklist(
  dir: string,
  exercise: ExerciseFile,
  /** Where each of the exercise's own fields is written */
  exerciseLine: (pointer: string) => number | null,
  rubrics: TrackRubrics,
  /** The model answer, unless it's missing */
  answer: string | undefined,
  problems: Problem[],
): Promise<ChecklistPoint[] | undefined> {
  for (const name of await misnamed(dir)) {
    problems.push({
      file: path.join(dir, name),
      line: null,
      message: `must be named ${CHECKLIST_FILE}, or it isn't read`,
    });
  }
  return loadChecklistFile(
    path.join(dir, CHECKLIST_FILE),
    path.join(dir, "exercise.yaml"),
    exercise,
    exerciseLine,
    rubrics,
    answer,
    problems,
  );
}

/** Reads and checks a checklist from any file, such as a draft kept apart from its exercise */
export async function loadChecklistFile(
  file: string,
  exerciseFile: string,
  exercise: Pick<ExerciseFile, "skills" | "rubric">,
  exerciseLine: (pointer: string) => number | null,
  rubrics: TrackRubrics,
  answer: string | undefined,
  problems: Problem[],
): Promise<ChecklistPoint[] | undefined> {
  const text = await readChecklist(file);
  if (text === undefined) return undefined;
  if (text === null) {
    problems.push({
      file,
      line: null,
      message: "is a folder, so make it a file or delete it",
    });
    return undefined;
  }

  const parsed = parseYaml(file, text, problems);
  // A file with nothing in it reads as null
  const data = parsed.data === null ? [] : parsed.data;
  const list = checkSchema<unknown[]>(
    PointList,
    file,
    { data, lineAt: parsed.lineAt },
    problems,
  );
  if (!list) return undefined;
  if (list.length === 0) {
    problems.push({
      file,
      line: null,
      message: "has no points, so add one or delete the file",
    });
    return undefined;
  }

  // Its own file already reports why a rubric couldn't be read
  const rubric = rubrics.get(exercise.rubric);
  const criteria = new Set(rubric?.criteria.map((criterion) => criterion.id));
  const headings = answer === undefined ? undefined : markdownHeadings(answer);
  const ids = new Set<string>();
  const points: ChecklistPoint[] = [];

  list.forEach((item, index) => {
    const at = (pointer: string) => parsed.lineAt(`/${index}${pointer}`);
    const add = (pointer: string, message: string) =>
      problems.push({ file, line: at(pointer), message });
    // An id is only printed once it's known to be safe to show
    const id = isRecord(item) && typeof item.id === "string" ? item.id : "";
    const name = `point ${SAFE_ID.test(id) ? id : index + 1}`;
    const itemParsed: Parsed = { data: item, lineAt: at };
    const point = checkSchema<ChecklistPoint>(
      ChecklistPoint,
      file,
      itemParsed,
      problems,
      name,
    );
    if (!point) return;

    if (ids.has(point.id)) add("/id", `point ${point.id} is listed twice`);
    ids.add(point.id);
    if (!exercise.skills.includes(point.skill)) {
      add(
        "/skill",
        `skill ${point.skill} is not one of this exercise's skills`,
      );
    }
    if (rubric && !criteria.has(point.criterion)) {
      add(
        "/criterion",
        `${point.criterion} is not a criterion in rubric ${rubric.id}`,
      );
    }
    if (headings) {
      const found = headings.filter((heading) => heading.text === point.answer);
      // Quoted, so a heading of several words reads as one name
      const part = `answer ${JSON.stringify(point.answer)}`;
      if (found.length === 0) {
        add("/answer", `${part} is not a heading in answer.md`);
      } else if (found.length > 1) {
        add(
          "/answer",
          `${part} is the heading of ${found.length} parts of answer.md, so it can't name one`,
        );
      } else if (found[0]?.level === 1) {
        add(
          "/answer",
          `${part} is the title of answer.md, so name a heading below it`,
        );
      }
    }
    points.push(point);
  });

  // Counted from every point as written, so one with a problem still covers its skill
  const covered = new Set(
    list.map((item) => (isRecord(item) ? item.skill : undefined)),
  );
  exercise.skills.forEach((skill, index) => {
    if (!covered.has(skill)) {
      problems.push({
        file: exerciseFile,
        line: exerciseLine(`/skills/${index}`),
        message: `skill ${skill} has no point in ${path.basename(file)}`,
      });
    }
  });
  return points.length > 0 ? points : undefined;
}
