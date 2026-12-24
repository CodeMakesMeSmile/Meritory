import { describe, expect, it } from "vitest";
import {
  clock,
  MAX_RECORDING_SECONDS,
  recordedNote,
  recordingNote,
  spokenLength,
} from "./voice.ts";

describe("recording lengths", () => {
  it("shows minutes and seconds", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(7.9)).toBe("0:07");
    expect(clock(67)).toBe("1:07");
    expect(clock(MAX_RECORDING_SECONDS)).toBe("3:00");
    expect(clock(-4)).toBe("0:00");
  });

  it("says a length in words", () => {
    expect(spokenLength(1)).toBe("1 second");
    expect(spokenLength(42)).toBe("42 seconds");
    expect(spokenLength(60)).toBe("1 minute");
    expect(spokenLength(125)).toBe("2 minutes and 5 seconds");
  });
});

describe("recording notes", () => {
  it("name the limit and say the recording stays put", () => {
    expect(recordingNote("device")).toBe(
      "It stops by itself at 3 minutes. Recordings stay on this device and are never sent.",
    );
    expect(recordedNote("phone")).toBe(
      "You can listen once the key points show. It stays on this phone and is never sent.",
    );
  });
});
