import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type BuiltBundle,
  type Bundle,
  canonicalJson,
  learnerTracks,
} from "@meritory/content";
import { bundleHash, itemHash } from "@meritory/content/node";
import { MISLEADING_URLS } from "@meritory/security-testing";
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
  CHECKLIST_EXERCISE,
  checklistEditedBundle,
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

/** What a learner is sent, read back from its text alone */
const sentIn = (content: ServedContent) => JSON.parse(content.text) as Bundle;

/** Every version a learner is sent, in the bundle's own order */
const versionsIn = (sent: Bundle) =>
  sent.tracks.flatMap((track) => [
    ...track.chapters.flatMap((chapter) => [
      [`chapter/${chapter.id}`, chapter.version],
      ...chapter.cards.map((card) => [`card/${card.id}`, card.version]),
      ...chapter.exercises.map((e) => [`exercise/${e.id}`, e.version]),
    ]),
    ...track.rubrics.map((rubric) => [`rubric/${rubric.id}`, rubric.version]),
  ]);

const checklistsIn = (content: ServedContent) =>
  content.chapters.flatMap((chapter) => chapter.checklists ?? []);

const pointsIn = (content: ServedContent) =>
  content.chapters.flatMap((chapter) =>
    (chapter.checklists ?? []).flatMap((checklist) => checklist.points),
  );

describe("loadContent", () => {
  it("reads the built file, and sends a hash of what it sends, not the build's", async () => {
    const bundle = await builtBundle();
    await writeFile(file, bundleFile(bundle));
    const loaded = await loadContent(file);
    expect(loaded).toEqual(await builtContent());
    const sent = sentIn(loaded);
    expect(sent.hash).toBe(bundleHash(sent.tracks));
    expect(loaded.hash).toBe(sent.hash);
    // The build's hash covers the checklist, so sending it would show an edit
    expect(loaded.hash).not.toBe(bundle.hash);
  });

  it("sends a bundle with no checklist exactly as it was built", async () => {
    const tracks = learnerTracks((await builtBundle()).tracks);
    const hash = bundleHash(tracks);
    const text = bundleFile({ hash, tracks });
    await writeFile(file, text);
    const loaded = await loadContent(file);
    expect(loaded.text).toBe(text);
    expect(loaded.hash).toBe(hash);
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

  it("loads a bundle built before tracks had certifications", async () => {
    const { tracks } = JSON.parse((await builtContent()).text);
    for (const track of tracks) delete track.certifications;
    const hash = createHash("sha256")
      .update(canonicalJson(tracks))
      .digest("hex");
    await writeFile(file, canonicalJson({ hash, tracks }));
    expect((await loadContent(file)).hash).toBe(hash);
  });

  it.each([
    "http://www.example.com/badges",
    "https://www.example.com/badges?ref=meritory",
    "https://www.example.com/badges#ref",
    "javascript:alert(1)",
    ...MISLEADING_URLS,
  ])("refuses a bundle whose certification links to %j", async (url) => {
    const { tracks } = JSON.parse((await builtContent()).text);
    tracks[0].certifications[0].link.url = url;
    const hash = createHash("sha256")
      .update(canonicalJson(tracks))
      .digest("hex");
    await writeFile(file, canonicalJson({ hash, tracks }));
    await expect(loadContent(file)).rejects.toThrow(
      /doesn't fit its schema[\s\S]*\/tracks\/0\/certifications\/0\/link\/url/,
    );
  });

  it("says why it refuses a link that doesn't go where it reads", async () => {
    const { tracks } = JSON.parse((await builtContent()).text);
    tracks[0].certifications[0].link.url =
      "https://evil.com\\.example.com/cert";
    const hash = createHash("sha256")
      .update(canonicalJson(tracks))
      .digest("hex");
    await writeFile(file, canonicalJson({ hash, tracks }));
    await expect(loadContent(file)).rejects.toThrow(
      "/tracks/0/certifications/0/link/url must be written the way a browser reads it, which is https://evil.com/.example.com/cert",
    );
  });

  it.each([
    ["name", "   "],
    ["provider", "Example \u202ELedger School"],
  ])(
    "refuses a bundle whose certification has the %s %j",
    async (field, text) => {
      const { tracks } = JSON.parse((await builtContent()).text);
      tracks[0].certifications[0][field] = text;
      const hash = createHash("sha256")
        .update(canonicalJson(tracks))
        .digest("hex");
      await writeFile(file, canonicalJson({ hash, tracks }));
      await expect(loadContent(file)).rejects.toThrow(
        new RegExp(
          `doesn't fit its schema[\\s\\S]*/tracks/0/certifications/0/${field} must `,
        ),
      );
    },
  );

  it("refuses a bundle whose certification has link text with nothing to read", async () => {
    const { tracks } = JSON.parse((await builtContent()).text);
    tracks[0].certifications[0].link.text = " ";
    const hash = createHash("sha256")
      .update(canonicalJson(tracks))
      .digest("hex");
    await writeFile(file, canonicalJson({ hash, tracks }));
    await expect(loadContent(file)).rejects.toThrow(
      "/tracks/0/certifications/0/link/text must have at least one letter or digit",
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
      .flatMap((e) => (e.kind === "design" ? e.checklist?.points : []))[0];
    expect(point).toBeDefined();
    if (point) point.text = "Edited by hand";
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow("doesn't match its hash");
  });

  it("refuses a checklist on a coding exercise", async () => {
    const bundle = await editable();
    const exercises = bundle.tracks[0]?.chapters[0]?.exercises ?? [];
    const coding = exercises.find((exercise) => exercise.kind === "coding");
    const [checklist] = bundle.tracks
      .flatMap((track) => track.chapters)
      .flatMap((chapter) => chapter.exercises)
      .flatMap((e) =>
        e.kind === "design" && e.checklist ? [e.checklist] : [],
      );
    expect(checklist).toBeDefined();
    Object.assign(coding ?? {}, { checklist });
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow("doesn't fit its schema");
  });
});

describe("checklists", () => {
  it("are kept for the server, by exercise", async () => {
    const { chapters } = await builtContent();
    const checklists = chapters.flatMap((chapter) => chapter.checklists ?? []);
    expect(checklists.map(({ id, version }) => [id, version])).toEqual([
      [CHECKLIST_EXERCISE, 1],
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

  it("leave every hash a learner gets as a hash of what that learner gets", async () => {
    const sent = sentIn(await builtContent());
    const exercises = sent.tracks
      .flatMap((track) => track.chapters)
      .flatMap((chapter) => chapter.exercises);
    const design = exercises.filter((exercise) => exercise.kind === "design");
    // One with a checklist and at least one without, and nothing sent tells them apart
    expect(design.map((exercise) => exercise.id)).toContain(CHECKLIST_EXERCISE);
    expect(design.length).toBeGreaterThan(1);
    for (const exercise of exercises) {
      const { hash, version, ...content } = exercise;
      expect(itemHash("exercise", content), exercise.id).toBe(hash);
    }
    expect(bundleHash(sent.tracks)).toBe(sent.hash);
  });

  it("change nothing a learner gets when only a checklist is edited", async () => {
    const [bundle, editedBundle] = [
      await builtBundle(),
      await checklistEditedBundle(),
    ];
    const [before, after] = [serveContent(bundle), serveContent(editedBundle)];
    // The edit is real, and the server knows which points it now holds
    expect(editedBundle.hash).not.toBe(bundle.hash);
    expect(pointsIn(after)).not.toEqual(pointsIn(before));
    expect(
      checklistsIn(before).map(({ id, version }) => [id, version]),
    ).toEqual([[CHECKLIST_EXERCISE, 1]]);
    expect(checklistsIn(after).map(({ id, version }) => [id, version])).toEqual(
      [[CHECKLIST_EXERCISE, 2]],
    );

    expect(after.text).toBe(before.text);
    expect(after.hash).toBe(before.hash);
    expect(sentIn(after).hash).toBe(sentIn(before).hash);
    expect(versionsIn(sentIn(after))).toEqual(versionsIn(sentIn(before)));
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
