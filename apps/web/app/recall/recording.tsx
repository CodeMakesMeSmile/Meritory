"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, linkClass } from "@/components/button";
import {
  browserVoiceEnv,
  clock,
  createVoiceRecorder,
  spokenLength,
  type VoiceRecorder,
  type VoiceState,
} from "@/lib/voice-recorder";

const STAYS = "stays on this device and is never sent";

/** A spoken answer for the card in front of the learner, gone when the card is */
export function useVoiceRecorder() {
  const [state, setState] = useState<VoiceState>({ status: "idle" });
  // Known only in the browser, so the server and the first render agree
  const [supported, setSupported] = useState(false);
  const recorder = useRef<VoiceRecorder | null>(null);

  useEffect(() => {
    const env = browserVoiceEnv();
    if (!env) return;
    const made = createVoiceRecorder(env, setState);
    recorder.current = made;
    setSupported(true);
    return () => {
      made.dispose();
      recorder.current = null;
    };
  }, []);

  const start = useCallback(() => void recorder.current?.start(), []);
  const stop = useCallback(() => recorder.current?.stop(), []);
  const discard = useCallback(() => recorder.current?.discard(), []);
  return { state, supported, start, stop, discard };
}

const textButton = `${linkClass} flex min-h-control items-center`;

/** Record, Stop, or what to do with a recording, under the answer field */
export function RecordingControls({
  state,
  onRecord,
  onStop,
  onDelete,
}: {
  state: VoiceState;
  onRecord: () => void;
  onStop: () => void;
  onDelete: () => void;
}) {
  const recording = state.status === "recording";
  const recorded = state.status === "recorded";
  const asking = state.status === "asking";
  const [deleted, setDeleted] = useState(false);
  const main = useRef<HTMLButtonElement>(null);

  function remove() {
    onDelete();
    setDeleted(true);
    // Delete goes away, so the keyboard's place moves to Record
    main.current?.focus();
  }

  function record() {
    setDeleted(false);
    onRecord();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        {recording ? (
          <Button ref={main} type="button" variant="secondary" onClick={onStop}>
            Stop
          </Button>
        ) : (
          // Not disabled while the browser asks, so focus stays on it
          <Button
            ref={main}
            type="button"
            variant="secondary"
            aria-disabled={asking || undefined}
            aria-busy={asking || undefined}
            onClick={asking ? undefined : record}
          >
            {recorded ? "Record again" : "Record"}
          </Button>
        )}
        {recorded && (
          <button type="button" className={textButton} onClick={remove}>
            Delete
          </button>
        )}
        {(recording || recorded) && (
          <p className="text-small text-secondary" aria-hidden="true">
            {recording ? "Recording" : "Recorded"}{" "}
            <span className="font-mono">{clock(state.seconds)}</span>
          </p>
        )}
      </div>
      {/* Said once for each change, never for each second */}
      <p role="status" className="sr-only">
        {recording && "Recording"}
        {recorded && `Recorded, ${spokenLength(state.seconds)}`}
        {deleted && state.status === "idle" && "Recording deleted"}
      </p>
      {asking && (
        <p className="text-small text-secondary">
          Allow the microphone in your browser to start.
        </p>
      )}
      {recording && (
        <p className="text-small text-secondary">
          It stops by itself at 3 minutes. Recordings stay on this device and
          are never sent.
        </p>
      )}
      {recorded && (
        <p className="text-small text-secondary">
          You can listen once the key points show. It {STAYS}.
        </p>
      )}
      {state.status === "blocked" && (
        <p role="alert" className="text-small text-secondary">
          The microphone is blocked for this site, so nothing was recorded. You
          can still type your answer, or say it out loud. To record, allow the
          microphone in your browser's site settings.
        </p>
      )}
      {state.status === "no_microphone" && (
        <p role="alert" className="text-small text-secondary">
          No microphone could be used, so nothing was recorded. You can still
          type your answer, or say it out loud.
        </p>
      )}
    </div>
  );
}

/** Plays the learner's own recording back beside the key points */
export function RecordingPlayer({
  url,
  seconds,
  onDelete,
}: {
  url: string;
  seconds: number;
  onDelete: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const player = new Audio(url);
    const ended = () => setPlaying(false);
    player.addEventListener("ended", ended);
    player.addEventListener("pause", ended);
    audio.current = player;
    return () => {
      player.removeEventListener("ended", ended);
      player.removeEventListener("pause", ended);
      player.pause();
      audio.current = null;
    };
  }, [url]);

  function toggle() {
    const player = audio.current;
    if (!player) return;
    if (playing) {
      player.pause();
      return;
    }
    setPlaying(true);
    // A refused play leaves the button on Play
    player.play().catch(() => setPlaying(false));
  }

  return (
    <div className="flex flex-col gap-2 bg-sunken p-3">
      <h3 className="text-small font-semibold text-secondary">
        Your recording
      </h3>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={toggle}>
          {playing ? "Pause" : "Play"}
        </Button>
        <button type="button" className={textButton} onClick={onDelete}>
          Delete
        </button>
        <p className="font-mono text-small text-secondary">
          <span className="sr-only">{spokenLength(seconds)} long</span>
          <span aria-hidden="true">{clock(seconds)}</span>
        </p>
      </div>
    </div>
  );
}
