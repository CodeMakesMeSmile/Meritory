import { useEffect, useRef } from "react";
import { readStored, writeStored } from "./device-storage";

/** Time counts while there was typing or clicking this recently, as WakaTime's default */
export const IDLE_MS = 15 * 60_000;

/** The longest one tick adds, so a sleeping laptop doesn't count */
const LONGEST_TICK_MS = 5_000;

/** The most one session counts, the same as the server's limit */
const MOST_SECONDS = 86_400;

export interface ActiveTime {
  /** Milliseconds, so short ticks add up exactly */
  ms: number;
  /** Seconds in use before the first run that passed every case */
  firstPass: number | null;
}

export const NO_TIME: ActiveTime = { ms: 0, firstPass: null };

/** Adds the time since the last tick when the page is in view and was used lately */
export function tick(
  time: ActiveTime,
  since: number,
  now: number,
  lastInput: number,
  visible: boolean,
): ActiveTime {
  if (!visible || now - lastInput > IDLE_MS) return time;
  const step = Math.min(Math.max(0, now - since), LONGEST_TICK_MS);
  return { ...time, ms: Math.min(time.ms + step, MOST_SECONDS * 1000) };
}

export const seconds = (time: ActiveTime) => Math.floor(time.ms / 1000);

type Mode = "practice" | "rehearsal";

function timeKey(trackId: string, exerciseId: string, mode: Mode) {
  return `meritory.active.${trackId}.${exerciseId}.${mode}`;
}

export function readTime(
  trackId: string,
  exerciseId: string,
  mode: Mode,
): ActiveTime {
  const raw = readStored(timeKey(trackId, exerciseId, mode));
  if (!raw) return NO_TIME;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof ActiveTime, unknown>>;
    const ms =
      typeof value.ms === "number" && Number.isFinite(value.ms)
        ? Math.min(Math.max(0, value.ms), MOST_SECONDS * 1000)
        : 0;
    const firstPass =
      Number.isInteger(value.firstPass) &&
      (value.firstPass as number) >= 0 &&
      (value.firstPass as number) <= ms / 1000
        ? (value.firstPass as number)
        : null;
    return { ms, firstPass };
  } catch {
    return NO_TIME;
  }
}

export function writeTime(
  trackId: string,
  exerciseId: string,
  mode: Mode,
  time: ActiveTime | null,
) {
  writeStored(
    timeKey(trackId, exerciseId, mode),
    time ? JSON.stringify(time) : null,
  );
}

/**
 * Counts time in use for an exercise, kept in this browser until its Debrief
 * saves. It's written when the page hides, since that's often the last thing
 * a page hears before it's closed.
 */
export function useActiveTime(trackId: string, exerciseId: string, mode: Mode) {
  const time = useRef<ActiveTime>(NO_TIME);

  useEffect(() => {
    time.current = readTime(trackId, exerciseId, mode);
    let lastInput = Number.NEGATIVE_INFINITY;
    let since = Date.now();
    const save = () => writeTime(trackId, exerciseId, mode, time.current);
    const step = () => {
      const now = Date.now();
      time.current = tick(
        time.current,
        since,
        now,
        lastInput,
        document.visibilityState === "visible",
      );
      since = now;
    };
    const used = () => {
      step();
      lastInput = Date.now();
    };
    const hidden = () => {
      step();
      if (document.visibilityState === "hidden") save();
    };
    const timer = window.setInterval(step, 1000);
    const saver = window.setInterval(save, 10_000);
    for (const name of ["keydown", "pointerdown", "input"] as const) {
      document.addEventListener(name, used, { capture: true });
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", save);
    return () => {
      step();
      save();
      window.clearInterval(timer);
      window.clearInterval(saver);
      for (const name of ["keydown", "pointerdown", "input"] as const) {
        document.removeEventListener(name, used, { capture: true });
      }
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", save);
    };
  }, [trackId, exerciseId, mode]);

  return {
    /** Whole seconds in use so far */
    now: () => seconds(time.current),
    firstPass: () => time.current.firstPass,
    /** Notes the time of the first run that passed every case */
    markFirstPass: () => {
      if (time.current.firstPass !== null) return;
      time.current = { ...time.current, firstPass: seconds(time.current) };
      writeTime(trackId, exerciseId, mode, time.current);
    },
    /** Starts again from 0 once a Debrief saves */
    reset: () => {
      time.current = NO_TIME;
      writeTime(trackId, exerciseId, mode, null);
    },
  };
}
