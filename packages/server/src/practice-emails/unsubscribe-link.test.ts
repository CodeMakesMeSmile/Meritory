import { createHmac, randomBytes } from "node:crypto";
import {
  CONTROL_ATTACKS,
  SQL_ATTACKS,
  URL_ATTACKS,
} from "@meritory/security-testing";
import { describe, expect, it } from "vitest";
import {
  createUnsubscribeLinks,
  UNSUBSCRIBE_PATH,
} from "./unsubscribe-link.ts";

const API = "https://meritory.test/api";
const ROWAN = "0b6f8f1e-6d2a-4c47-9a39-2f4a1c1d5e10";
const SAM = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const mailKey = randomBytes(32);
const links = createUnsubscribeLinks(mailKey, API);
const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
const token = (userId: string, kind: "summary" | "reminder") =>
  tokenOf(links.url({ userId, kind }));

describe("unsubscribe links", () => {
  it("sit under the public API, with the token as the last part", () => {
    const url = links.url({ userId: ROWAN, kind: "summary" });
    expect(url.startsWith(`${API}${UNSUBSCRIBE_PATH}/`)).toBe(true);
    expect(tokenOf(url)).toMatch(
      new RegExp(`^v1\\.summary\\.${ROWAN}\\.[A-Za-z0-9_-]{43}$`),
    );
  });

  it("read back as the same learner and email", () => {
    for (const kind of ["summary", "reminder"] as const) {
      for (const userId of [ROWAN, SAM]) {
        expect(links.read(token(userId, kind))).toEqual({ userId, kind });
      }
    }
  });

  it("are the same each time, so a retried send carries the same link", () => {
    const target = { userId: ROWAN, kind: "summary" as const };
    expect(links.url(target)).toBe(links.url(target));
  });

  it("refuse a token for another email or another learner", () => {
    const summary = token(ROWAN, "summary");
    expect(links.read(summary.replace("summary", "reminder"))).toBeNull();
    expect(links.read(summary.replace(ROWAN, SAM))).toBeNull();
    // Another email's signature on this one
    const [, , , reminderMac] = token(ROWAN, "reminder").split(".");
    expect(links.read(`v1.summary.${ROWAN}.${reminderMac}`)).toBeNull();
  });

  it("refuse any change to a token, even one that decodes the same", () => {
    const good = token(ROWAN, "summary");
    const last = good.at(-1) === "A" ? "B" : "A";
    for (const bad of [
      `${good.slice(0, -1)}${last}`,
      good.slice(0, -1),
      `${good}A`,
      `${good}=`,
      `${good} `,
      `${good}\n`,
      ` ${good}`,
      good.toUpperCase(),
      good.replace("v1.", "v2."),
      good.replace("v1.", ""),
      good.slice(0, good.lastIndexOf(".")),
      `${good.slice(0, good.lastIndexOf("."))}.`,
    ]) {
      expect(links.read(bad)).toBeNull();
    }
  });

  it("refuse a token signed with another key, or with the mail key itself", () => {
    const other = createUnsubscribeLinks(randomBytes(32), API);
    expect(
      links.read(tokenOf(other.url({ userId: ROWAN, kind: "summary" }))),
    ).toBeNull();
    const signed = `v1.summary.${ROWAN}`;
    const direct = createHmac("sha256", mailKey)
      .update(signed)
      .digest("base64url");
    expect(links.read(`${signed}.${direct}`)).toBeNull();
  });

  it("refuse junk and attack strings", () => {
    for (const junk of [
      "",
      ".",
      "...",
      "not-a-real-token",
      "v1.summary",
      `v1.summary.${ROWAN}`,
      "a".repeat(10_000),
      ...SQL_ATTACKS,
      ...URL_ATTACKS,
      ...CONTROL_ATTACKS,
    ]) {
      expect(links.read(junk)).toBeNull();
    }
  });

  it("only sign a real user id, so nothing else can ride in a link", () => {
    for (const userId of ["", "preview", `${ROWAN}/../me`, ...SQL_ATTACKS]) {
      expect(() => links.url({ userId, kind: "summary" })).toThrow();
    }
  });

  it("hold the user id and the email's name, never an address", () => {
    const url = links.url({ userId: ROWAN, kind: "reminder" });
    expect(url).not.toContain("@");
    expect(decodeURIComponent(url)).toBe(url);
  });
});
