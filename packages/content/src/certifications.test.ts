import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { URL_ATTACKS } from "@meritory/security-testing";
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

async function write(text: string) {
  await mkdir(track, { recursive: true });
  await writeFile(path.join(track, "certifications.yaml"), text);
}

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
