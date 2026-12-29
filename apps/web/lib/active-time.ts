import { useEffect, useMemo, useRef } from "react";
import { readStored, writeDraftFor } from "./device-storage";
import { savePracticeTime } from "./practice-api";

/** Time counts while there was typing or clicking this recently, as WakaTime's default */
export const IDLE_MS = 15 * 60_000;

/** The longest one tick adds, so a sleeping laptop doesn't count */
const LONGEST_TICK_MS = 5_000;

/** The most one session counts, the same as the server's limit */
const MOST_SECONDS = 86_400;

export interface TimePart {
  id: string;
  seconds: number;
}

export interface ActiveTime {
  /** Milliseconds, so short ticks add up exactly */
  ms: number;
  /** Seconds in use before the first run that passed every case */
  firstPass: number | null;
  /** The session this time belongs to, once there is one */
  session: string | null;
  /** How much of ms the server already has */
  sentMs: number;
  /** A part sent without an answer yet, resent with the same id */
  pending: TimePart | null;
}

export const NO_TIME: ActiveTime = {
  ms: 0,
  firstPass: null,
  session: null,
  sentMs: 0,
  pending: null,
};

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

/**
 * Ties the time to a session. Time from before the first one comes along,
 * while a different session means the old one ended elsewhere, so the count
 * starts again rather than counting its time twice.
 */
export function attachTo(time: ActiveTime, session: string): ActiveTime {
  if (time.session === session) return time;
  if (time.session === null) return { ...time, session };
  return { ...NO_TIME, session };
}

/** The part to send next: the one still waiting, or the whole seconds not yet sent */
export function nextPart(time: ActiveTime, makeId: () => string): ActiveTime {
  if (time.pending || time.session === null) return time;
  const unsent = Math.floor((time.ms - time.sentMs) / 1000);
  if (unsent < 1) return time;
  return { ...time, pending: { id: makeId(), seconds: unsent } };
}

/** After the server answers a part: kept, or never to be sent again */
export function partDone(
  time: ActiveTime,
  part: TimePart,
  outcome: "saved" | "refused",
): ActiveTime {
  if (time.pending?.id !== part.id) return time;
  return {
    ...time,
    pending: null,
    sentMs:
      outcome === "saved"
        ? time.sentMs + part.seconds * 1000
        : // A finished or missing session takes no more time
          time.ms,
  };
}

/** Answers that mean the session takes no more time, so the part isn't resent */
const GONE = new Set(["practice_finished", "not_found"]);

type Mode = "practice" | "rehearsal" | "mixed";

function timeKey(trackId: string, exerciseId: string, mode: Mode) {
  return `meritory.active.${trackId}.${exerciseId}.${mode}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isId = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

function cleanPart(value: unknown): TimePart | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<Record<keyof TimePart, unknown>>;
  return isId(v.id) &&
    Number.isInteger(v.seconds) &&
    (v.seconds as number) >= 1 &&
    (v.seconds as number) <= MOST_SECONDS
    ? { id: v.id, seconds: v.seconds as number }
    : null;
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
    const session = isId(value.session) ? value.session : null;
    const sentMs =
      session !== null &&
      typeof value.sentMs === "number" &&
      Number.isFinite(value.sentMs)
        ? Math.min(Math.max(0, value.sentMs), ms)
        : 0;
    const pending = session === null ? null : cleanPart(value.pending);
    return { ms, firstPass, session, sentMs, pending };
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
  writeDraftFor(
    trackId,
    timeKey(trackId, exerciseId, mode),
    time ? JSON.stringify(time) : null,
  );
}

/**
 * Counts time in use for an exercise and sends it to its session in parts.
 * Both happen when the page hides, since that's often the last thing a page
 * hears before it's closed.
 */
export function useActiveTime(trackId: string, exerciseId: string, mode: Mode) {
  const time = useRef<ActiveTime>(NO_TIME);
  const sending = useRef(false);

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
    // Kept in this browser first, so a page closed mid-send resends the same part
    const send = () => {
      if (sending.current) return;
      time.current = nextPart(time.current, () => crypto.randomUUID());
      save();
      const { session, pending: part } = time.current;
      if (!session || !part) return;
      sending.current = true;
      void savePracticeTime(session, part).then((outcome) => {
        sending.current = false;
        if (outcome.ok) {
          time.current = partDone(time.current, part, "saved");
        } else if (outcome.code && GONE.has(outcome.code)) {
          time.current = partDone(time.current, part, "refused");
        }
        save();
      });
    };
    const used = () => {
      step();
      lastInput = Date.now();
    };
    const hidden = () => {
      step();
      if (document.visibilityState === "hidden") send();
    };
    const leave = () => {
      step();
      send();
    };
    const timer = window.setInterval(step, 1000);
    const saver = window.setInterval(save, 10_000);
    for (const name of ["keydown", "pointerdown", "input"] as const) {
      document.addEventListener(name, used, { capture: true });
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    return () => {
      leave();
      window.clearInterval(timer);
      window.clearInterval(saver);
      for (const name of ["keydown", "pointerdown", "input"] as const) {
        document.removeEventListener(name, used, { capture: true });
      }
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
    };
  }, [trackId, exerciseId, mode]);

  return useMemo(
    () => ({
      /** Whole seconds in use so far */
      now: () => seconds(time.current),
      firstPass: () => time.current.firstPass,
      /** Notes the time of the first run that passed every case */
      markFirstPass: () => {
        if (time.current.firstPass !== null) return;
        time.current = { ...time.current, firstPass: seconds(time.current) };
        writeTime(trackId, exerciseId, mode, time.current);
      },
      /** Sends the time to this session from now on */
      attach: (session: string) => {
        time.current = attachTo(time.current, session);
        writeTime(trackId, exerciseId, mode, time.current);
      },
      /** Starts again from 0 once a Debrief saves, since the finish sent the rest */
      reset: () => {
        time.current = NO_TIME;
        writeTime(trackId, exerciseId, mode, null);
      },
    }),
    [trackId, exerciseId, mode],
  );
}

interface Clock {
  time: ActiveTime;
  since: number;
  lastInput: number;
}

function stepClock(clock: Clock, now: number) {
  clock.time = tick(
    clock.time,
    clock.since,
    now,
    clock.lastInput,
    document.visibilityState === "visible",
  );
  clock.since = now;
}

/** A stopwatch for one recall card, running by the same rule as practice time */
export function useActiveClock() {
  const clock = useRef<Clock>({ time: NO_TIME, since: 0, lastInput: 0 });

  useEffect(() => {
    const now = Date.now();
    clock.current = { time: NO_TIME, since: now, lastInput: now };
    const step = () => stepClock(clock.current, Date.now());
    const used = () => {
      step();
      clock.current.lastInput = Date.now();
    };
    const timer = window.setInterval(step, 1000);
    for (const name of ["keydown", "pointerdown", "input"] as const) {
      document.addEventListener(name, used, { capture: true });
    }
    document.addEventListener("visibilitychange", step);
    return () => {
      window.clearInterval(timer);
      for (const name of ["keydown", "pointerdown", "input"] as const) {
        document.removeEventListener(name, used, { capture: true });
      }
      document.removeEventListener("visibilitychange", step);
    };
  }, []);

  return useMemo(
    () => ({
      /** Starts from 0 as a card shows, which counts as use */
      restart: () => {
        const now = Date.now();
        clock.current = { time: NO_TIME, since: now, lastInput: now };
      },
      /** Milliseconds in use on this card so far */
      elapsed: () => {
        stepClock(clock.current, Date.now());
        return clock.current.time.ms;
      },
    }),
    [],
  );
}
