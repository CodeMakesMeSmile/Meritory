import { MAX_RECORDING_SECONDS } from "@meritory/recall-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createVoiceAnswer,
  type VoiceAnswerState,
  type VoiceDevice,
} from "./voice-answer.ts";

/** A phone that records to numbered files in its cache */
function fakePhone(allowed = true) {
  const files = new Set<string>();
  let made = 0;
  let open: string | null = null;
  let seconds = 0;
  const asked = vi.fn();
  const begun = vi.fn();
  const device: VoiceDevice = {
    askPermission: async () => {
      asked();
      return allowed;
    },
    begin: async (maxSeconds) => {
      begun(maxSeconds);
      made += 1;
      open = `file:///cache/Audio/take-${made}.m4a`;
      files.add(open);
      return open;
    },
    end: async () => {
      if (!open) return null;
      const uri = open;
      open = null;
      return { uri, seconds };
    },
    remove: (uri) => {
      files.delete(uri);
    },
  };
  return {
    device,
    files,
    asked,
    begun,
    /** How long the recording says it ran */
    ran: (length: number) => {
      seconds = length;
    },
  };
}

function answerOn(phone: ReturnType<typeof fakePhone>) {
  const seen: VoiceAnswerState[] = [];
  const answer = createVoiceAnswer(phone.device, (state) => seen.push(state));
  return { answer, seen, last: () => seen.at(-1) };
}

afterEach(() => vi.unstubAllGlobals());

describe("a spoken answer on the phone", () => {
  it("asks for the microphone only when Record is pressed, then keeps the file", async () => {
    const phone = fakePhone();
    const { answer, seen, last } = answerOn(phone);
    expect(phone.asked).not.toHaveBeenCalled();

    await answer.start();
    expect(phone.asked).toHaveBeenCalledTimes(1);
    expect(phone.begun).toHaveBeenCalledWith(MAX_RECORDING_SECONDS);
    expect(seen.map((state) => state.status)).toEqual(["asking", "recording"]);

    phone.ran(41.6);
    await answer.stop();
    expect(last()).toEqual({
      status: "recorded",
      uri: "file:///cache/Audio/take-1.m4a",
      seconds: 42,
    });
    expect([...phone.files]).toEqual(["file:///cache/Audio/take-1.m4a"]);
  });

  it("says the microphone is off when it's refused, and records nothing", async () => {
    const phone = fakePhone(false);
    const { answer, last } = answerOn(phone);
    await answer.start();
    expect(last()).toEqual({ status: "blocked" });
    expect(phone.begun).not.toHaveBeenCalled();
    expect(phone.files.size).toBe(0);
  });

  it("says when the microphone can't be used", async () => {
    const phone = fakePhone();
    phone.device.begin = async () => {
      throw new Error("The microphone is in use by a call");
    };
    const { answer, last } = answerOn(phone);
    await answer.start();
    expect(last()).toEqual({ status: "no_microphone" });
  });

  it("keeps what the phone recorded when it stops at the limit", async () => {
    const phone = fakePhone();
    const { answer, last } = answerOn(phone);
    await answer.start();
    answer.finished({
      uri: "file:///cache/Audio/take-1.m4a",
      seconds: MAX_RECORDING_SECONDS + 0.4,
    });
    expect(last()).toEqual({
      status: "recorded",
      uri: "file:///cache/Audio/take-1.m4a",
      seconds: MAX_RECORDING_SECONDS,
    });
  });

  it("takes the phone's own stop report only once", async () => {
    const phone = fakePhone();
    const { answer, seen } = answerOn(phone);
    await answer.start();
    phone.ran(5);
    const stopping = answer.stop();
    // The phone also reports every stop it makes
    answer.finished({ uri: "file:///cache/Audio/take-1.m4a", seconds: 5 });
    await stopping;
    answer.finished({ uri: "file:///cache/Audio/take-1.m4a", seconds: 5 });
    expect(seen.filter((state) => state.status === "recorded")).toHaveLength(1);
  });

  it("deletes the file when it's recorded over or deleted", async () => {
    const phone = fakePhone();
    const { answer, last } = answerOn(phone);
    await answer.start();
    await answer.stop();
    await answer.start();
    expect([...phone.files]).toEqual(["file:///cache/Audio/take-2.m4a"]);
    await answer.stop();

    await answer.discard();
    expect(phone.files.size).toBe(0);
    expect(last()).toEqual({ status: "idle" });
  });

  it("deletes a recording that's thrown away while it's still going", async () => {
    const phone = fakePhone();
    const { answer, last } = answerOn(phone);
    await answer.start();
    await answer.discard();
    expect(phone.files.size).toBe(0);
    expect(last()).toEqual({ status: "idle" });
  });

  it("gives up on a microphone that's allowed too late", async () => {
    const phone = fakePhone();
    const { answer, last } = answerOn(phone);
    const starting = answer.start();
    // The key points were shown while the phone was still asking
    await answer.stop();
    await starting;
    expect(last()).toEqual({ status: "idle" });
    expect(phone.begun).not.toHaveBeenCalled();
  });

  it("leaves no file behind when the card goes away", async () => {
    const kept = fakePhone();
    const first = answerOn(kept);
    await first.answer.start();
    await first.answer.stop();
    const before = first.seen.length;
    first.answer.dispose();
    expect(kept.files.size).toBe(0);
    expect(first.seen).toHaveLength(before);

    const going = fakePhone();
    const second = answerOn(going);
    await second.answer.start();
    second.answer.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(going.files.size).toBe(0);
  });

  it("deletes the file even when the recorder has already been let go", async () => {
    const phone = fakePhone();
    const { answer } = answerOn(phone);
    await answer.start();
    expect(phone.files.size).toBe(1);
    // Closing the card releases the recorder before this runs
    phone.device.end = async () => {
      throw new Error("The recorder was released");
    };
    answer.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(phone.files.size).toBe(0);
  });

  it("never sends anything anywhere", async () => {
    const sent = vi.fn(() => {
      throw new Error("A recording tried to leave the phone");
    });
    vi.stubGlobal("fetch", sent);
    vi.stubGlobal("XMLHttpRequest", sent);
    vi.stubGlobal("WebSocket", sent);

    const phone = fakePhone();
    const { answer } = answerOn(phone);
    await answer.start();
    phone.ran(12);
    await answer.stop();
    await answer.start();
    answer.finished({
      uri: "file:///cache/Audio/take-2.m4a",
      seconds: MAX_RECORDING_SECONDS,
    });
    await answer.discard();
    answer.dispose();

    expect(sent).not.toHaveBeenCalled();
    expect(phone.files.size).toBe(0);
  });
});
