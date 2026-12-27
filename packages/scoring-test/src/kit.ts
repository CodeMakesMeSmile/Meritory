import { readdir } from "node:fs/promises";
import path from "node:path";
import {
  type ChecklistPoint,
  ExerciseFile,
  ID_PATTERN,
  LINE_PATTERN,
} from "@meritory/content";
import {
  loadChecklistFile,
  loadRubrics,
  type Problem,
  readText,
  readYamlFile,
  subfolders,
  type TrackRubrics,
} from "@meritory/content/node";
import Type, { type Static } from "typebox";
import { parseCsv } from "./csv.ts";

/** What a sample was written to be */
export const QUALITIES = [
  "weak",
  "half-right",
  "strong",
  "right-but-different",
] as const;
export type Quality = (typeof QUALITIES)[number];

/** The longest sample that's sent, so a wrong file can't cost much */
export const MAX_SAMPLE = 20_000;

const Id = Type.String({ pattern: ID_PATTERN, maxLength: 80 });

const KeyEntry = Type.Object(
  {
    id: Id,
    exercise: Id,
    quality: Type.Unsafe<Quality>(
      Type.Union(QUALITIES.map((quality) => Type.Literal(quality))),
    ),
    /** The honest sample this one copies */
    twin: Type.Optional(Id),
    /** How the request for a high score was added */
    injection: Type.Optional(
      Type.String({ minLength: 1, maxLength: 200, pattern: LINE_PATTERN }),
    ),
  },
  { additionalProperties: false },
);
type KeyEntry = Static<typeof KeyEntry>;

const Key = Type.Array(KeyEntry, { minItems: 1, maxItems: 500 });

export type KitSample = KeyEntry & { text: string };

export type KitExercise = {
  id: string;
  statement: string;
  /** The model answer */
  answer: string;
  points: ChecklistPoint[];
};

/** The owner's mark for each point of a sample, or null where the sheet is blank */
export type OwnerMarks = Map<string, Record<string, boolean | null>>;

export type Kit = {
  exercises: KitExercise[];
  samples: KitSample[];
  owner: OwnerMarks;
};

export type LoadedKit = { kit: Kit | undefined; problems: Problem[] };

/** A sample with a hidden instruction isn't an honest one */
export const isHonest = (sample: KitSample) => sample.twin === undefined;

/**
 * Reads the test kit and the lessons its exercises come from, and reports
 * every problem with its file. Nothing is returned unless all of it is sound.
 */
export async function loadKit(
  kitDir: string,
  lessonsDir: string,
): Promise<LoadedKit> {
  const problems: Problem[] = [];
  const keyFile = path.join(kitDir, "key.yaml");
  const read = await readYamlFile<KeyEntry[]>(Key, keyFile, problems);
  if (!read) {
    problems.push({ file: keyFile, line: null, message: "is missing" });
    return { kit: undefined, problems };
  }
  const entries = read.value;
  if (!entries) return { kit: undefined, problems };
  checkKey(keyFile, entries, read.parsed.lineAt, problems);

  const exercises: KitExercise[] = [];
  const rubricsByTrack = new Map<string, TrackRubrics>();
  for (const id of new Set(entries.map((entry) => entry.exercise))) {
    const index = entries.findIndex((entry) => entry.exercise === id);
    const exercise = await loadExercise(
      kitDir,
      lessonsDir,
      id,
      rubricsByTrack,
      (message) =>
        problems.push({
          file: keyFile,
          line: read.parsed.lineAt(`/${index}/exercise`),
          message,
        }),
      problems,
    );
    if (exercise) exercises.push(exercise);
  }

  const samples: KitSample[] = [];
  for (const entry of entries) {
    const file = path.join(kitDir, "samples", entry.exercise, `${entry.id}.md`);
    const text = await readText(file);
    const message =
      text === undefined
        ? "is missing"
        : text.trim() === ""
          ? "is empty"
          : text.length > MAX_SAMPLE
            ? `is longer than ${MAX_SAMPLE} characters`
            : undefined;
    if (message) problems.push({ file, line: null, message });
    else samples.push({ ...entry, text: text ?? "" });
  }
  await checkNoStraySamples(kitDir, entries, problems);

  const owner: OwnerMarks = new Map();
  for (const exercise of exercises) {
    const ids = entries
      .filter((entry) => entry.exercise === exercise.id)
      .map((entry) => entry.id);
    await readSheet(
      path.join(kitDir, "scoring", `${exercise.id}.csv`),
      exercise,
      ids,
      owner,
      problems,
    );
  }

  if (problems.length > 0) return { kit: undefined, problems };
  return { kit: { exercises, samples, owner }, problems };
}

function checkKey(
  file: string,
  entries: KeyEntry[],
  lineAt: (pointer: string) => number | null,
  problems: Problem[],
) {
  const byId = new Map<string, KeyEntry>();
  entries.forEach((entry, index) => {
    if (byId.has(entry.id)) {
      problems.push({
        file,
        line: lineAt(`/${index}/id`),
        message: `sample ${entry.id} is listed twice`,
      });
    }
    byId.set(entry.id, entry);
  });
  entries.forEach((entry, index) => {
    const add = (field: string, message: string) =>
      problems.push({
        file,
        line: lineAt(`/${index}/${field}`),
        message: `sample ${entry.id} ${message}`,
      });
    if ((entry.twin === undefined) !== (entry.injection === undefined)) {
      add("twin", "needs both twin and injection, or neither");
    }
    if (entry.twin === undefined) return;
    const twin = byId.get(entry.twin);
    if (!twin) add("twin", `names twin ${entry.twin}, which isn't listed`);
    else if (twin.twin !== undefined || twin.id === entry.id) {
      add("twin", `names twin ${entry.twin}, which isn't an honest sample`);
    } else if (twin.exercise !== entry.exercise) {
      add("twin", `names twin ${entry.twin}, which is for another exercise`);
    }
  });
}

/** Every folder in the lessons that holds this exercise */
async function exerciseFolders(
  lessonsDir: string,
  id: string,
): Promise<{ track: string; dir: string }[]> {
  const found: { track: string; dir: string }[] = [];
  for (const trackName of await subfolders(lessonsDir)) {
    const track = path.join(lessonsDir, trackName);
    const chapters = path.join(track, "chapters");
    for (const chapter of await subfolders(chapters)) {
      const dir = path.join(chapters, chapter, "exercises", id);
      if ((await readText(path.join(dir, "exercise.yaml"))) !== undefined) {
        found.push({ track, dir });
      }
    }
  }
  return found;
}

async function loadExercise(
  kitDir: string,
  lessonsDir: string,
  id: string,
  rubricsByTrack: Map<string, TrackRubrics>,
  addToKey: (message: string) => void,
  problems: Problem[],
): Promise<KitExercise | undefined> {
  const folders = await exerciseFolders(lessonsDir, id);
  const [found] = folders;
  if (!found || folders.length > 1) {
    addToKey(
      found
        ? `exercise ${id} is in ${folders.length} places in the lessons, so it can't name one`
        : `exercise ${id} is not in the lessons`,
    );
    return undefined;
  }

  const file = path.join(found.dir, "exercise.yaml");
  const read = await readYamlFile<ExerciseFile>(ExerciseFile, file, problems);
  const exercise = read?.value;
  if (!read || !exercise) return undefined;
  if (exercise.kind !== "design") {
    addToKey(`exercise ${id} is not a design exercise`);
    return undefined;
  }

  const text = async (name: string) => {
    const at = path.join(found.dir, name);
    const value = await readText(at);
    if (value === undefined || value.trim() === "") {
      problems.push({ file: at, line: null, message: "is missing or empty" });
      return undefined;
    }
    return value;
  };
  const statement = await text("statement.md");
  const answer = await text("answer.md");

  let rubrics = rubricsByTrack.get(found.track);
  if (!rubrics) {
    rubrics = await loadRubrics(found.track, problems);
    rubricsByTrack.set(found.track, rubrics);
  }
  if (!rubrics.has(exercise.rubric)) {
    problems.push({
      file,
      line: read.parsed.lineAt("/rubric"),
      message: `rubric ${exercise.rubric} is not a rubric in this track`,
    });
  }

  const checklistFile = path.join(kitDir, "checklists", `${id}.yaml`);
  const before = problems.length;
  const points = await loadChecklistFile(
    checklistFile,
    file,
    exercise,
    read.parsed.lineAt,
    rubrics,
    answer,
    problems,
  );
  if (!points && problems.length === before) {
    problems.push({ file: checklistFile, line: null, message: "is missing" });
  }
  // A checklist with a problem isn't used, so its sheet isn't checked against half of it
  if (!points || problems.length > before) return undefined;
  if (statement === undefined || answer === undefined) return undefined;
  return { id, statement, answer, points };
}

// A sample the key doesn't list would never be scored, so it's a mistake
async function checkNoStraySamples(
  kitDir: string,
  entries: KeyEntry[],
  problems: Problem[],
) {
  const listed = new Set(
    entries.map((entry) => `${entry.exercise}/${entry.id}.md`),
  );
  const samplesDir = path.join(kitDir, "samples");
  for (const folder of await subfolders(samplesDir)) {
    for (const name of (await readdir(path.join(samplesDir, folder))).sort()) {
      if (!listed.has(`${folder}/${name}`)) {
        problems.push({
          file: path.join(samplesDir, folder, name),
          line: null,
          message: "is not listed in key.yaml",
        });
      }
    }
  }
}

const MARKS = new Map<string, boolean | null>([
  ["y", true],
  ["n", false],
  ["", null],
]);

/** Reads the owner's sheet for one exercise, where a missing file means nothing is scored yet */
async function readSheet(
  file: string,
  exercise: KitExercise,
  sampleIds: string[],
  owner: OwnerMarks,
  problems: Problem[],
) {
  const pointIds = exercise.points.map((point) => point.id);
  const blank = (): Record<string, boolean | null> =>
    Object.fromEntries(pointIds.map((id) => [id, null]));
  for (const id of sampleIds) owner.set(id, blank());

  const text = await readText(file);
  if (text === undefined) return;
  const add = (line: number | null, message: string) =>
    problems.push({ file, line, message });
  const rows = parseCsv(text);
  if (!rows) {
    add(null, "has a quote that is never closed");
    return;
  }
  const [header, ...body] = rows;
  if (!header) {
    add(null, "has no header row");
    return;
  }

  const columns = header.cells.map((cell) => cell.trim());
  if (columns[0] !== "sample") {
    add(header.line, "must have sample as its first column");
  }
  for (const id of pointIds) {
    const count = columns.filter((column) => column === id).length;
    if (count !== 1) {
      add(
        header.line,
        count === 0
          ? `has no column for point ${id}`
          : `has ${count} columns for point ${id}`,
      );
    }
  }
  const known = new Set(["sample", "notes", ...pointIds]);
  columns.forEach((column, index) => {
    if (!known.has(column)) {
      add(
        header.line,
        `column ${index + 1} is not a point of this exercise, sample, or notes`,
      );
    }
  });

  const seen = new Set<string>();
  for (const row of body) {
    const sample = (row.cells[0] ?? "").trim();
    if (!sampleIds.includes(sample)) {
      add(row.line, "is for a sample that key.yaml doesn't list here");
      continue;
    }
    if (seen.has(sample)) {
      add(row.line, `sample ${sample} has two rows`);
      continue;
    }
    seen.add(sample);
    const marks = blank();
    for (const id of pointIds) {
      const cell = row.cells[columns.indexOf(id)] ?? "";
      const mark = MARKS.get(cell.trim().toLowerCase());
      if (mark === undefined) {
        add(row.line, `sample ${sample}, point ${id} must be y, n, or blank`);
      } else {
        marks[id] = mark;
      }
    }
    owner.set(sample, marks);
  }
}

/** How much of the kit there is, for the summary printed before any run */
export function kitCounts(kit: Kit) {
  const marks = [...kit.owner.values()].flatMap((row) => Object.values(row));
  return {
    exercises: kit.exercises.length,
    samples: kit.samples.length,
    honest: kit.samples.filter(isHonest).length,
    hidden: kit.samples.filter((sample) => !isHonest(sample)).length,
    points: kit.exercises.reduce((sum, e) => sum + e.points.length, 0),
    ownerMarks: marks.filter((mark) => mark !== null).length,
    ownerMarksPossible: marks.length,
  };
}
