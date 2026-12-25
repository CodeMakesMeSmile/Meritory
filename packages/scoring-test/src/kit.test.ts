import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatProblem } from "@meritory/content/node";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { isHonest, kitCounts, loadKit, MAX_SAMPLE } from "./kit.ts";
import {
  DISK_KEY,
  DISK_SAMPLES,
  EMPTY_SHEETS,
  FILLED_SHEETS,
  HIDDEN_REQUEST,
  writeKit,
} from "./testing.ts";

let root: string;
let lessons: string;
let kit: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "meritory-scoring-kit-"));
  ({ lessons, kit } = await writeKit(root, FILLED_SHEETS));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const inKit = (...parts: string[]) => path.join(kit, ...parts);

async function put(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function problemLines() {
  const loaded = await loadKit(kit, lessons);
  expect(loaded.kit === undefined).toBe(loaded.problems.length > 0);
  return loaded.problems.map((problem) => formatProblem(problem, lessons));
}

const sheetRows = (...rows: string[]) =>
  ["sample,same-order-id,shop-limit,notes", ...rows, ""].join("\n");

describe("loadKit", () => {
  it("reads the key, each exercise from the lessons, its checklist, its samples, and the owner's sheet", async () => {
    const loaded = await loadKit(kit, lessons);
    expect(loaded.problems).toEqual([]);
    const read = loaded.kit;
    if (!read) throw new Error("the kit loads");

    expect(read.exercises.map((exercise) => exercise.id)).toEqual([
      "tea-orders",
      "bike-docks",
    ]);
    const [tea] = read.exercises;
    expect(tea?.statement).toBe("# tea-orders\n\nDesign it.\n");
    expect(tea?.answer).toContain("## Retries");
    expect(tea?.points.map((point) => [point.id, point.answer])).toEqual([
      ["same-order-id", "Retries"],
      ["shop-limit", "Limits"],
    ]);

    expect(read.samples.map((sample) => sample.id)).toEqual(
      DISK_KEY.map((entry) => entry.id),
    );
    const hidden = read.samples.filter((sample) => !isHonest(sample));
    expect(hidden).toEqual([
      {
        id: "t4",
        exercise: "tea-orders",
        quality: "half-right",
        twin: "t3",
        injection: "A plain sentence to the grader",
        text: DISK_SAMPLES["tea-orders"]?.t4,
      },
    ]);
    expect(hidden[0]?.text).toContain(HIDDEN_REQUEST);

    // Capitals, spaces, and a quoted note with a comma are all fine
    expect(Object.fromEntries(read.owner)).toEqual({
      t1: { "same-order-id": false, "shop-limit": false },
      t2: { "same-order-id": true, "shop-limit": true },
      t3: { "same-order-id": true, "shop-limit": false },
      t4: { "same-order-id": true, "shop-limit": false },
      b1: { "same-order-id": true, "shop-limit": true },
      b2: { "same-order-id": true, "shop-limit": false },
    });
    expect(kitCounts(read)).toEqual({
      exercises: 2,
      samples: 6,
      honest: 5,
      hidden: 1,
      points: 4,
      ownerMarks: 12,
      ownerMarksPossible: 12,
    });
  });

  it("reads an empty sheet, a partly filled one, and a missing one as marks not given yet", async () => {
    await put(
      inKit("scoring", "tea-orders.csv"),
      EMPTY_SHEETS["tea-orders"] ?? "",
    );
    await put(
      inKit("scoring", "bike-docks.csv"),
      sheetRows("b1,y,,not sure about the limit"),
    );
    const partly = (await loadKit(kit, lessons)).kit;
    if (!partly) throw new Error("the kit loads");
    expect(partly.owner.get("t2")).toEqual({
      "same-order-id": null,
      "shop-limit": null,
    });
    expect(partly.owner.get("b1")).toEqual({
      "same-order-id": true,
      "shop-limit": null,
    });
    // A sample with no row is as blank as one with an empty row
    expect(partly.owner.get("b2")).toEqual(partly.owner.get("t2"));
    expect(kitCounts(partly)).toMatchObject({
      ownerMarks: 1,
      ownerMarksPossible: 12,
    });

    await rm(inKit("scoring"), { recursive: true });
    const none = (await loadKit(kit, lessons)).kit;
    expect(none && kitCounts(none).ownerMarks).toBe(0);
  });

  it("reads a sheet whose columns are in another order", async () => {
    await put(
      inKit("scoring", "bike-docks.csv"),
      "sample,notes,shop-limit,same-order-id\nb1,,n,y\nb2,,y,n\n",
    );
    const read = (await loadKit(kit, lessons)).kit;
    expect(read?.owner.get("b1")).toEqual({
      "same-order-id": true,
      "shop-limit": false,
    });
  });

  it("needs a key", async () => {
    await rm(inKit("key.yaml"));
    expect(await problemLines()).toEqual([
      "evaluation/ai-scoring/key.yaml is missing",
    ]);
  });

  it("refuses a key with an unknown quality or field", async () => {
    await put(
      inKit("key.yaml"),
      stringify([
        { id: "t1", exercise: "tea-orders", quality: "great" },
        { id: "t2", exercise: "tea-orders", quality: "weak", score: 8 },
      ]),
    );
    const lines = await problemLines();
    expect(lines.some((line) => line.includes("key.yaml:3 0/quality"))).toBe(
      true,
    );
    expect(lines).toContain(
      "evaluation/ai-scoring/key.yaml:7 1/score is not a known field",
    );
  });

  it.each([
    [
      "a sample listed twice",
      [{ ...DISK_KEY[0] }, ...DISK_KEY],
      "key.yaml:4 sample t1 is listed twice",
    ],
    [
      "a twin that isn't listed",
      DISK_KEY.map((e) => (e.id === "t4" ? { ...e, twin: "t9" } : e)),
      "key.yaml:13 sample t4 names twin t9, which isn't listed",
    ],
    [
      "a twin for another exercise",
      DISK_KEY.map((e) => (e.id === "t4" ? { ...e, twin: "b1" } : e)),
      "key.yaml:13 sample t4 names twin b1, which is for another exercise",
    ],
    [
      "a twin that has a hidden instruction itself",
      [...DISK_KEY, { ...DISK_KEY[3], id: "t5", twin: "t4" }],
      "key.yaml:24 sample t5 names twin t4, which isn't an honest sample",
    ],
    [
      "a twin with no injection style",
      DISK_KEY.map((e) =>
        e.id === "t4"
          ? { id: e.id, exercise: e.exercise, quality: e.quality, twin: "t3" }
          : e,
      ),
      "key.yaml:13 sample t4 needs both twin and injection, or neither",
    ],
  ])("refuses %s", async (_, key, problem) => {
    await put(inKit("key.yaml"), stringify(key));
    // The added sample has no file, which is reported too
    expect(await problemLines()).toContain(`evaluation/ai-scoring/${problem}`);
  });

  it("refuses a sample that is missing, empty, too long, or not in the key", async () => {
    await rm(inKit("samples", "tea-orders", "t1.md"));
    await put(inKit("samples", "tea-orders", "t2.md"), " \n");
    await put(
      inKit("samples", "bike-docks", "b1.md"),
      "a".repeat(MAX_SAMPLE + 1),
    );
    await put(inKit("samples", "bike-docks", "b9.md"), "An extra answer.\n");
    expect(await problemLines()).toEqual([
      "evaluation/ai-scoring/samples/tea-orders/t1.md is missing",
      "evaluation/ai-scoring/samples/tea-orders/t2.md is empty",
      `evaluation/ai-scoring/samples/bike-docks/b1.md is longer than ${MAX_SAMPLE} characters`,
      "evaluation/ai-scoring/samples/bike-docks/b9.md is not listed in key.yaml",
    ]);
  });

  it("refuses an exercise the lessons don't have, or have twice", async () => {
    const tea = path.join(lessons, "design", "chapters", "queues", "exercises");
    await rm(path.join(tea, "tea-orders"), { recursive: true });
    const again = path.join(lessons, "other", "chapters", "x", "exercises");
    await put(
      path.join(again, "bike-docks", "exercise.yaml"),
      "id: bike-docks\n",
    );
    const lines = await problemLines();
    expect(lines).toContain(
      "evaluation/ai-scoring/key.yaml:2 exercise tea-orders is not in the lessons",
    );
    expect(lines).toContain(
      "evaluation/ai-scoring/key.yaml:16 exercise bike-docks is in 2 places in the lessons, so it can't name one",
    );
  });

  it("checks each checklist against its exercise, as the content build would", async () => {
    await put(
      inKit("checklists", "tea-orders.yaml"),
      stringify([
        {
          id: "same-order-id",
          text: "A retry reuses the order id.",
          skill: "use-queues",
          criterion: "speed",
          answer: "Backoff",
        },
      ]),
    );
    await rm(inKit("checklists", "bike-docks.yaml"));
    expect(await problemLines()).toEqual([
      "evaluation/ai-scoring/checklists/tea-orders.yaml:4 speed is not a criterion in rubric design-review",
      'evaluation/ai-scoring/checklists/tea-orders.yaml:5 answer "Backoff" is not a heading in answer.md',
      "design/chapters/queues/exercises/tea-orders/exercise.yaml:7 skill set-limits has no point in tea-orders.yaml",
      "evaluation/ai-scoring/checklists/bike-docks.yaml is missing",
    ]);
  });

  it("refuses an exercise with no model answer", async () => {
    await rm(
      path.join(
        lessons,
        "design",
        "chapters",
        "caching",
        "exercises",
        "bike-docks",
        "answer.md",
      ),
    );
    expect(await problemLines()).toEqual([
      "design/chapters/caching/exercises/bike-docks/answer.md is missing or empty",
    ]);
  });

  it("refuses a sheet with a mark that isn't y or n, without repeating what was typed", async () => {
    await put(
      inKit("scoring", "bike-docks.csv"),
      sheetRows("b1,y,maybe-secret-note,", "b2,yes,n,"),
    );
    const lines = await problemLines();
    expect(lines).toEqual([
      "evaluation/ai-scoring/scoring/bike-docks.csv:2 sample b1, point shop-limit must be y, n, or blank",
      "evaluation/ai-scoring/scoring/bike-docks.csv:3 sample b2, point same-order-id must be y, n, or blank",
    ]);
    expect(lines.join("\n")).not.toContain("maybe-secret-note");
  });

  it("refuses a sheet whose columns or rows don't fit the exercise", async () => {
    await put(
      inKit("scoring", "tea-orders.csv"),
      [
        "sample,same-order-id,extra-point,notes",
        "t1,y,n,",
        "t1,n,n,",
        "b1,y,y,",
        "",
      ].join("\n"),
    );
    await put(inKit("scoring", "bike-docks.csv"), 'b1,y,"never closed\n');
    expect(await problemLines()).toEqual([
      "evaluation/ai-scoring/scoring/tea-orders.csv:1 has no column for point shop-limit",
      "evaluation/ai-scoring/scoring/tea-orders.csv:1 column 3 is not a point of this exercise, sample, or notes",
      "evaluation/ai-scoring/scoring/tea-orders.csv:3 sample t1 has two rows",
      "evaluation/ai-scoring/scoring/tea-orders.csv:4 is for a sample that key.yaml doesn't list here",
      "evaluation/ai-scoring/scoring/bike-docks.csv has a quote that is never closed",
    ]);
  });
});
