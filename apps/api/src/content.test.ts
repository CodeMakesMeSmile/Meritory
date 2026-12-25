import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { canonicalJson } from "@meritory/content";
import { MISLEADING_URLS } from "@meritory/security-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ifNoneMatchHits, loadContent } from "./content.ts";
import { builtContent } from "./test-content.ts";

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

describe("loadContent", () => {
  it("keeps the built file's exact text and its hash", async () => {
    const built = await builtContent();
    await writeFile(file, built.text);
    expect(await loadContent(file)).toEqual(built);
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
    const bundle = JSON.parse((await builtContent()).text);
    bundle.tracks[0].chapters[0].cards[0].version = 0;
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
    const bundle = JSON.parse((await builtContent()).text);
    bundle.tracks[0].title = "Edited by hand";
    await writeFile(file, canonicalJson(bundle));
    await expect(loadContent(file)).rejects.toThrow("doesn't match its hash");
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
