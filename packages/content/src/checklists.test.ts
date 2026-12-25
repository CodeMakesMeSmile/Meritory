import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CONTROL_ATTACKS, HTML_ATTACKS } from "@meritory/security-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { loadTrackChapters } from "./chapters.ts";
import { MAX_POINTS, POINT_LENGTH } from "./checklist.ts";
import { loadChecklistFile } from "./checklists.ts";
import { loadRubrics } from "./rubrics.ts";
import type { Problem } from "./yaml-file.ts";
import { formatProblem } from "./yaml-file.ts";

const ANSWER = `# Model answer

One good answer.

## Requirements

Trips end, so a link has to stop working.

## Deep dives

### Making \`short\` codes

Count up, then write the count in base 62.

### When a code is *guessed*

Codes are random enough that guessing one takes years.

## Trade-offs

A counter is simple, but it gives away how many links exist.
`;

type Point = Record<string, unknown>;

const point = (id: string, extra: Point = {}): Point => ({
  id,
  text: "Codes come from a counter written in base 62.",
  skill: "indexing",
  criterion: "requirements",
  answer: "Requirements",
  ...extra,
});

/** One point for each skill the exercise names */
const POINTS = [point("counts-up"), point("stops", { skill: "slicing" })];

const criterion = (id: string, scoredBy = "self") => ({
  id,
  name: `The ${id}`,
  scoredBy,
  levels: ["Missing.", "Partly there.", "Sound, with a gap.", "Complete."],
});

let root: string;
let track: string;
let exercisesDir: string;

async function write(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function writeDesign(id: string, sibling: string) {
  const at = (name: string) => path.join(exercisesDir, id, name);
  await write(
    at("exercise.yaml"),
    stringify({
      id,
      kind: "design",
      title: "A design exercise",
      difficulty: "medium",
      skills: ["indexing", "slicing"],
      sibling,
      rubric: "design-review",
    }),
  );
  await write(at("statement.md"), "# Design a link shortener\n\nScale it.\n");
  await write(at("answer.md"), ANSWER);
}

const checklistFile = (id = "url-short", name = "checklist.yaml") =>
  path.join(exercisesDir, id, name);

async function writeChecklist(points: unknown, id?: string) {
  await write(checklistFile(id), stringify(points));
}

async function problemLines() {
  const { problems } = await loadTrackChapters(track);
  return problems.map((problem) => formatProblem(problem, exercisesDir));
}

async function loadedChecklist(id: string) {
  const { chapters } = await loadTrackChapters(track);
  const exercise = chapters[0]?.exercises.find((e) => e.id === id);
  return exercise?.kind === "design" ? exercise.checklist : undefined;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "meritory-checklists-"));
  track = path.join(root, "dsa");
  const chapterDir = path.join(track, "chapters", "arrays");
  exercisesDir = path.join(chapterDir, "exercises");
  await write(path.join(track, "track.yaml"), "id: dsa\ntitle: DSA\n");
  await write(
    path.join(chapterDir, "chapter.yaml"),
    stringify({
      id: "arrays",
      title: "Arrays",
      order: 1,
      skills: ["indexing", "slicing", "sorting"].map((id) => ({
        id,
        name: `The ${id} skill`,
      })),
    }),
  );
  await write(path.join(chapterDir, "explanation.md"), "# Arrays\n\nText.\n");
  await write(
    path.join(chapterDir, "cards.yaml"),
    stringify(
      ["indexing", "slicing", "sorting"].map((skill) => ({
        id: `why-${skill}`,
        skill,
        asks: "why",
        type: "prompt",
        prompt: `Why does ${skill} matter?`,
        reworded: `What is ${skill} for?`,
        points: ["It keeps reads fast."],
        lesson: { title: "Why it matters", explanation: "Reads stay fast." },
      })),
    ),
  );
  await write(
    path.join(track, "rubrics", "design-review.yaml"),
    stringify({
      id: "design-review",
      title: "Design review",
      criteria: [criterion("requirements"), criterion("trade-offs")],
      pass: { total: 6, lowest: 2 },
    }),
  );
  await writeDesign("url-short", "paste-bin");
  await writeDesign("paste-bin", "url-short");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("a checklist", () => {
  it("loads with its exercise, and leaves the sibling without one", async () => {
    await writeChecklist(POINTS);
    expect(await problemLines()).toEqual([]);
    expect(await loadedChecklist("url-short")).toEqual(POINTS);
    const { chapters } = await loadTrackChapters(track);
    const sibling = chapters[0]?.exercises.find((e) => e.id === "paste-bin");
    // No field at all, so the sibling has no checklist to version
    expect(sibling && "checklist" in sibling).toBe(false);
  });

  it("refuses a skill the exercise names that has no point", async () => {
    await writeChecklist([point("counts-up")]);
    expect(await problemLines()).toEqual([
      "url-short/exercise.yaml:7 skill slicing has no point in checklist.yaml",
    ]);
  });

  it("refuses a point for a skill the exercise doesn't name", async () => {
    await writeChecklist([
      ...POINTS,
      // In the chapter, but not one of this exercise's
      point("sorted", { skill: "sorting" }),
      point("hashed", { skill: "hashing" }),
    ]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:13 skill sorting is not one of this exercise's skills",
      "url-short/checklist.yaml:18 skill hashing is not one of this exercise's skills",
    ]);
  });

  it("refuses a criterion the rubric doesn't have", async () => {
    await writeChecklist([
      ...POINTS,
      point("compared", { criterion: "trade-offs" }),
      point("drawn", { criterion: "diagrams" }),
    ]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:19 diagrams is not a criterion in rubric design-review",
    ]);
  });

  it("allows a criterion with no point", async () => {
    await writeChecklist(POINTS);
    expect(await problemLines()).toEqual([]);
    const criteria = (await loadedChecklist("url-short"))?.map(
      (p) => p.criterion,
    );
    expect(criteria).not.toContain("trade-offs");
  });

  it("finds a part of the answer by its heading's words, at any level below the title", async () => {
    await writeChecklist([
      point("counts-up", { answer: "Deep dives" }),
      point("stops", { skill: "slicing", answer: "Making short codes" }),
      point("guessed", { answer: "When a code is guessed" }),
    ]);
    expect(await problemLines()).toEqual([]);
  });

  it.each([
    ["words from the text under a heading", "Count up"],
    ["a heading in another case", "requirements"],
    ["a heading with its marks", "## Requirements"],
    ["part of a heading", "Deep"],
  ])("refuses an answer part named by %s", async (_name, answer) => {
    await writeChecklist([...POINTS, point("extra", { answer })]);
    expect(await problemLines()).toEqual([
      `url-short/checklist.yaml:15 answer ${JSON.stringify(answer)} is not a heading in answer.md`,
    ]);
  });

  it("refuses the answer's title as a part", async () => {
    await writeChecklist([...POINTS, point("all", { answer: "Model answer" })]);
    expect(await problemLines()).toEqual([
      'url-short/checklist.yaml:15 answer "Model answer" is the title of answer.md, so name a heading below it',
    ]);
  });

  it("refuses a heading the answer has twice", async () => {
    await write(
      path.join(exercisesDir, "url-short", "answer.md"),
      `${ANSWER}\n## Requirements\n\nMore of them.\n`,
    );
    await writeChecklist(POINTS);
    expect(await problemLines()).toEqual([
      'url-short/checklist.yaml:5 answer "Requirements" is the heading of 2 parts of answer.md, so it can\'t name one',
      'url-short/checklist.yaml:10 answer "Requirements" is the heading of 2 parts of answer.md, so it can\'t name one',
    ]);
  });

  it("refuses an id used twice", async () => {
    await writeChecklist([...POINTS, point("counts-up")]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:11 point counts-up is listed twice",
    ]);
  });

  it("refuses a field it doesn't know, and a missing one", async () => {
    const { answer: _answer, ...noAnswer } = point("stops", {
      skill: "slicing",
    });
    await writeChecklist([point("counts-up", { weight: 2 }), noAnswer]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:6 weight is not a known field",
      "url-short/checklist.yaml:7 point stops must have required properties answer",
    ]);
  });

  it.each([
    ["no points", "[]\n"],
    ["nothing in it", ""],
    ["only a comment", "# TODO: write the points\n"],
  ])("refuses a checklist with %s", async (_name, text) => {
    await write(checklistFile(), text);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml has no points, so add one or delete the file",
    ]);
  });

  it("refuses a checklist that isn't a list", async () => {
    await write(checklistFile(), "points:\n  - id: counts-up\n");
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:1 the file must be array",
    ]);
  });

  it(`refuses more than ${MAX_POINTS} points`, async () => {
    const points = Array.from({ length: MAX_POINTS + 1 }, (_, n) =>
      point(`point-${n}`, { skill: n % 2 ? "indexing" : "slicing" }),
    );
    await writeChecklist(points.slice(1));
    expect(await problemLines()).toEqual([]);
    await writeChecklist(points);
    expect(await problemLines()).toEqual([
      `url-short/checklist.yaml:1 the file must not have more than ${MAX_POINTS} items`,
    ]);
  });

  it(`refuses a sentence over ${POINT_LENGTH} characters`, async () => {
    await writeChecklist([
      point("counts-up", { text: "a".repeat(POINT_LENGTH) }),
      point("stops", { skill: "slicing", text: "a".repeat(POINT_LENGTH + 1) }),
    ]);
    expect(await problemLines()).toEqual([
      `url-short/checklist.yaml:7 text must not have more than ${POINT_LENGTH} characters`,
    ]);
  });

  it("refuses a sentence on two lines, or an empty one", async () => {
    await writeChecklist([
      point("counts-up", { text: "Codes count up.\nThey never repeat." }),
      point("stops", { skill: "slicing", text: "" }),
    ]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:2 text must be one line with no control characters",
      "url-short/checklist.yaml:9 text must not have fewer than 1 characters",
    ]);
  });

  it.each(
    CONTROL_ATTACKS.flatMap((attack) => [
      ["text", attack],
      ["answer", attack],
    ]),
  )("refuses control characters in %s, as in %j", async (field, attack) => {
    await writeChecklist([
      ...POINTS,
      point("extra", { [field]: `Requirements${attack}` }),
    ]);
    const lines = await problemLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      new RegExp(
        `^url-short/checklist\\.yaml:1[2-9] ${field} must be one line`,
      ),
    );
  });

  it.each(
    [
      ["a next line mark", "\u0085"],
      ["a line separator", "\u2028"],
      ["a paragraph separator", "\u2029"],
      ["a C1 control", "\u009b"],
      ["a right-to-left override", "\u202e"],
      ["an Arabic letter mark", "\u061c"],
      ["a left-to-right mark", "\u200e"],
      ["a right-to-left isolate", "\u2067"],
    ].flatMap(([name, mark]) => [
      ["text", name, mark],
      ["answer", name, mark],
    ]),
  )("refuses %s that holds %s", async (field, _name, mark) => {
    for (const value of [`Require${mark}ments`, `Requirements${mark}`]) {
      await writeChecklist([...POINTS, point("extra", { [field]: value })]);
      const lines = await problemLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(
        new RegExp(
          `^url-short/checklist\\.yaml:1[2-9] ${field} must be one line with no control characters$`,
        ),
      );
    }
  });

  it.each(["caf\u00e9", "\u00a0", "\u05e9\u05dc\u05d5\u05dd", "\u{1f600}"])(
    "still takes %j, which is no control character",
    async (text) => {
      await writeChecklist([...POINTS, point("extra", { text })]);
      expect(await problemLines()).toEqual([]);
    },
  );

  it.each(HTML_ATTACKS)("keeps %j as plain text", async (attack) => {
    const points = [...POINTS, point("extra", { text: attack })];
    await writeChecklist(points);
    expect(await problemLines()).toEqual([]);
    expect((await loadedChecklist("url-short"))?.[2]?.text).toBe(attack);
  });

  it("refuses an id that isn't lowercase words joined by hyphens", async () => {
    await writeChecklist([...POINTS, point("Counts Up")]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:11 id must be lowercase words joined by hyphens",
    ]);
  });

  it("still counts a point with a problem toward its skill", async () => {
    await writeChecklist([
      point("counts-up"),
      point("stops", { skill: "slicing", criterion: "diagrams", extra: true }),
    ]);
    expect(await problemLines()).toEqual([
      "url-short/checklist.yaml:11 extra is not a known field",
    ]);
  });

  it("reports a broken rubric or a missing answer only in its own file", async () => {
    await writeChecklist([
      point("counts-up", { answer: "Nowhere" }),
      POINTS[1],
    ]);
    await rm(path.join(exercisesDir, "url-short", "answer.md"));
    await write(
      path.join(track, "rubrics", "design-review.yaml"),
      "id: design-review\n",
    );
    const lines = await problemLines();
    expect(lines.filter((line) => line.includes("checklist.yaml"))).toEqual([]);
    expect(lines).toContain("url-short/answer.md is missing");
  });

  it.each([
    ["checklist", (file: string) => write(file, stringify(POINTS))],
    ["folder named like a checklist", (file: string) => mkdir(file)],
  ])("refuses a %s in a coding exercise", async (_name, make) => {
    const dir = path.join(exercisesDir, "two-sum");
    await write(
      path.join(dir, "exercise.yaml"),
      stringify({
        id: "two-sum",
        kind: "coding",
        title: "Find a pair",
        difficulty: "easy",
        skills: ["indexing"],
        sibling: "two-sum",
        rubric: "design-review",
      }),
    );
    await make(path.join(dir, "checklist.yaml"));
    expect(await problemLines()).toContain(
      "two-sum/checklist.yaml is only for design exercises",
    );
  });

  it("reports a folder named like the checklist, without stopping the check", async () => {
    await mkdir(checklistFile("paste-bin"));
    expect(await problemLines()).toEqual([
      "paste-bin/checklist.yaml is a folder, so make it a file or delete it",
    ]);
    expect(await loadedChecklist("paste-bin")).toBeUndefined();
  });

  it.each(["checklist.yml", "Checklist.YAML"])(
    "refuses a checklist named %s, which would never be read",
    async (name) => {
      await write(checklistFile("paste-bin", name), stringify(POINTS));
      expect(await problemLines()).toEqual([
        `paste-bin/${name} must be named checklist.yaml, or it isn't read`,
      ]);
    },
  );
});

describe("a checklist kept apart from its exercise", () => {
  const exercise = {
    skills: ["indexing", "slicing"],
    rubric: "design-review",
  };

  async function loadDraft(points: unknown) {
    const file = path.join(root, "drafts", "url-short.yaml");
    await write(file, stringify(points));
    const problems: Problem[] = [];
    const loaded = await loadChecklistFile(
      file,
      path.join(exercisesDir, "url-short", "exercise.yaml"),
      exercise,
      () => null,
      await loadRubrics(track, problems),
      ANSWER,
      problems,
    );
    return {
      loaded,
      lines: problems.map((problem) => formatProblem(problem, root)),
    };
  }

  it("loads from any file by the same rules", async () => {
    expect(await loadDraft(POINTS)).toEqual({ loaded: POINTS, lines: [] });
  });

  it("names the draft when a skill has no point, or a point doesn't fit", async () => {
    const { lines } = await loadDraft([
      point("counts-up", { criterion: "speed", answer: "Costs" }),
    ]);
    expect(lines).toEqual([
      "drafts/url-short.yaml:4 speed is not a criterion in rubric design-review",
      'drafts/url-short.yaml:5 answer "Costs" is not a heading in answer.md',
      "dsa/chapters/arrays/exercises/url-short/exercise.yaml skill slicing has no point in url-short.yaml",
    ]);
  });
});
