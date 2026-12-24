/** A spoken answer stops by itself here, so one card never holds much memory */
export const MAX_RECORDING_SECONDS = 180;

export type VoiceState =
  | { status: "idle" }
  /** The browser is asking for the microphone */
  | { status: "asking" }
  | { status: "recording"; seconds: number }
  | { status: "recorded"; url: string; seconds: number }
  /** The person, the browser, or the site's policy refused the microphone */
  | { status: "blocked" }
  | { status: "no_microphone" };

interface VoiceTrack {
  stop(): void;
}

export interface VoiceStream {
  getTracks(): VoiceTrack[];
}

export interface VoiceCapture {
  readonly mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  start(): void;
  stop(): void;
}

/** What recording needs from the browser, so tests can stand in for it */
export interface VoiceEnv {
  getUserMedia(constraints: { audio: true }): Promise<VoiceStream>;
  createCapture(stream: VoiceStream): VoiceCapture;
  createUrl(blob: Blob): string;
  revokeUrl(url: string): void;
  now(): number;
  /** Runs on a timer until the returned function is called */
  every(ms: number, run: () => void): () => void;
}

/** The browser's own recording, or null where it can't record */
export function browserVoiceEnv(): VoiceEnv | null {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.mediaDevices?.getUserMedia !== "function" ||
    typeof MediaRecorder === "undefined"
  ) {
    return null;
  }
  return {
    getUserMedia: (constraints) =>
      navigator.mediaDevices.getUserMedia(constraints),
    createCapture: (stream) => {
      const recorder = new MediaRecorder(stream as MediaStream);
      const capture: VoiceCapture = {
        get mimeType() {
          return recorder.mimeType;
        },
        ondataavailable: null,
        onstop: null,
        start: () => recorder.start(),
        // Already stopped once the microphone's tracks end
        stop: () => {
          if (recorder.state !== "inactive") recorder.stop();
        },
      };
      recorder.addEventListener("dataavailable", (event) =>
        capture.ondataavailable?.({ data: event.data }),
      );
      recorder.addEventListener("stop", () => capture.onstop?.());
      return capture;
    },
    createUrl: (blob) => URL.createObjectURL(blob),
    revokeUrl: (url) => URL.revokeObjectURL(url),
    now: () => Date.now(),
    every: (ms, run) => {
      const timer = window.setInterval(run, ms);
      return () => window.clearInterval(timer);
    },
  };
}

const REFUSED = new Set(["NotAllowedError", "SecurityError"]);

/** 67 seconds as 1:07 */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The same length said in words, for a screen reader */
export function spokenLength(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  const said = (count: number, unit: string) =>
    `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (minutes === 0) return said(rest, "second");
  return rest === 0
    ? said(minutes, "minute")
    : `${said(minutes, "minute")} and ${said(rest, "second")}`;
}

/**
 * Records one spoken answer and keeps it in this page's memory only. Nothing
 * here stores or sends the audio, and the address it hands out works only in
 * this tab until it's revoked.
 */
export function createVoiceRecorder(
  env: VoiceEnv,
  onChange: (state: VoiceState) => void,
) {
  let state: VoiceState = { status: "idle" };
  let capture: VoiceCapture | null = null;
  let stream: VoiceStream | null = null;
  let stopTicking: (() => void) | null = null;
  // A newer start or a discard makes an older one's late results stale
  let turn = 0;
  let disposed = false;

  function set(next: VoiceState) {
    state = next;
    if (!disposed) onChange(next);
  }

  function release() {
    stopTicking?.();
    stopTicking = null;
    // Ending the tracks turns off the browser's recording mark
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    capture = null;
  }

  function forget() {
    if (state.status === "recorded") env.revokeUrl(state.url);
  }

  async function start() {
    if (state.status === "asking" || state.status === "recording") return;
    forget();
    turn += 1;
    const mine = turn;
    set({ status: "asking" });
    let granted: VoiceStream;
    try {
      granted = await env.getUserMedia({ audio: true });
    } catch (error) {
      if (mine !== turn) return;
      const name = error instanceof Error ? error.name : "";
      set({ status: REFUSED.has(name) ? "blocked" : "no_microphone" });
      return;
    }
    if (mine !== turn || disposed) {
      for (const track of granted.getTracks()) track.stop();
      return;
    }
    stream = granted;
    const chunks: Blob[] = [];
    const startedAt = env.now();
    const elapsed = () =>
      Math.min(MAX_RECORDING_SECONDS, (env.now() - startedAt) / 1000);
    const recording = env.createCapture(granted);
    capture = recording;
    recording.ondataavailable = ({ data }) => {
      if (data.size > 0) chunks.push(data);
    };
    recording.onstop = () => {
      const seconds = Math.max(1, Math.round(elapsed()));
      const kept = mine === turn && !disposed;
      // A newer recording may already hold the microphone
      if (capture === recording) release();
      if (!kept) return;
      if (chunks.length === 0) {
        set({ status: "idle" });
        return;
      }
      const blob = new Blob(chunks, { type: recording.mimeType });
      set({ status: "recorded", url: env.createUrl(blob), seconds });
    };
    recording.start();
    set({ status: "recording", seconds: 0 });
    stopTicking = env.every(250, () => {
      if (mine !== turn) return;
      const seconds = Math.floor(elapsed());
      if (seconds >= MAX_RECORDING_SECONDS) {
        recording.stop();
        return;
      }
      if (state.status === "recording" && state.seconds !== seconds) {
        set({ status: "recording", seconds });
      }
    });
  }

  /** Ends the recording and keeps it, or gives up waiting for the microphone */
  function stop() {
    if (state.status === "recording") capture?.stop();
    if (state.status === "asking") {
      turn += 1;
      set({ status: "idle" });
    }
  }

  /** Throws away whatever there is, recorded or still recording */
  function discard() {
    forget();
    turn += 1;
    const running = capture;
    if (running) running.stop();
    release();
    set({ status: "idle" });
  }

  /** For when the card goes away */
  function dispose() {
    forget();
    turn += 1;
    disposed = true;
    const running = capture;
    if (running) running.stop();
    release();
    state = { status: "idle" };
  }

  return { start, stop, discard, dispose, current: () => state };
}

export type VoiceRecorder = ReturnType<typeof createVoiceRecorder>;
