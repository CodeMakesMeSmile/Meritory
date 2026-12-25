import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MISLEADING_URLS, URL_ATTACKS } from "@meritory/security-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTrackCertifications } from "./certifications.ts";
import { formatProblem } from "./yaml-file.ts";

const TODAY = "2026-12-24";
const SKILLS = new Set(["whole-cents", "fair-split"]);

const BADGE = `- id: ledger-badge
  name: Ledger Basics Badge
  provider: Example Ledger School
  link:
    url: https://www.example.com/badges/ledger-basics
    text: See the Example Ledger School badge page
  skills:
    - whole-cents
    - fair-split
  time: A 30-minute quiz. Free.
  retakes: You can try again 7 days after your last attempt
  studyToo: Rounding rules
  sources:
    - url: https://www.example.com/badges/ledger-basics
      title: Ledger Basics Badge
  checkedOn: 2026-12-23
`;

let track: string;

async function write(text: string, name = "certifications.yaml") {
  await mkdir(track, { recursive: true });
  await writeFile(path.join(track, name), text);
}

const withLink = (url: string) =>
  BADGE.replace(
    "    url: https://www.example.com/badges/ledger-basics\n    text:",
    `    url: ${JSON.stringify(url)}\n    text:`,
  );

const withField = (field: "name" | "provider" | "text", value: string) =>
  BADGE.replace(
    new RegExp(`^( +${field}): .*$`, "m"),
    `$1: ${JSON.stringify(value)}`,
  );

async function problemLines(
  checks: { skills?: ReadonlySet<string> } = { skills: SKILLS },
) {
  const { problems } = await loadTrackCertifications(track, {
    today: TODAY,
    ...checks,
  });
  return problems.map((problem) => formatProblem(problem, track));
}

beforeEach(async () => {
  track = await mkdtemp(path.join(tmpdir(), "meritory-certifications-"));
});

afterEach(async () => {
  await rm(track, { recursive: true, force: true });
});

describe("loadTrackCertifications", () => {
  it("loads each entry with where it's written", async () => {
    await write(`${BADGE}${BADGE.replace("ledger-badge", "second-badge")}`);

    const { certifications, problems } = await loadTrackCertifications(track, {
      today: TODAY,
      skills: SKILLS,
    });

    expect(problems).toEqual([]);
    expect(certifications).toEqual([
      expect.objectContaining({
        id: "ledger-badge",
        provider: "Example Ledger School",
        skills: ["whole-cents", "fair-split"],
        checkedOn: "2026-12-23",
        file: path.join(track, "certifications.yaml"),
        line: 1,
      }),
      expect.objectContaining({ id: "second-badge", line: 17 }),
    ]);
  });

  it("has nothing to load for a track with no file", async () => {
    expect(await loadTrackCertifications(track, { today: TODAY })).toEqual({
      certifications: [],
      problems: [],
    });
  });

  it("takes an empty list as a track with no entries", async () => {
    await write("[]\n");
    expect(await loadTrackCertifications(track, { today: TODAY })).toEqual({
      certifications: [],
      problems: [],
    });
  });

  it("keeps an entry past its recheck date for callers to hide", async () => {
    await write(BADGE.replace("2026-12-23", "2025-01-10"));
    const { certifications, problems } = await loadTrackCertifications(track, {
      today: TODAY,
      skills: SKILLS,
    });
    expect(problems).toEqual([]);
    expect(certifications.map((entry) => entry.checkedOn)).toEqual([
      "2025-01-10",
    ]);
  });

  it("leaves out the optional rows a provider gives nothing for", async () => {
    await write(
      BADGE.replace(/ {2}retakes: .*\n/, "").replace(/ {2}studyToo: .*\n/, ""),
    );
    const { certifications, problems } = await loadTrackCertifications(track, {
      today: TODAY,
      skills: SKILLS,
    });
    expect(problems).toEqual([]);
    expect(certifications[0]).not.toHaveProperty("retakes");
    expect(certifications[0]).not.toHaveProperty("studyToo");
  });

  it("refuses a skill that isn't in the track", async () => {
    await write(BADGE.replace("- fair-split", "- fair-splits"));
    expect(await problemLines()).toEqual([
      "certifications.yaml:9 skill fair-splits is not a skill in this track",
    ]);
  });

  it("doesn't check skills it wasn't given", async () => {
    await write(BADGE.replace("- fair-split", "- fair-splits"));
    expect(await problemLines({})).toEqual([]);
  });

  it("refuses a skill listed twice", async () => {
    await write(BADGE.replace("- fair-split", "- whole-cents"));
    expect(await problemLines()).toEqual([
      "certifications.yaml:9 certification ledger-badge lists skill whole-cents twice",
    ]);
  });

  it("refuses an empty list of skills", async () => {
    await write(
      BADGE.replace(
        "  skills:\n    - whole-cents\n    - fair-split\n",
        "  skills: []\n",
      ),
    );
    expect(await problemLines()).toEqual([
      "certifications.yaml:7 0/skills must not have fewer than 1 items",
    ]);
  });

  it("refuses an id used twice", async () => {
    await write(`${BADGE}${BADGE}`);
    expect(await problemLines()).toEqual([
      "certifications.yaml:17 certification ledger-badge is listed twice",
    ]);
  });

  it("points at the line of a missing date", async () => {
    await write(BADGE.replace("  checkedOn: 2026-12-23\n", ""));
    expect(await problemLines()).toEqual([
      "certifications.yaml:1 0 must have required properties checkedOn",
    ]);
  });

  it("refuses a date after today", async () => {
    await write(BADGE.replace("2026-12-23", "2026-12-25"));
    expect(await problemLines()).toEqual([
      "certifications.yaml:16 certification ledger-badge was checked on 2026-12-25, which is after today",
    ]);
  });

  it("names a field it doesn't know", async () => {
    await write(BADGE.replace("  time:", "  price: Free\n  time:"));
    expect(await problemLines()).toEqual([
      "certifications.yaml:10 0/price is not a known field",
    ]);
  });

  it("refuses retakes on a test that allows one attempt", async () => {
    await write(
      BADGE.replace("  studyToo:", "  oneAttempt: true\n  studyToo:"),
    );
    expect(await problemLines()).toEqual([
      "certifications.yaml:11 certification ledger-badge allows one attempt, so it can't have retakes",
    ]);
  });

  it.each([
    ["isn't https", "http://www.example.com/badges/ledger-basics"],
    ["has a query string", "https://www.example.com/badges?ref=meritory"],
    ["has an empty query string", "https://www.example.com/badges?"],
    ["has a fragment", "https://www.example.com/badges#utm_source=meritory"],
    ["has a user name", "https://example.com@evil.example/badges"],
    ["has a space", "https://www.example.com/a b"],
    // A plain https link to another site is a link like any other
    ...URL_ATTACKS.filter((attack) => !attack.startsWith("https://")).map(
      (attack) => ["is an attack", attack],
    ),
  ])("refuses a link that %s: %j", async (_why, url) => {
    await write(
      BADGE.replace(
        "    url: https://www.example.com/badges/ledger-basics\n    text:",
        `    url: ${JSON.stringify(url)}\n    text:`,
      ),
    );
    // Text that isn't a link at all is also reported as one
    expect(await problemLines()).toContain(
      "certifications.yaml:5 0/link/url must be an https link with no user name, query string, or fragment",
    );
  });

  it.each(MISLEADING_URLS)("refuses a link to %j", async (url) => {
    await write(withLink(url));
    const lines = await problemLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^certifications\.yaml:5 0\/link\/url must /);
  });

  it.each([
    [
      "https://evil.com\\.example.com/cert",
      "must be written the way a browser reads it, which is https://evil.com/.example.com/cert",
    ],
    [
      "https://\u0435xample.com/cert",
      "must be written the way a browser reads it, which is https://xn--xample-2of.com/cert",
    ],
    [
      "https://www.exa\u200Bmple.com/cert",
      "must be written the way a browser reads it, which is https://www.example.com/cert",
    ],
    [
      "https://www.example.com/ce\u202Ert",
      "must be written the way a browser reads it, which is https://www.example.com/ce%E2%80%AErt",
    ],
    [
      "https://WWW.Example.com/cert",
      "must be written the way a browser reads it, which is https://www.example.com/cert",
    ],
    [
      "https://www.example.com:443/cert",
      "must be written the way a browser reads it, which is https://www.example.com/cert",
    ],
    [
      "https://www.example.com/a/../cert",
      "must be written the way a browser reads it, which is https://www.example.com/cert",
    ],
    [
      "https://localhost/",
      "must go to a named host like www.example.com, not an IP address or localhost",
    ],
    [
      "https://127.0.0.1/",
      "must go to a named host like www.example.com, not an IP address or localhost",
    ],
    [
      "https://[::1]/",
      "must go to a named host like www.example.com, not an IP address or localhost",
    ],
    [
      "https://www.example.com/a;utm_source=x",
      "must not have a semicolon, an equals sign, or an ampersand in its path, where tracking codes can go",
    ],
    [
      "https://www.example.com/a/utm_source=x&utm_medium=y",
      "must not have a semicolon, an equals sign, or an ampersand in its path, where tracking codes can go",
    ],
  ])("says why it refuses a link to %j", async (url, reason) => {
    await write(withLink(url));
    expect(await problemLines()).toEqual([
      `certifications.yaml:5 0/link/url ${reason}`,
    ]);
  });

  it.each([
    "https://example.com",
    "https://example.com/",
    "https://www.example.com/badges/ledger-basics/",
    "https://training.example-school.org/training/intro-to-ledgers-101/",
    "https://www.example.com/skills-verification/problem_solving_basic",
    "https://learn.example.com/learn/94T2BEN85A/Cloud-Essentials/8D79F3AVR7",
    "https://www.example.com/courses/2026/ledger.html",
    "https://www.example.com/a%20b/(c)/@d/e:f,g+h~i",
    "https://www.example.com:8443/badges",
    `https://www.example.com/${"a".repeat(2048 - 24)}`,
  ])("takes a link to %s", async (url) => {
    await write(withLink(url));
    expect(await problemLines()).toEqual([]);
  });

  it("refuses a link over 2048 characters", async () => {
    await write(withLink(`https://www.example.com/${"a".repeat(2048 - 23)}`));
    expect(await problemLines()).toEqual([
      "certifications.yaml:5 0/link/url must not have more than 2048 characters",
    ]);
  });

  it.each([
    ["name", 2],
    ["provider", 3],
    ["text", 6],
  ] as const)("refuses a %s with nothing to read", async (field, line) => {
    const where = field === "text" ? "link/text" : field;
    for (const blank of ["   ", "\t", "...", "- / -"]) {
      await write(withField(field, blank));
      expect(await problemLines(), blank).toEqual([
        `certifications.yaml:${line} 0/${where} must have at least one letter or digit`,
      ]);
    }
  });

  it.each([
    ["name", 2],
    ["provider", 3],
    ["text", 6],
  ] as const)("refuses a %s with a hidden character", async (field, line) => {
    const where = field === "text" ? "link/text" : field;
    const hidden = [
      "\u061C",
      "\u200B",
      "\u200C",
      "\u200D",
      "\u200E",
      "\u200F",
      "\u202A",
      "\u202B",
      "\u202C",
      "\u202D",
      "\u202E",
      "\u2066",
      "\u2067",
      "\u2068",
      "\u2069",
      "\uFEFF",
    ];
    for (const mark of hidden) {
      await write(withField(field, `Ledger ${mark}Basics`));
      expect(await problemLines(), JSON.stringify(mark)).toEqual([
        `certifications.yaml:${line} 0/${where} must not hold zero width or text direction characters`,
      ]);
    }
  });

  it.each([
    "Ledger Basics Badge",
    "C",
    "101",
    "R\u00E9sum\u00E9 d'\u00E9cole (niveau 2)",
    "\u5E33\u7C3F\u306E\u57FA\u790E",
  ])("takes %j as a name, a provider, and link text", async (text) => {
    await write(
      withField("text", text)
        .replace(/^( +name): .*$/m, `$1: ${JSON.stringify(text)}`)
        .replace(/^( +provider): .*$/m, `$1: ${JSON.stringify(text)}`),
    );
    expect(await problemLines()).toEqual([]);
  });

  it.each(["certifications.yml", "certifications.YML", "Certifications.yml"])(
    "says a file named %s isn't read",
    async (name) => {
      await write(BADGE, name);
      const { certifications, problems } = await loadTrackCertifications(
        track,
        {
          today: TODAY,
          skills: SKILLS,
        },
      );
      expect(certifications).toEqual([]);
      expect(problems.map((problem) => formatProblem(problem, track))).toEqual([
        `${name} must end in .yaml, or it isn't read`,
      ]);
    },
  );

  it("refuses a source that isn't https", async () => {
    await write(
      BADGE.replace(
        "    - url: https://www.example.com/badges/ledger-basics",
        "    - url: http://www.example.com/badges/ledger-basics",
      ),
    );
    expect(await problemLines()).toEqual([
      "certifications.yaml:14 0/sources/0/url must be an https link with no user name",
    ]);
  });

  it("needs at least one source", async () => {
    await write(
      BADGE.replace(
        / {2}sources:\n {4}- url: .*\n {6}title: .*\n/,
        "  sources: []\n",
      ),
    );
    expect(await problemLines()).toEqual([
      "certifications.yaml:13 0/sources must not have fewer than 1 items",
    ]);
  });

  it("reports YAML that doesn't parse, with its line", async () => {
    await write(BADGE.replace("  checkedOn:", "  name: twice\n  checkedOn:"));
    const lines = await problemLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^certifications\.yaml:16 Map keys must be unique/,
    );
  });
});
