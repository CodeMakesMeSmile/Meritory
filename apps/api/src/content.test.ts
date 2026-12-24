import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type BuiltBundle,
  canonicalJson,
  learnerTracks,
} from "@meritory/content";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ifNoneMatchHits,
  loadContent,
  type ServedContent,
  serveContent,
} from "./content.ts";
import {
  builtBundle,
  builtContent,
  bundleFile,
  lessonContent,
} from "./test-content.ts";

// Building the whole curriculum can take longer than one test's time limit when every file runs at once
beforeAll(async () => {
  await builtContent();
}, 60000);

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "meritory-content-"));
  file = path.join(dir, "bundle.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A copy of the built sample that can be edited, as it's read from its file */
const editable = async () =>
  JSON.parse(bundleFile(await builtBundle())) as BuiltBundle;

const hashOf = (tracks: unknown) =>
  createHash("sha256").update(canonicalJson(tracks)).digest("hex");

const pointsIn = (content: ServedContent) =>
  content.chapters.flatMap((chapter) =>
    (chapter.checklists ?? []).flatMap((checklist) => checklist.points),
  );

describe("loadContent", () => {
  it("reads the built file, and keeps the build's hash", async () => {
    const bundle = await builtBundle();
    await writeFile(file, bundleFile(bundle));
    const loaded = await loadContent(file);
    expect(loaded).toEqual(await builtContent());
    expect(loaded.hash).toBe(bundle.hash);
    expect(JSON.parse(loaded.text).hash).toBe(bundle.hash);
  });

  it("sends a bundle with no checklist exactly as it was built", async () => {
    const tracks = learnerTracks((await builtBundle()).tracks);
    const text = bundleFile({ hash: hashOf(tracks), tracks });
    await writeFile(file, text);
    const loaded = await loadContent(file);
    expect(loaded.text).toBe(text);
    expect(pointsIn(loaded)).toEqual([]);
  });

  it("says how to build a missing bundle", async () => {
    await expect(loadContent(file)).rejects.toThrow(
      `No content bundle at ${file}. Build it with pnpm content:build.`,
    );
  });

  it("refuses a file that isn't JSON", async () => {
    await writeFile(file, "{ not json");
    await expect(loadContent(file)).rejects.toThrow("isn't valid JSON");
  });

  it("refuses a bundle that doesn't fit the schema, naming where", async () => {
    const bundle = await editable();
    const card = bundle.tracks[0]?.chapters[0]?.cards[0];
    if (card) card.version = 0;
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow(
      /doesn't fit its schema[\s\S]*\/tracks\/0\/chapters\/0\/cards\/0/,
    );
  });

  it("refuses a bundle edited after it was built", async () => {
    const bundle = await editable();
    const [track] = bundle.tracks;
    if (track) track.title = "Edited by hand";
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow("doesn't match its hash");
  });

  it("refuses a bundle whose checklist was edited after it was built", async () => {
    const bundle = await editable();
    const point = bundle.tracks
      .flatMap((track) => track.chapters)
      .flatMap((chapter) => chapter.exercises)
      .flatMap((e) => (e.kind === "design" ? (e.checklist ?? []) : []))[0];
    expect(point).toBeDefined();
    if (point) point.text = "Edited by hand";
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow("doesn't match its hash");
  });

  it("refuses a checklist on a coding exercise", async () => {
    const bundle = await editable();
    const exercises = bundle.tracks[0]?.chapters[0]?.exercises ?? [];
    const coding = exercises.find((exercise) => exercise.kind === "coding");
    Object.assign(coding ?? {}, { checklist: pointsIn(await builtContent()) });
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow("doesn't fit its schema");
  });
});

describe("checklists", () => {
  it("are kept for the server, by exercise", async () => {
    const { chapters } = await builtContent();
    const checklists = chapters.flatMap((chapter) => chapter.checklists ?? []);
    expect(checklists.map((checklist) => checklist.id)).toEqual([
      "group-trip-costs",
    ]);
    const points = pointsIn(await builtContent());
    expect(points.length).toBeGreaterThan(0);
    for (const point of points) {
      expect(Object.keys(point).sort()).toEqual([
        "answer",
        "criterion",
        "id",
        "skill",
        "text",
      ]);
    }
  });

  it.each([
    ["the sample an account that isn't approved gets", builtContent],
    ["the lessons an approved account gets", lessonContent],
  ])("are never in the text sent for %s", async (_name, served) => {
    const content = await served();
    const points = pointsIn(content);
    expect(points.length).toBeGreaterThan(0);
    expect(content.text).not.toContain('"checklist"');
    for (const point of points) {
      expect(content.text).not.toContain(point.id);
      // As it would look inside a JSON string
      expect(content.text).not.toContain(
        JSON.stringify(point.text).slice(1, -1),
      );
    }
    // The exercise itself is still sent
    expect(content.text).toContain('"id":"group-trip-costs"');
  });

  it("stops a field that learners aren't sent from getting out", async () => {
    const bundle = await editable();
    Object.assign(bundle.tracks[0]?.chapters[0]?.exercises[0] ?? {}, {
      notes: "For the server only",
    });
    expect(() => serveContent(bundle)).toThrow(
      "holds a field that learners aren't sent",
    );
  });
});

describe("ifNoneMatchHits", () => {
  const tag = "abc123";

  it.each([
    ["the same tag", '"abc123"'],
    ["the weak form", 'W/"abc123"'],
    ["one of a list", '"old", W/"abc123" , "older"'],
    ["any tag", "*"],
    ["any tag with spaces", " * "],
  ])("matches %s", (_name, header) => {
    expect(ifNoneMatchHits(header, tag)).toBe(true);
  });

  it.each([
    ["no header", undefined],
    ["an empty header", ""],
    ["another tag", '"def456"'],
    ["a tag the hash only starts with", '"abc"'],
    ["a tag that only starts with the hash", '"abc1234"'],
    ["a tag without quotes", "abc123"],
    ["a comma inside another tag", '"abc123,x"'],
  ])("doesn't match %s", (_name, header) => {
    expect(ifNoneMatchHits(header, tag)).toBe(false);
  });

  it("reads a header sent more than once", () => {
    expect(ifNoneMatchHits(['"old"', '"abc123"'], tag)).toBe(true);
  });
});

describe("a chapter's skills", () => {
  it("shares out every card and exercise in the chapter", async () => {
    const { chapters } = await builtContent();
    for (const { skills = [], cards, exercises = [] } of chapters) {
      expect(skills.flatMap((skill) => skill.cards).sort()).toEqual(
        cards.map((card) => card.id).sort(),
      );
      // An exercise can belong to several skills
      expect(
        [...new Set(skills.flatMap((skill) => skill.exercises))].sort(),
      ).toEqual(exercises.map((exercise) => exercise.id).sort());
    }
  });
});
