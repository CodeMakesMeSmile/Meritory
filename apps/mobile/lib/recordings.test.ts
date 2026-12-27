import { describe, expect, it } from "vitest";
import { forgetRecordings, RECORDING_FOLDERS } from "./recordings";

describe("forgetRecordings", () => {
  it("removes the recorder's folder on each platform", () => {
    const removed: string[] = [];
    forgetRecordings({ remove: (folder) => removed.push(folder) });
    expect(removed).toEqual(["Audio", "ExpoAudio"]);
    expect(removed).toEqual([...RECORDING_FOLDERS]);
  });

  it("still removes the other folder when one won't go", () => {
    const removed: string[] = [];
    expect(() =>
      forgetRecordings({
        remove(folder) {
          if (folder === "Audio") throw new Error("busy");
          removed.push(folder);
        },
      }),
    ).not.toThrow();
    expect(removed).toEqual(["ExpoAudio"]);
  });

  it("never reaches outside its own folders", () => {
    const removed: string[] = [];
    forgetRecordings({ remove: (folder) => removed.push(folder) });
    for (const folder of removed) expect(folder).toMatch(/^[A-Za-z]+$/);
  });
});
