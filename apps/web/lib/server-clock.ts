import { readStored, writeStored } from "./device-storage";

const KEY = "meritory.clock-ahead";

// A device clock can be days off, and anything past this is a reply that can't be trusted
const MOST_AHEAD = 366 * 24 * 60 * 60 * 1000;

/**
 * Milliseconds this device's clock is ahead of the server's, from a reply's
 * Date header. That header is in whole seconds and the reply took time to
 * arrive, so the server's clock reads a little later than this makes it.
 */
export function clockAhead(
  date: string | null,
  deviceNow: number,
): number | undefined {
  const sent = date ? Date.parse(date) : Number.NaN;
  if (Number.isNaN(sent)) return undefined;
  const ahead = deviceNow - sent;
  return Math.abs(ahead) > MOST_AHEAD ? undefined : ahead;
}

/**
 * How far ahead this device's clock was at the last reply, kept so a reload in
 * the middle of a rehearsal counts by the server's clock from its first tick.
 * 0 when nothing is kept, which is the device's own clock.
 */
export function readClockAhead(): number {
  const kept = Number(readStored(KEY) ?? "");
  return Number.isFinite(kept) && Math.abs(kept) <= MOST_AHEAD ? kept : 0;
}

// The last reply's reading, so a tick doesn't read storage each time
let heard: number | null = null;

/** Takes a reply's Date header as the newest word on the server's clock */
export function hearServerClock(date: string | null, deviceNow = Date.now()) {
  const ahead = clockAhead(date, deviceNow);
  if (ahead === undefined) return;
  heard = Math.round(ahead);
  writeStored(KEY, String(heard));
}

/** The server's time now, or the device's own until a reply has said otherwise */
export function serverNow(deviceNow = Date.now()): number {
  heard ??= readClockAhead();
  return deviceNow - heard;
}

/** Forgets what was heard, for tests */
export function forgetServerClock() {
  heard = null;
}
