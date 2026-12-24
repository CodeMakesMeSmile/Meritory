import { describe, expect, it } from "vitest";
import { readOptions } from "./options.ts";

describe("readOptions", () => {
  it("defaults to 3 runs and the whole model answer, with no model", () => {
    expect(readOptions([])).toEqual({
      options: {
        kit: undefined,
        lessons: undefined,
        model: undefined,
        runs: 3,
        context: "whole",
        maxUsd: undefined,
        out: undefined,
        dryRun: false,
        report: false,
      },
    });
  });

  it("reads every flag, after a lone -- too", () => {
    const read = readOptions([
      "--",
      "--kit=kit",
      "--lessons",
      "lessons",
      "--model",
      "some-model-1.5",
      "--runs",
      "1",
      "--context",
      "parts",
      "--max-usd",
      "0.25",
      "--out",
      "results",
      "--dry-run",
    ]);
    expect(read).toEqual({
      options: {
        kit: "kit",
        lessons: "lessons",
        model: "some-model-1.5",
        runs: 1,
        context: "parts",
        maxUsd: 0.25,
        out: "results",
        dryRun: true,
        report: false,
      },
    });
  });

  it.each([
    [["--runs", "2"], /odd number/],
    [["--runs", "0"], /odd number/],
    [["--runs", "many"], /odd number/],
    [["--context", "some"], /whole or parts/],
    [["--model", "../elsewhere"], /model id/],
    [["--model", ""], /model id/],
    [["--max-usd", "0"], /above 0/],
    [["--max-usd=-1"], /above 0/],
    [["--max-usd", "lots"], /above 0/],
    [["--max-usd", "Infinity"], /above 0/],
    [["--dry-run", "--report", "--model", "m"], /can't be used together/],
    [["--report"], /needs --model/],
    [["--yes"], /Unknown option/],
    [["extra"], /positional/i],
  ])("refuses %j", (argv, message) => {
    expect(readOptions(argv).error).toMatch(message);
  });
});
