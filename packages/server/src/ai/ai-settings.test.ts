import { describe, expect, it } from "vitest";
import { isOwner, monthStart, readAiSettings } from "./ai-settings.ts";

describe("AI settings", () => {
  it("is off with no owner, and caps at $2 by default", () => {
    expect(readAiSettings({})).toEqual({
      ownerEmail: null,
      monthlyCapMicroUsd: 2_000_000,
    });
  });

  it("matches the owner however the address is typed", () => {
    const settings = readAiSettings({ OWNER_EMAIL: " Rowan@Meritory.test " });
    expect(isOwner("rowan@meritory.test", settings)).toBe(true);
    expect(isOwner("ROWAN@meritory.test", settings)).toBe(true);
    expect(isOwner("someone@meritory.test", settings)).toBe(false);
    // A look-alike that only contains the owner's address
    expect(isOwner("rowan@meritory.test.example", settings)).toBe(false);
  });

  it("turns everyone away when no owner is set", () => {
    expect(isOwner("rowan@meritory.test", readAiSettings({}))).toBe(false);
  });

  it("reads the cap in dollars", () => {
    expect(
      readAiSettings({ AI_MONTHLY_CAP_USD: "0.5" }).monthlyCapMicroUsd,
    ).toBe(500_000);
    expect(readAiSettings({ AI_MONTHLY_CAP_USD: "0" }).monthlyCapMicroUsd).toBe(
      0,
    );
  });

  it.each([
    [{ OWNER_EMAIL: "not an email" }, /OWNER_EMAIL/],
    [{ AI_MONTHLY_CAP_USD: "lots" }, /AI_MONTHLY_CAP_USD/],
    [{ AI_MONTHLY_CAP_USD: "-1" }, /AI_MONTHLY_CAP_USD/],
  ])("refuses a bad setting %o", (env, message) => {
    expect(() => readAiSettings(env)).toThrow(message);
  });

  it("starts each month at midnight UTC on the first", () => {
    expect(monthStart(new Date("2026-12-23T03:00:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(monthStart(new Date("2027-01-01T00:00:00Z")).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});
