import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Value from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { buildBundle } from "./build.ts";
import { type BuiltBundle, Bundle, learnerTracks } from "./bundle.ts";
import { lockTrack, versionsJson } from "./lock.ts";
import { SAMPLE_TRACK, trackFolders } from "./tracks.ts";
import { canonicalJson } from "./values.ts";
import { bundleHash, itemHash } from "./versions.ts";
import { formatProblem } from "./yaml-file.ts";

const SOLUTION = "// The reference solution, never sent to learners\n";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const criterion = (id: string, scoredBy: string) => ({
  id,
  name: `The ${id}`,
  scoredBy,
  levels: ["Missing.", "Partly there.", "Sound, with a gap.", "Complete."],
});

let contentDir: string;
let track: string;
let chapterDir: string;

async function write(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function writeCoding(id: string, sibling: string, name: string) {
  const dir = path.join(chapterDir, "exercises", id);
  await write(
    path.join(dir, "exercise.yaml"),
    stringify({
      id,
      kind: "coding",
      title: "Find a pair",
      difficulty: "easy",
      skills: ["indexing"],
      sibling,
      rubric: "coding-practice",
      signature: {
        function: name,
        params: [
          { name: "nums", type: "int[]" },
          { name: "target", type: "int" },
        ],
        returns: "int[]",
      },
    }),
  );
  await write(path.join(dir, "statement.md"), "# Find a pair\n\nTwo values.\n");
  const n = id === "two-sum" ? 1 : 2;
  await write(
    path.join(dir, "cases.json"),
    JSON.stringify({
      exercise: id,
      cases: [
        {
          uuid: uuid(n),
          description: "a pair",
          property: name,
          input: { nums: [2, 7], target: 9 },
          expected: [0, 1],
        },
      ],
    }),
  );
  for (const file of [
    "solution.ts",
    "solution.py",
    "Solution.java",
    "solution.c",
  ]) {
    await write(path.join(dir, "solutions", file), SOLUTION);
  }
}

async function writeDesign(
  id: string,
  sibling: string,
  chapter = chapterDir,
  skill = "indexing",
) {
  const dir = path.join(chapter, "exercises", id);
  await write(
    path.join(dir, "exercise.yaml"),
    stringify({
      id,
      kind: "design",
      title: "Design a service",
      difficulty: "medium",
      skills: [skill],
      sibling,
      rubric: "design-review",
    }),
  );
  await write(path.join(dir, "statement.md"), "# Design it\n\nScale it.\n");
  await write(path.join(dir, "answer.md"), "# Model answer\n\nOne design.\n");
}

/** Two sibling design exercises that practice one skill of a chapter */
async function writeDesignPair(chapter: string, skill: string) {
  await writeDesign(`${skill}-one`, `${skill}-two`, chapter, skill);
  await writeDesign(`${skill}-two`, `${skill}-one`, chapter, skill);
}

async function build() {
  const { bundle, problems } = await buildBundle(
    await trackFolders(contentDir),
  );
  return {
    bundle,
    lines: problems.map((problem) => formatProblem(problem, track)),
  };
}

const CHECKLIST = [
  {
    id: "names-the-store",
    text: "The answer names where the links are stored.",
    skill: "indexing",
    criterion: "trade-offs",
    answer: "Storage",
  },
];

/** Gives a design exercise a model answer with one part, and a point about it */
async function writeChecklist(id: string, points: unknown = CHECKLIST) {
  const dir = path.join(chapterDir, "exercises", id);
  await write(
    path.join(dir, "answer.md"),
    "# Model answer\n\n## Storage\n\nOne table.\n",
  );
  await write(path.join(dir, "checklist.yaml"), stringify(points));
}

/** Builds and returns the bundle, failing the test if there are problems */
async function built(): Promise<BuiltBundle> {
  const { bundle, lines } = await build();
  expect(lines).toEqual([]);
  if (!bundle) throw new Error("no bundle");
  return bundle;
}

/** Every item's id with its hash and version, to compare two builds */
function versionsOf(bundle: BuiltBundle) {
  const rows: [string, string, number][] = [];
  for (const t of bundle.tracks) {
    for (const chapter of t.chapters) {
      rows.push([`chapter/${chapter.id}`, chapter.hash, chapter.version]);
      for (const card of chapter.cards) {
        rows.push([`card/${card.id}`, card.hash, card.version]);
      }
      for (const exercise of chapter.exercises) {
        rows.push([`exercise/${exercise.id}`, exercise.hash, exercise.version]);
        if (exercise.kind === "design" && exercise.checklist) {
          const { hash, version } = exercise.checklist;
          rows.push([`checklist/${exercise.id}`, hash, version]);
        }
      }
    }
    for (const rubric of t.rubrics) {
      rows.push([`rubric/${rubric.id}`, rubric.hash, rubric.version]);
    }
  }
  return rows;
}

beforeEach(async () => {
  contentDir = await mkdtemp(path.join(tmpdir(), "meritory-build-"));
  track = path.join(contentDir, "dsa");
  chapterDir = path.join(track, "chapters", "arrays");
  await write(path.join(track, "track.yaml"), "id: dsa\ntitle: DSA\n");
  await write(
    path.join(chapterDir, "chapter.yaml"),
    stringify({
      id: "arrays",
      title: "Arrays",
      order: 1,
      skills: [{ id: "indexing", name: "Reading by index" }],
    }),
  );
  await write(path.join(chapterDir, "explanation.md"), "# Arrays\n\nText.\n");
  await write(
    path.join(chapterDir, "cards.yaml"),
    stringify([
      {
        id: "by-index",
        skill: "indexing",
        asks: "why",
        type: "prompt",
        prompt: "Why is reading by index fast?",
        reworded: "What makes reading by index quick?",
        points: ["The address comes from the index."],
        lesson: {
          title: "Reading by index",
          explanation: "Start plus offset.",
        },
      },
    ]),
  );
  await write(
    path.join(track, "rubrics", "coding-practice.yaml"),
    stringify({
      id: "coding-practice",
      title: "Coding practice",
      criteria: [criterion("correctness", "tests")],
      pass: { total: 3, lowest: 2 },
    }),
  );
  await write(
    path.join(track, "rubrics", "design-review.yaml"),
    stringify({
      id: "design-review",
      title: "Design review",
      criteria: [criterion("trade-offs", "self")],
      pass: { total: 3, lowest: 2 },
    }),
  );
  await writeCoding("two-sum", "pair-gap", "twoSum");
  await writeCoding("pair-gap", "two-sum", "pairGap");
  await writeDesign("url-short", "paste-bin");
  await writeDesign("paste-bin", "url-short");
  // Not tracks, or not ready, so they never reach the bundle
  await write(path.join(contentDir, "resources", "notes.yaml"), "x: [\n");
  await write(
    path.join(contentDir, "stack-decisions", "track.yaml"),
    "id: stack-decisions\ntitle: Stack decisions\n",
  );
});

afterEach(async () => {
  await rm(contentDir, { recursive: true, force: true });
});

describe("content bundle", () => {
  it("refuses to build until every item has a version", async () => {
    // Locks the cases, then drops the versions to start without any
    await lockTrack(track);
    await rm(path.join(track, "versions.json"));
    const { bundle, lines } = await build();
    expect(bundle).toBeUndefined();
    expect(lines).toEqual([
      "chapters/arrays/chapter.yaml chapter arrays has no version yet, so run pnpm content:lock",
      "chapters/arrays/cards.yaml card by-index has no version yet, so run pnpm content:lock",
      "chapters/arrays/exercises/pair-gap/exercise.yaml exercise pair-gap has no version yet, so run pnpm content:lock",
      "chapters/arrays/exercises/paste-bin/exercise.yaml exercise paste-bin has no version yet, so run pnpm content:lock",
      "chapters/arrays/exercises/two-sum/exercise.yaml exercise two-sum has no version yet, so run pnpm content:lock",
      "chapters/arrays/exercises/url-short/exercise.yaml exercise url-short has no version yet, so run pnpm content:lock",
      "rubrics/coding-practice.yaml rubric coding-practice has no version yet, so run pnpm content:lock",
      "rubrics/design-review.yaml rubric design-review has no version yet, so run pnpm content:lock",
    ]);
  });

  it("builds every item at version 1 once it's locked", async () => {
    const result = await lockTrack(track);
    expect(
      result.versions.map((v) => [path.basename(v.file), v.added]),
    ).toEqual([["versions.json", 8]]);
    const bundle = await built();
    expect(bundle.tracks.map((t) => t.id)).toEqual(["dsa"]);
    expect(
      versionsOf(bundle).map(([key, , version]) => [key, version]),
    ).toEqual([
      ["chapter/arrays", 1],
      ["card/by-index", 1],
      ["exercise/pair-gap", 1],
      ["exercise/paste-bin", 1],
      ["exercise/two-sum", 1],
      ["exercise/url-short", 1],
      ["rubric/coding-practice", 1],
      ["rubric/design-review", 1],
    ]);
    const twoSum = bundle.tracks[0]?.chapters[0]?.exercises.find(
      (e) => e.id === "two-sum",
    );
    expect(twoSum?.kind === "coding" && twoSum.cases.length).toBe(1);
    expect(bundle.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("builds a bundle that fits the bundle schema", async () => {
    await lockTrack(track);
    const bundle = await built();
    expect([...Value.Errors(Bundle, bundle)]).toEqual([]);
  });

  it("carries a track's facts, without where they were written", async () => {
    await write(
      path.join(track, "categories.yaml"),
      stringify([{ id: "code-hosting", name: "Code hosting" }]),
    );
    const fact = {
      id: "readme-limit",
      claim: "A README is cut off after 500 KiB.",
      sources: [{ url: "https://example.com/readme", title: "README" }],
      checkedOn: "2026-01-05",
    };
    await write(
      path.join(track, "facts", "code-hosting.yaml"),
      stringify({ category: "code-hosting", facts: [fact] }),
    );
    await lockTrack(track);
    const bundle = await built();
    expect([...Value.Errors(Bundle, bundle)]).toEqual([]);
    expect(bundle.tracks[0]?.facts).toEqual([
      { ...fact, category: "code-hosting" },
    ]);
  });

  it("leaves facts out of a track that has none", async () => {
    await lockTrack(track);
    const bundle = await built();
    expect(bundle.tracks[0]).not.toHaveProperty("facts");
  });

  it("leaves out reference solutions, lock files, and file paths", async () => {
    await lockTrack(track);
    const text = canonicalJson(await built());
    const lock = await readFile(
      path.join(chapterDir, "exercises", "two-sum", "cases.lock.json"),
      "utf8",
    );
    const caseHash = Object.values(JSON.parse(lock))[0] as string;
    expect(text).not.toContain("reference solution");
    expect(text).not.toContain(caseHash);
    expect(text).not.toContain(contentDir.replaceAll("\\", "\\\\"));
    expect(text).not.toContain('"dir"');
    expect(text).not.toContain('"file"');
  });

  it("writes the same bytes when built twice", async () => {
    await lockTrack(track);
    const first = canonicalJson(await built());
    const second = canonicalJson(await built());
    expect(second).toBe(first);
  });

  it("carries each chapter's look-alikes into the bundle", async () => {
    const hashingDir = path.join(track, "chapters", "hashing");
    await write(
      path.join(chapterDir, "chapter.yaml"),
      stringify({
        id: "arrays",
        title: "Arrays",
        order: 1,
        skills: [{ id: "indexing", name: "Reading by index" }],
        confusedWith: ["hashing"],
      }),
    );
    await write(
      path.join(hashingDir, "chapter.yaml"),
      stringify({
        id: "hashing",
        title: "Hashing",
        order: 2,
        skills: [{ id: "lookup", name: "Looking up by key" }],
        confusedWith: ["arrays"],
      }),
    );
    await write(
      path.join(hashingDir, "explanation.md"),
      "# Hashing\n\nText.\n",
    );
    await write(
      path.join(hashingDir, "cards.yaml"),
      stringify([
        {
          id: "key-slot",
          skill: "lookup",
          asks: "why",
          type: "prompt",
          prompt: "Why is looking up by key fast?",
          reworded: "What makes a lookup by key quick?",
          points: ["The key picks the slot."],
          lesson: {
            title: "Looking up by key",
            explanation: "Hash, then index.",
          },
        },
      ]),
    );
    await writeDesignPair(hashingDir, "lookup");
    await lockTrack(track);
    const chapters = (await built()).tracks[0]?.chapters ?? [];
    expect(chapters.map((c) => [c.id, c.confusedWith])).toEqual([
      ["arrays", ["hashing"]],
      ["hashing", ["arrays"]],
    ]);
  });

  it("changes only the edited exercise's version, after a lock", async () => {
    await lockTrack(track);
    const before = versionsOf(await built());

    await write(
      path.join(chapterDir, "exercises", "two-sum", "statement.md"),
      "# Find a pair\n\nTwo values that add up.\n",
    );
    expect((await build()).lines).toEqual([
      "chapters/arrays/exercises/two-sum/exercise.yaml exercise two-sum changed since its last version, so run pnpm content:lock",
    ]);

    const result = await lockTrack(track);
    expect(result.versions.map((v) => v.added)).toEqual([1]);
    const after = versionsOf(await built());
    const changed = after.filter(
      ([, hash], index) => hash !== before[index]?.[1],
    );
    expect(changed.map(([key, , version]) => [key, version])).toEqual([
      ["exercise/two-sum", 2],
    ]);
    expect(after.filter(([key]) => key !== "exercise/two-sum")).toEqual(
      before.filter(([key]) => key !== "exercise/two-sum"),
    );
  });

  it("gives a checklist a version of its own, and leaves every other version alone", async () => {
    // The answer the points name is locked first, so only the checklist is new
    await writeChecklist("url-short");
    await rm(path.join(chapterDir, "exercises", "url-short", "checklist.yaml"));
    await lockTrack(track);
    const before = versionsOf(await built());
    const needsLock = (why: string) => [
      `chapters/arrays/exercises/url-short/checklist.yaml checklist url-short ${why}, so run pnpm content:lock`,
    ];
    /** The checklist's version, once everything else is seen to be as it was */
    const checklistVersion = async () => {
      const rows = versionsOf(await built());
      expect(rows.filter(([key]) => !key.startsWith("checklist/"))).toEqual(
        before,
      );
      return rows
        .filter(([key]) => key.startsWith("checklist/"))
        .map(([key, , version]) => [key, version]);
    };

    await writeChecklist("url-short");
    expect((await build()).lines).toEqual(needsLock("has no version yet"));
    expect((await lockTrack(track)).versions.map((v) => v.added)).toEqual([1]);
    expect(await checklistVersion()).toEqual([["checklist/url-short", 1]]);

    for (const edit of [
      { text: "The answer names the table the links are stored in." },
      { id: "names-the-table" },
    ]) {
      await writeChecklist("url-short", [{ ...CHECKLIST[0], ...edit }]);
      expect((await build()).lines).toEqual(
        needsLock("changed since its last version"),
      );
      await writeChecklist("url-short");
      expect((await build()).lines).toEqual([]);
    }

    await writeChecklist("url-short", [
      ...CHECKLIST,
      { ...CHECKLIST[0], id: "one-table" },
    ]);
    expect((await build()).lines).toEqual(
      needsLock("changed since its last version"),
    );
    expect((await lockTrack(track)).versions.map((v) => v.added)).toEqual([1]);
    expect(await checklistVersion()).toEqual([["checklist/url-short", 2]]);
  });

  it("keeps a checklist's versions in the versions file, by its exercise", async () => {
    await writeChecklist("url-short");
    await lockTrack(track);
    const versions = JSON.parse(
      await readFile(path.join(track, "versions.json"), "utf8"),
    );
    expect(versions["checklist/url-short"]).toEqual([
      itemHash("checklist", { points: CHECKLIST }),
    ]);
    expect(versions["checklist/paste-bin"]).toBeUndefined();
  });

  it("builds the checklist in for the server, and takes it out for learners", async () => {
    await writeChecklist("url-short");
    await lockTrack(track);
    const bundle = await built();
    const exercises = bundle.tracks[0]?.chapters[0]?.exercises ?? [];
    expect(
      exercises.map((e) => [e.id, e.kind === "design" && e.checklist]),
    ).toEqual([
      ["pair-gap", false],
      ["paste-bin", undefined],
      ["two-sum", false],
      [
        "url-short",
        {
          points: CHECKLIST,
          hash: itemHash("checklist", { points: CHECKLIST }),
          version: 1,
        },
      ],
    ]);
    // The built file holds more than the schema for learners allows
    expect([...Value.Errors(Bundle, bundle)]).not.toEqual([]);

    const tracks = learnerTracks(bundle.tracks);
    const sent = { hash: bundleHash(tracks), tracks };
    expect([...Value.Errors(Bundle, sent)]).toEqual([]);
    const text = canonicalJson(sent);
    expect(text).not.toContain('"checklist"');
    expect(text).not.toContain(CHECKLIST[0]?.id);
    expect(text).not.toContain(CHECKLIST[0]?.text);
    // Each hash is of what's sent, so none shows which exercise has a checklist
    for (const exercise of tracks[0]?.chapters[0]?.exercises ?? []) {
      const { hash, version, ...content } = exercise;
      expect(itemHash("exercise", content), exercise.id).toBe(hash);
      expect(version, exercise.id).toBe(1);
    }
    expect(sent.hash).not.toBe(bundle.hash);
  });

  it("builds the same bundle for learners when only a checklist changes", async () => {
    const learners = async () =>
      canonicalJson(learnerTracks((await built()).tracks));
    await writeChecklist("url-short");
    await lockTrack(track);
    const before = await built();
    const sent = await learners();

    await writeChecklist("url-short", [
      { ...CHECKLIST[0], text: "The answer names the table." },
    ]);
    await lockTrack(track);
    expect(await learners()).toBe(sent);
    expect((await built()).hash).not.toBe(before.hash);

    await rm(path.join(chapterDir, "exercises", "url-short", "checklist.yaml"));
    expect(await learners()).toBe(sent);
  });

  it("builds a bundle with no checklist exactly as learners get it", async () => {
    await lockTrack(track);
    const bundle = await built();
    expect(canonicalJson(learnerTracks(bundle.tracks))).toBe(
      canonicalJson(bundle.tracks),
    );
  });

  it("keeps versions when a statement only gains Windows line endings", async () => {
    await lockTrack(track);
    const before = versionsOf(await built());
    await write(
      path.join(chapterDir, "exercises", "two-sum", "statement.md"),
      "# Find a pair\r\n\r\nTwo values.\r\n",
    );
    expect(versionsOf(await built())).toEqual(before);
  });

  it("records nothing new when nothing changed", async () => {
    await lockTrack(track);
    const versions = await readFile(path.join(track, "versions.json"), "utf8");
    const again = await lockTrack(track);
    expect([again.written, again.versions, again.problems]).toEqual([
      [],
      [],
      [],
    ]);
    expect(await readFile(path.join(track, "versions.json"), "utf8")).toBe(
      versions,
    );
  });

  it("won't record versions while the track has problems", async () => {
    await rm(path.join(chapterDir, "exercises", "url-short", "answer.md"));
    const result = await lockTrack(track);
    expect(result.problems.map((p) => formatProblem(p, track))).toEqual([
      "versions.json can't record versions while the track has problems",
    ]);
    expect(result.versions).toEqual([]);
    const { bundle, lines } = await build();
    expect(bundle).toBeUndefined();
    expect(lines).toContain(
      "chapters/arrays/exercises/url-short/answer.md is missing",
    );
  });

  it("leaves cases unlocked while the signature can't check them", async () => {
    const dir = path.join(chapterDir, "exercises", "two-sum");
    const file = path.join(dir, "exercise.yaml");
    const text = await readFile(file, "utf8");
    await write(file, text.replace(/type: int$/m, "type: integer"));

    await lockTrack(track);
    await expect(
      readFile(path.join(dir, "cases.lock.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves a case with a problem unlocked, so it can still be fixed", async () => {
    const dir = path.join(chapterDir, "exercises", "two-sum");
    const cases = (target: unknown) =>
      JSON.stringify({
        exercise: "two-sum",
        cases: [
          {
            uuid: uuid(1),
            description: "a pair",
            property: "twoSum",
            input: { nums: [2, 7], target },
            expected: [0, 1],
          },
        ],
      });
    await write(path.join(dir, "cases.json"), cases("9"));

    const result = await lockTrack(track);
    expect(result.problems.map((p) => formatProblem(p, track))).toContain(
      `chapters/arrays/exercises/two-sum/cases.json:1 case ${uuid(1)} input/target must be int`,
    );
    await expect(
      readFile(path.join(dir, "cases.lock.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
    // The other exercise had nothing wrong, so its case is locked
    expect(
      result.written.map((w) => path.basename(path.dirname(w.file))),
    ).toEqual(["pair-gap"]);

    await write(path.join(dir, "cases.json"), cases(9));
    const fixed = await lockTrack(track);
    expect(fixed.problems).toEqual([]);
    expect(fixed.written.map((w) => w.added)).toEqual([1]);
    await built();
  });

  it("refuses a versions file it can't read", async () => {
    await lockTrack(track);
    await write(
      path.join(track, "versions.json"),
      JSON.stringify({ "exercise/\u001b[31mx": ["nope"] }),
    );
    const { bundle, lines } = await build();
    expect(bundle).toBeUndefined();
    expect(lines).toContain(
      "versions.json must only map content items to lists of hashes",
    );
    const result = await lockTrack(track);
    expect(result.problems.map((p) => formatProblem(p, track))).toEqual([
      "versions.json must only map content items to lists of hashes",
    ]);
  });
});

describe("sample track", () => {
  const sample = () => path.join(contentDir, SAMPLE_TRACK);

  /** Copies the test track, so the folder holds the sample and one other */
  beforeEach(async () => {
    await cp(track, sample(), { recursive: true });
    await write(
      path.join(sample(), "track.yaml"),
      `id: ${SAMPLE_TRACK}\ntitle: Sample\norder: 1\n`,
    );
    await lockTrack(track);
    await lockTrack(sample());
  });

  it("is left out when there's another track", async () => {
    const both = await built();
    expect(both.tracks.map((t) => t.id)).toEqual(["dsa"]);
    await rm(sample(), { recursive: true });
    expect((await built()).hash).toBe(both.hash);
  });

  it("is built when it's the only track", async () => {
    await rm(track, { recursive: true });
    expect((await built()).tracks.map((t) => t.id)).toEqual([SAMPLE_TRACK]);
  });

  it("is still checked when it's left out", async () => {
    await rm(path.join(sample(), "chapters", "arrays", "explanation.md"));
    const { bundle, problems } = await buildBundle(
      await trackFolders(contentDir),
    );
    expect(bundle).toBeUndefined();
    expect(problems.map((p) => formatProblem(p, sample()))).toContain(
      "chapters/arrays/explanation.md is missing",
    );
  });
});

describe("certifications", () => {
  const file = () => path.join(track, "certifications.yaml");
  const badge = (change: Record<string, unknown> = {}) => ({
    id: "index-badge",
    name: "Index Badge",
    provider: "Example Arrays Academy",
    link: {
      url: "https://www.example.com/badges/index",
      text: "See the Example Arrays Academy badge page",
    },
    skills: ["indexing"],
    time: "A 20-minute quiz. Free.",
    sources: [
      { url: "https://www.example.com/badges/index", title: "Index Badge" },
    ],
    checkedOn: "2026-12-23",
    ...change,
  });
  const on = async (today: string) =>
    buildBundle(await trackFolders(contentDir), today);

  beforeEach(async () => {
    await lockTrack(track);
  });

  it("ride with their track, without file paths", async () => {
    await write(file(), stringify([badge()]));
    const { bundle, problems } = await on("2026-12-24");
    expect(problems).toEqual([]);
    expect(bundle?.tracks[0]?.certifications).toEqual([badge()]);
    expect([...Value.Errors(Bundle, bundle)]).toEqual([]);
  });

  it("need no lock, and change the bundle's hash", async () => {
    const before = await built();
    await write(file(), stringify([badge()]));
    const { bundle, problems } = await on("2026-12-24");
    expect(problems).toEqual([]);
    expect(bundle?.hash).not.toBe(before.hash);
    expect((await lockTrack(track)).versions).toEqual([]);
  });

  it("leave nothing in a track with no entries", async () => {
    expect(await built()).not.toHaveProperty("tracks.0.certifications");
    const hash = (await built()).hash;
    await write(file(), "[]\n");
    const empty = await built();
    expect(empty).not.toHaveProperty("tracks.0.certifications");
    expect(empty.hash).toBe(hash);
  });

  it("keep an entry past its recheck date, so the same files build the same bundle", async () => {
    await write(file(), stringify([badge()]));
    const fresh = await on("2026-12-24");
    const expired = await on("2027-06-23");
    expect(expired.problems).toEqual([]);
    expect(expired.bundle?.tracks[0]?.certifications).toHaveLength(1);
    expect(expired.bundle?.hash).toBe(fresh.bundle?.hash);
  });

  it("refuse a skill from another track, with its line", async () => {
    await write(
      file(),
      stringify([badge({ skills: ["indexing", "hashing"] })]),
    );
    const { bundle, problems } = await on("2026-12-24");
    expect(bundle).toBeUndefined();
    expect(problems.map((problem) => formatProblem(problem, track))).toEqual([
      "certifications.yaml:9 skill hashing is not a skill in this track",
    ]);
  });

  it("refuse a link that isn't https, and stop the lock", async () => {
    await write(
      file(),
      stringify([
        badge({
          link: { url: "http://www.example.com/badges/index", text: "See it" },
        }),
      ]),
    );
    const { bundle, problems } = await on("2026-12-24");
    expect(bundle).toBeUndefined();
    expect(problems.map((problem) => formatProblem(problem, track))).toEqual([
      "certifications.yaml:5 0/link/url must be an https link with no user name, query string, or fragment",
    ]);
    await write(path.join(chapterDir, "explanation.md"), "# Arrays\n\nNew.\n");
    expect((await lockTrack(track)).problems.map((p) => p.message)).toEqual([
      "can't record versions while the track has problems",
    ]);
  });

  it("are checked in a track with no chapters yet", async () => {
    await write(
      path.join(contentDir, "stack-decisions", "certifications.yaml"),
      stringify([badge()]),
    );
    const { bundle, problems } = await on("2026-12-24");
    expect(bundle).toBeUndefined();
    expect(problems.map((problem) => problem.message)).toEqual([
      "skill indexing is not a skill in this track",
    ]);
  });

  it("don't report every skill as unknown when a chapter didn't load", async () => {
    await write(file(), stringify([badge()]));
    await write(path.join(chapterDir, "chapter.yaml"), "id: arrays\n");
    const { problems } = await on("2026-12-24");
    expect(problems.map((problem) => problem.message)).not.toContain(
      "skill indexing is not a skill in this track",
    );
  });

  it("stay out of the bundle of another track, such as the sample on its own", async () => {
    const sample = path.join(contentDir, SAMPLE_TRACK);
    await cp(track, sample, { recursive: true });
    await write(
      path.join(sample, "track.yaml"),
      `id: ${SAMPLE_TRACK}\ntitle: Sample\n`,
    );
    await rm(path.join(sample, "certifications.yaml"), { force: true });
    await lockTrack(sample);
    await write(file(), stringify([badge()]));
    const all = await on("2026-12-24");
    expect(all.bundle?.tracks.map((t) => t.id)).toEqual(["dsa"]);
    const alone = await buildBundle([sample], "2026-12-24");
    expect(alone.problems).toEqual([]);
    expect(canonicalJson(alone.bundle)).not.toContain("index-badge");
    expect(alone.bundle).not.toHaveProperty("tracks.0.certifications");
  });
});

describe("card chapters", () => {
  const listsDir = () => path.join(track, "chapters", "lists");
  const card = (id: string, skill: string, asks: string) => ({
    id,
    skill,
    asks,
    type: "prompt",
    prompt: `Why ${id}?`,
    reworded: `What makes ${id} work?`,
    points: ["A point."],
    lesson: { title: "A lesson", explanation: "Text." },
  });
  const writeCards = (dir: string, cards: object[]) =>
    write(path.join(dir, "cards.yaml"), stringify(cards));
  const readVersionsFile = async () =>
    JSON.parse(await readFile(path.join(track, "versions.json"), "utf8"));

  beforeEach(async () => {
    await write(
      path.join(listsDir(), "chapter.yaml"),
      stringify({
        id: "lists",
        title: "Lists",
        order: 2,
        skills: [{ id: "linking", name: "Following links" }],
      }),
    );
    await write(path.join(listsDir(), "explanation.md"), "# Lists\n\nText.\n");
    await writeCards(listsDir(), [
      card("next-pointer", "linking", "why"),
      card("head-first", "linking", "what"),
    ]);
    await writeDesignPair(listsDir(), "linking");
  });

  it("records the chapter each card was locked in", async () => {
    const result = await lockTrack(track);
    expect(result.chapters.map((c) => c.added)).toEqual([3]);
    const versions = await readVersionsFile();
    expect(versions["card-chapter/by-index"]).toEqual(["arrays"]);
    expect(versions["card-chapter/head-first"]).toEqual(["lists"]);
    const again = await lockTrack(track);
    expect([again.versions, again.chapters]).toEqual([[], []]);
  });

  it("still builds from versions locked before chapters were recorded", async () => {
    await lockTrack(track);
    const versions = await readVersionsFile();
    const old = Object.fromEntries(
      Object.entries(versions).filter(([key]) => !key.startsWith("card-")),
    );
    await write(path.join(track, "versions.json"), JSON.stringify(old));
    await built();
    const result = await lockTrack(track);
    expect([result.versions, result.chapters.map((c) => c.added)]).toEqual([
      [],
      [3],
    ]);
  });

  it("refuses a card moved to another chapter until it gets a new id", async () => {
    await lockTrack(track);
    await writeCards(listsDir(), [card("next-pointer", "linking", "why")]);
    await writeCards(chapterDir, [
      card("by-index", "indexing", "why"),
      card("head-first", "indexing", "what"),
    ]);
    const moved =
      "chapters/arrays/cards.yaml card head-first was locked in chapter lists, so move it back or give it a new id";
    expect((await build()).lines).toContain(moved);
    const refused = await lockTrack(track);
    expect(refused.problems.map((p) => formatProblem(p, track))).toEqual([
      moved,
    ]);
    expect(refused.versions).toEqual([]);

    await writeCards(chapterDir, [
      card("by-index", "indexing", "why"),
      card("first-index", "indexing", "what"),
    ]);
    const relocked = await lockTrack(track);
    expect(relocked.problems).toEqual([]);
    expect((await readVersionsFile())["card-chapter/first-index"]).toEqual([
      "arrays",
    ]);
    await built();
  });
});

describe("skills with exercises", () => {
  // A second skill, with a card but no exercise yet
  beforeEach(async () => {
    await write(
      path.join(chapterDir, "chapter.yaml"),
      stringify({
        id: "arrays",
        title: "Arrays",
        order: 1,
        skills: [
          { id: "indexing", name: "Reading by index" },
          { id: "bounds", name: "Staying in bounds" },
        ],
      }),
    );
    const cards = path.join(chapterDir, "cards.yaml");
    const text = await readFile(cards, "utf8");
    await write(
      cards,
      text +
        stringify([
          {
            id: "last-index",
            skill: "bounds",
            asks: "why",
            type: "prompt",
            prompt: "Why is the last index one less than the length?",
            reworded: "What makes the last index the length minus one?",
            points: ["Indexes start at 0."],
            lesson: {
              title: "Staying in bounds",
              explanation: "Count from 0.",
            },
          },
        ]),
    );
  });

  /** Lists bounds as a skill of each of these exercises */
  async function practiceBounds(...ids: string[]) {
    for (const id of ids) {
      const file = path.join(chapterDir, "exercises", id, "exercise.yaml");
      const text = await readFile(file, "utf8");
      await write(
        file,
        text.replace("- indexing\n", "- indexing\n  - bounds\n"),
      );
    }
  }

  it("refuses a skill no exercise names", async () => {
    await lockTrack(track);
    const { bundle, lines } = await build();
    expect(bundle).toBeUndefined();
    expect(lines).toEqual([
      "chapters/arrays/chapter.yaml:7 skill bounds has no exercise",
    ]);
  });

  it("counts a skill named only by design exercises", async () => {
    await practiceBounds("url-short", "paste-bin");
    await lockTrack(track);
    await built();
  });

  it("counts a skill named only by coding exercises", async () => {
    await practiceBounds("two-sum", "pair-gap");
    await lockTrack(track);
    await built();
  });
});

describe("versionsJson", () => {
  it("keeps short lists on one line and breaks long ones", () => {
    const hash = "a".repeat(64);
    expect(
      versionsJson({ "card-chapter/x": ["arrays"], "card/x": [hash, hash] }),
    ).toBe(
      `{\n  "card-chapter/x": ["arrays"],\n  "card/x": [\n    "${hash}",\n    "${hash}"\n  ]\n}\n`,
    );
  });

  it("writes an empty file as an empty object", () => {
    expect(versionsJson({})).toBe("{}\n");
  });
});

describe("track order", () => {
  /** A track with one chapter, one card, and two design exercises, locked so it builds */
  async function smallTrack(id: string, order?: number) {
    const dir = path.join(contentDir, id);
    await write(
      path.join(dir, "track.yaml"),
      stringify({ id, title: `Track ${id}`, ...(order ? { order } : {}) }),
    );
    const chapter = path.join(dir, "chapters", `${id}-basics`);
    await write(
      path.join(chapter, "chapter.yaml"),
      stringify({
        id: `${id}-basics`,
        title: "Basics",
        order: 1,
        skills: [{ id: "basics", name: "The basics" }],
      }),
    );
    await write(path.join(chapter, "explanation.md"), "# Basics\n\nText.\n");
    await write(
      path.join(chapter, "cards.yaml"),
      await readFile(path.join(chapterDir, "cards.yaml"), "utf8").then((text) =>
        text
          .replaceAll("by-index", `${id}-card`)
          .replaceAll("indexing", "basics"),
      ),
    );
    await cp(path.join(track, "rubrics"), path.join(dir, "rubrics"), {
      recursive: true,
    });
    await writeDesignPair(chapter, "basics");
    await lockTrack(dir);
  }

  it("puts tracks in their order, then tracks without one by folder name", async () => {
    await write(
      path.join(track, "track.yaml"),
      "id: dsa\ntitle: DSA\norder: 2\n",
    );
    await lockTrack(track);
    await smallTrack("aaa");
    await smallTrack("zzz", 1);
    await smallTrack("bbb");
    const bundle = await built();
    expect(bundle.tracks.map((t) => [t.id, t.order])).toEqual([
      ["zzz", 1],
      ["dsa", 2],
      ["aaa", undefined],
      ["bbb", undefined],
    ]);
  });

  it("keeps folder order when no track has an order", async () => {
    await lockTrack(track);
    await smallTrack("aaa");
    const bundle = await built();
    expect(bundle.tracks.map((t) => t.id)).toEqual(["aaa", "dsa"]);
  });
});
