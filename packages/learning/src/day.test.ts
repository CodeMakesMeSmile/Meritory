import { describe, expect, it } from "vitest";
import {
  isKnownTimeZone,
  nextRecallDayStart,
  recallDay,
  recallDayStart,
} from "./day.ts";

const at = (iso: string) => new Date(iso);

describe("recallDayStart", () => {
  it("starts the day at 4 a.m. local time", () => {
    // 9 a.m. in Toronto, which is UTC-5 in November
    expect(
      recallDayStart(at("2026-11-19T14:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-11-19T09:00:00Z"));
  });

  it("counts the small hours toward the day before", () => {
    // 1 a.m. in Toronto
    expect(
      recallDayStart(at("2026-11-20T06:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-11-19T09:00:00Z"));
  });

  it("turns over exactly at 4 a.m.", () => {
    const four = at("2026-11-20T09:00:00Z");
    expect(recallDayStart(four, "America/Toronto")).toEqual(four);
    expect(
      recallDayStart(new Date(four.getTime() - 1), "America/Toronto"),
    ).toEqual(at("2026-11-19T09:00:00Z"));
  });

  it("follows the clock change in spring and fall", () => {
    // Clocks go forward on 2026-03-08 and back on 2026-11-01 in Toronto
    expect(
      recallDayStart(at("2026-03-08T12:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-03-08T08:00:00Z"));
    expect(
      recallDayStart(at("2026-11-01T12:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-11-01T09:00:00Z"));
  });

  it("starts after the gap when the clocks skip the start hour", () => {
    // 2 a.m. doesn't exist in Toronto on 2026-03-08, so the day starts at 3 a.m.
    const toronto = at("2026-03-08T07:00:00Z");
    expect(recallDayStart(toronto, "America/Toronto", 2)).toEqual(toronto);
    expect(
      recallDayStart(new Date(toronto.getTime() - 1), "America/Toronto", 2),
    ).toEqual(at("2026-03-07T07:00:00Z"));
    expect(
      nextRecallDayStart(at("2026-03-07T07:00:00Z"), "America/Toronto", 2),
    ).toEqual(toronto);
    // Midnight doesn't exist in Santiago on 2026-09-06
    const santiago = at("2026-09-06T04:00:00Z");
    expect(recallDayStart(santiago, "America/Santiago", 0)).toEqual(santiago);
    expect(
      recallDayStart(at("2026-09-06T15:00:00Z"), "America/Santiago", 0),
    ).toEqual(santiago);
    // 2 a.m. doesn't exist in Berlin on 2026-03-29
    expect(
      recallDayStart(at("2026-03-29T12:00:00Z"), "Europe/Berlin", 2),
    ).toEqual(at("2026-03-29T01:00:00Z"));
  });

  it("starts at the first of two when the clocks repeat the start hour", () => {
    // 2 a.m. comes twice in Berlin on 2026-10-25, at midnight and 1 a.m. UTC
    const first = at("2026-10-25T00:00:00Z");
    for (const now of ["00:00:00", "00:30:00", "01:00:00", "01:30:00"]) {
      expect(
        recallDayStart(at(`2026-10-25T${now}Z`), "Europe/Berlin", 2),
      ).toEqual(first);
    }
    expect(
      recallDayStart(new Date(first.getTime() - 1), "Europe/Berlin", 2),
    ).toEqual(at("2026-10-24T00:00:00Z"));
    expect(
      nextRecallDayStart(at("2026-10-24T00:00:00Z"), "Europe/Berlin", 2),
    ).toEqual(first);
  });

  it("starts the minute the clocks land in a zone with a 45 minute offset", () => {
    // Chatham jumps from 2:45 a.m. to 3:45 a.m. on 2026-09-27, so 3 a.m. is skipped
    const landed = at("2026-09-26T14:00:00Z");
    expect(recallDayStart(landed, "Pacific/Chatham", 3)).toEqual(landed);
    expect(
      recallDayStart(at("2026-09-26T20:00:00Z"), "Pacific/Chatham", 3),
    ).toEqual(landed);
  });

  it("names each day once when the clocks skip the last hour of a date", () => {
    // Nuuk jumps from 11 p.m. on 2026-03-28 straight to midnight
    const landed = at("2026-03-29T01:00:00Z");
    expect(recallDay(landed, "America/Nuuk", 23)).toEqual({
      start: landed,
      date: "2026-03-28",
    });
    expect(recallDay(at("2026-03-29T23:30:00Z"), "America/Nuuk", 23)).toEqual({
      start: landed,
      date: "2026-03-28",
    });
    expect(recallDay(at("2026-03-30T00:00:00Z"), "America/Nuuk", 23).date).toBe(
      "2026-03-29",
    );
  });

  it("steps over a date the zone never had", () => {
    // Samoa went from 2011-12-29 straight to 2011-12-31
    const before = at("2011-12-29T20:00:00Z");
    expect(recallDay(at("2011-12-30T10:01:00Z"), "Pacific/Apia", 10)).toEqual({
      start: before,
      date: "2011-12-29",
    });
    expect(nextRecallDayStart(before, "Pacific/Apia", 10)).toEqual(
      at("2011-12-30T20:00:00Z"),
    );
    expect(recallDay(at("2011-12-30T20:00:00Z"), "Pacific/Apia", 10).date).toBe(
      "2011-12-31",
    );
  });

  it("works for zones ahead of UTC and with half hours", () => {
    expect(recallDayStart(at("2026-11-19T02:00:00Z"), "Asia/Kolkata")).toEqual(
      at("2026-11-18T22:30:00Z"),
    );
    expect(recallDayStart(at("2026-11-19T12:00:00Z"), "UTC")).toEqual(
      at("2026-11-19T04:00:00Z"),
    );
  });
});

describe("nextRecallDayStart", () => {
  it("finds the next 4 a.m. local time", () => {
    expect(
      nextRecallDayStart(at("2026-11-19T09:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-11-20T09:00:00Z"));
  });

  it("is 23 or 25 hours on across a clock change", () => {
    // The day of 2026-03-07 is followed by the short day of 2026-03-08
    expect(
      nextRecallDayStart(at("2026-03-07T09:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-03-08T08:00:00Z"));
    expect(
      nextRecallDayStart(at("2026-10-31T08:00:00Z"), "America/Toronto"),
    ).toEqual(at("2026-11-01T09:00:00Z"));
  });
});

describe("isKnownTimeZone", () => {
  it("accepts IANA names, old and new, and refuses anything else", () => {
    for (const name of [
      "America/Toronto",
      "UTC",
      "Asia/Kolkata",
      "Asia/Calcutta",
    ]) {
      expect(isKnownTimeZone(name), name).toBe(true);
    }
    expect(isKnownTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isKnownTimeZone("'; drop table users; --")).toBe(false);
  });
});
