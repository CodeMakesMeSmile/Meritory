import { MAX_RECORDING_SECONDS } from "@meritory/recall-client";

export type VoiceAnswerState =
  | { status: "idle" }
  /** The phone is asking for the microphone */
  | { status: "asking" }
  | { status: "recording" }
  | { status: "recorded"; uri: string; seconds: number }
  /** The person or the phone's settings refused the microphone */
  | { status: "blocked" }
  | { status: "no_microphone" };

/** A finished recording: a file in the app's cache, and how long it runs */
export interface VoiceTake {
  uri: string;
  seconds: number;
}

/** What recording needs from the phone, so tests can stand in for it */
export interface VoiceDevice {
  /** Asks on the first call, and answers from the phone's settings after that */
  askPermission(): Promise<boolean>;
  /**
   * Starts a recording that stops by itself after this many seconds, and
   * says which file it's writing
   */
  begin(maxSeconds: number): Promise<string | null>;
  end(): Promise<VoiceTake | null>;
  /** Deletes a recording's file */
  remove(uri: string): void;
}

/**
 * Records one spoken answer into the app's own cache. Nothing here sends the
 * file anywhere, and it's deleted when it's recorded over, deleted by hand, or
 * the card goes away.
 */
export function createVoiceAnswer(
  device: VoiceDevice,
  onChange: (state: VoiceAnswerState) => void,
) {
  let state: VoiceAnswerState = { status: "idle" };
  let kept: string | null = null;
  // The file a recording in progress is writing
  let writing: string | null = null;
  // A newer start or a discard makes an older one's late results stale
  let turn = 0;
  let ending = false;
  let disposed = false;

  function set(next: VoiceAnswerState) {
    state = next;
    if (!disposed) onChange(next);
  }

  function forget() {
    if (kept) device.remove(kept);
    kept = null;
  }

  /** Ends a recording nobody wants, and deletes its file */
  async function drop() {
    const file = writing;
    writing = null;
    try {
      const take = await device.end();
      if (take && take.uri !== file) device.remove(take.uri);
    } catch {
      // The recorder is already gone, as it is once the card has closed
    }
    if (file) device.remove(file);
  }

  function keep(take: VoiceTake | null, mine: number) {
    writing = null;
    if (mine !== turn || disposed) {
      if (take) device.remove(take.uri);
      return;
    }
    if (!take) {
      set({ status: "idle" });
      return;
    }
    kept = take.uri;
    const seconds = Math.min(
      MAX_RECORDING_SECONDS,
      Math.max(1, Math.round(take.seconds)),
    );
    set({ status: "recorded", uri: take.uri, seconds });
  }

  async function start() {
    if (state.status === "asking" || state.status === "recording") return;
    forget();
    turn += 1;
    const mine = turn;
    set({ status: "asking" });
    try {
      const allowed = await device.askPermission();
      if (mine !== turn || disposed) return;
      if (!allowed) {
        set({ status: "blocked" });
        return;
      }
      writing = await device.begin(MAX_RECORDING_SECONDS);
    } catch {
      if (mine === turn) set({ status: "no_microphone" });
      return;
    }
    if (mine !== turn || disposed) {
      await drop();
      return;
    }
    set({ status: "recording" });
  }

  /** Ends the recording and keeps it, or gives up waiting for the microphone */
  async function stop() {
    if (state.status === "asking") {
      turn += 1;
      set({ status: "idle" });
      return;
    }
    if (state.status !== "recording" || ending) return;
    const mine = turn;
    ending = true;
    try {
      keep(await device.end(), mine);
    } catch {
      if (mine === turn) set({ status: "no_microphone" });
    } finally {
      ending = false;
    }
  }

  /** For when the phone ends the recording itself, at the limit */
  function finished(take: VoiceTake | null) {
    if (state.status === "recording" && !ending) keep(take, turn);
  }

  /** Throws away whatever there is, recorded or still recording */
  async function discard() {
    const was = state.status;
    turn += 1;
    forget();
    set({ status: "idle" });
    if (was === "recording") await drop();
  }

  /** For when the card goes away */
  function dispose() {
    const was = state.status;
    turn += 1;
    forget();
    disposed = true;
    state = { status: "idle" };
    if (was === "recording") void drop();
  }

  return { start, stop, finished, discard, dispose, current: () => state };
}

export type VoiceAnswer = ReturnType<typeof createVoiceAnswer>;
