import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clock,
  createVoiceRecorder,
  MAX_RECORDING_SECONDS,
  spokenLength,
  type VoiceCapture,
  type VoiceEnv,
  type VoiceState,
} from "./voice-recorder.ts";

/** A browser that records, with a clock and a timer the test moves by hand */
function fakeBrowser(grant: "allow" | "NotAllowedError" | "NotFoundError") {
  let time = 0;
  const ticks = new Set<() => void>();
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const captures: (VoiceCapture & { stopped: number })[] = [];
  const urls: string[] = [];
  const revoked: string[] = [];
  const asked = vi.fn();
  const env: VoiceEnv = {
    getUserMedia: async (constraints) => {
      asked(constraints);
      if (grant !== "allow") {
        throw Object.assign(new Error(grant), { name: grant });
      }
      return { getTracks: () => tracks };
    },
    createCapture: () => {
      const capture = {
        mimeType: "audio/webm",
        ondataavailable: null,
        onstop: null,
        stopped: 0,
        start: () => {},
        stop() {
          capture.stopped += 1;
          capture.ondataavailable?.({ data: new Blob(["spoken"]) });
          capture.onstop?.();
        },
      } as VoiceCapture & { stopped: number };
      captures.push(capture);
      return capture;
    },
    createUrl: () => {
      const url = `blob:meritory/${urls.length + 1}`;
      urls.push(url);
      return url;
    },
    revokeUrl: (url) => {
      revoked.push(url);
    },
    now: () => time,
    every: (_ms, run) => {
      ticks.add(run);
      return () => ticks.delete(run);
    },
  };
  /** Moves the clock, then fires every timer still running */
  const pass = (seconds: number) => {
    time += seconds * 1000;
    for (const run of [...ticks]) run();
  };
  return { env, pass, tracks, captures, urls, revoked, asked, ticks };
}

function recorderOn(browser: ReturnType<typeof fakeBrowser>) {
  const seen: VoiceState[] = [];
  const recorder = createVoiceRecorder(browser.env, (state) =>
    seen.push(state),
  );
  return { recorder, seen, last: () => seen.at(-1) };
}

afterEach(() => vi.unstubAllGlobals());

describe("a spoken answer", () => {
  it("asks for the microphone only when Record is pressed, then keeps what was said", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, seen, last } = recorderOn(browser);
    expect(browser.asked).not.toHaveBeenCalled();

    await recorder.start();
    expect(browser.asked).toHaveBeenCalledWith({ audio: true });
    expect(seen.map((state) => state.status)).toEqual(["asking", "recording"]);

    browser.pass(7);
    expect(last()).toEqual({ status: "recording", seconds: 7 });
    browser.pass(35.4);
    recorder.stop();
    expect(last()).toEqual({
      status: "recorded",
      url: "blob:meritory/1",
      seconds: 42,
    });
    // The browser's recording mark goes off as soon as it's stopped
    for (const track of browser.tracks) expect(track.stop).toHaveBeenCalled();
    expect(browser.ticks.size).toBe(0);
  });

  it("says a second only when it changes, not on every tick", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, seen } = recorderOn(browser);
    await recorder.start();
    for (let i = 0; i < 8; i++) browser.pass(0.25);
    expect(seen.filter((state) => state.status === "recording")).toEqual([
      { status: "recording", seconds: 0 },
      { status: "recording", seconds: 1 },
      { status: "recording", seconds: 2 },
    ]);
  });

  it("stops by itself at the limit and keeps the recording", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, last } = recorderOn(browser);
    await recorder.start();
    browser.pass(MAX_RECORDING_SECONDS + 5);
    expect(last()).toMatchObject({
      status: "recorded",
      seconds: MAX_RECORDING_SECONDS,
    });
    expect(browser.captures[0]?.stopped).toBe(1);
  });

  it("says the microphone is blocked when it's refused, and stays usable", async () => {
    const browser = fakeBrowser("NotAllowedError");
    const { recorder, last } = recorderOn(browser);
    await recorder.start();
    expect(last()).toEqual({ status: "blocked" });
    expect(browser.captures).toHaveLength(0);
    // Asking again is the learner's choice, by pressing Record again
    await recorder.start();
    expect(browser.asked).toHaveBeenCalledTimes(2);
  });

  it("says when no microphone could be used", async () => {
    const browser = fakeBrowser("NotFoundError");
    const { recorder, last } = recorderOn(browser);
    await recorder.start();
    expect(last()).toEqual({ status: "no_microphone" });
  });

  it("forgets a recording when it's deleted or recorded over", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, last } = recorderOn(browser);
    await recorder.start();
    browser.pass(3);
    recorder.stop();
    await recorder.start();
    expect(browser.revoked).toEqual(["blob:meritory/1"]);
    browser.pass(2);
    recorder.stop();
    expect(last()).toMatchObject({ url: "blob:meritory/2" });

    recorder.discard();
    expect(browser.revoked).toEqual(["blob:meritory/1", "blob:meritory/2"]);
    expect(last()).toEqual({ status: "idle" });
  });

  it("drops a recording that's deleted while it's still going", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, last } = recorderOn(browser);
    await recorder.start();
    browser.pass(4);
    recorder.discard();
    expect(last()).toEqual({ status: "idle" });
    expect(browser.urls).toEqual([]);
    for (const track of browser.tracks) expect(track.stop).toHaveBeenCalled();
  });

  it("lets go of everything when the card goes away, and says nothing more", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, seen } = recorderOn(browser);
    await recorder.start();
    browser.pass(5);
    recorder.stop();
    const before = seen.length;
    recorder.dispose();
    expect(browser.revoked).toEqual(["blob:meritory/1"]);
    expect(seen).toHaveLength(before);

    // A microphone granted after the card is gone is switched straight off
    const late = fakeBrowser("allow");
    const gone = recorderOn(late);
    const starting = gone.recorder.start();
    gone.recorder.dispose();
    await starting;
    expect(late.captures).toHaveLength(0);
    for (const track of late.tracks) expect(track.stop).toHaveBeenCalled();
  });

  it("gives up on a microphone that's allowed too late", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, last } = recorderOn(browser);
    const starting = recorder.start();
    // The key points were shown while the browser was still asking
    recorder.stop();
    await starting;
    expect(last()).toEqual({ status: "idle" });
    expect(browser.captures).toHaveLength(0);
    for (const track of browser.tracks) expect(track.stop).toHaveBeenCalled();
  });

  it("keeps a new recording going when an old one finishes stopping late", async () => {
    const browser = fakeBrowser("allow");
    const { recorder, last } = recorderOn(browser);
    await recorder.start();
    const first = browser.captures[0];
    const lateStop = first?.onstop;
    // A real browser reports the stop a moment after it's asked for
    if (first) first.stop = () => {};
    recorder.discard();
    for (const track of browser.tracks) track.stop.mockClear();

    await recorder.start();
    lateStop?.();
    expect(last()).toEqual({ status: "recording", seconds: 0 });
    for (const track of browser.tracks) {
      expect(track.stop).not.toHaveBeenCalled();
    }
    expect(browser.ticks.size).toBe(1);
  });

  it("never sends anything anywhere", async () => {
    const sent = vi.fn(() => {
      throw new Error("A recording tried to leave the device");
    });
    vi.stubGlobal("fetch", sent);
    vi.stubGlobal("XMLHttpRequest", sent);
    vi.stubGlobal("WebSocket", sent);
    vi.stubGlobal("EventSource", sent);
    vi.stubGlobal("navigator", { sendBeacon: sent });
    const stored = vi.fn();
    vi.stubGlobal("localStorage", { setItem: stored });
    vi.stubGlobal("indexedDB", { open: stored });

    const browser = fakeBrowser("allow");
    const { recorder } = recorderOn(browser);
    await recorder.start();
    browser.pass(10);
    recorder.stop();
    await recorder.start();
    browser.pass(MAX_RECORDING_SECONDS + 1);
    recorder.discard();
    recorder.dispose();

    expect(sent).not.toHaveBeenCalled();
    expect(stored).not.toHaveBeenCalled();
  });
});

describe("lengths", () => {
  it("shows minutes and seconds", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(7.9)).toBe("0:07");
    expect(clock(67)).toBe("1:07");
    expect(clock(MAX_RECORDING_SECONDS)).toBe("3:00");
  });

  it("says a length in words", () => {
    expect(spokenLength(1)).toBe("1 second");
    expect(spokenLength(42)).toBe("42 seconds");
    expect(spokenLength(60)).toBe("1 minute");
    expect(spokenLength(125)).toBe("2 minutes and 5 seconds");
  });
});
