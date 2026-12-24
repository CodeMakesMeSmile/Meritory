/** A recall day starts at this hour, so late-night study counts toward the same day */
export const DAY_STARTS_AT_HOUR = 4;

export const DEFAULT_TIME_ZONE = "UTC";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Whether the runtime knows this IANA time zone, under any of its names */
export function isKnownTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

let lastFormat: { timeZone: string; format: Intl.DateTimeFormat } | undefined;

/** Keeps the last formatter, since making one is far slower than using it */
function formatFor(timeZone: string): Intl.DateTimeFormat {
  if (lastFormat?.timeZone !== timeZone) {
    const format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    lastFormat = { timeZone, format };
  }
  return lastFormat.format;
}

function localParts(time: number, timeZone: string) {
  const parts = formatFor(timeZone).formatToParts(time);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
    second: value("second"),
  };
}

/** How far the time zone is ahead of UTC at this moment */
function offset(time: number, timeZone: string): number {
  const local = localParts(time, timeZone);
  const asUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  return asUtc - Math.floor(time / 1000) * 1000;
}

/** When the learner's current recall day began, in their own time zone */
export function recallDayStart(
  now: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  return recallDay(now, timeZone, startHour).start;
}

/** The learner's current recall day: when it began, and the calendar date it's named for */
export function recallDay(
  now: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): { start: Date; date: string } {
  const local = localParts(now.getTime(), timeZone);
  let wanted = Date.UTC(local.year, local.month - 1, local.day, startHour);
  let start = startAt(wanted, timeZone);
  // Asked by the start itself and not the hour, which repeats when clocks go back.
  // A date the zone skipped altogether has no day of its own, so it's stepped over.
  for (
    let back = 0;
    back < 4 && (start > now.getTime() || !fallsOn(start, wanted, timeZone));
    back++
  ) {
    wanted -= DAY;
    start = startAt(wanted, timeZone);
  }
  // Named for the date it was due to start on, even when the clocks skip that hour
  return {
    start: new Date(start),
    date: new Date(wanted).toISOString().slice(0, 10),
  };
}

/** Whether a start belongs to the wanted date, landing just past it when its last hour is skipped */
function fallsOn(start: number, wanted: number, timeZone: string): boolean {
  const date = new Date(wanted);
  const on = (time: number) => {
    const local = localParts(time, timeZone);
    return (
      local.year === date.getUTCFullYear() &&
      local.month === date.getUTCMonth() + 1 &&
      local.day === date.getUTCDate()
    );
  };
  return on(start) || on(start - MINUTE);
}

/** The first moment the zone's clocks read this local time or later */
function startAt(wanted: number, timeZone: string): number {
  const guess = wanted - offset(wanted, timeZone);
  // A clock change this close to the start gives two offsets to try
  const before = offset(guess - 3 * HOUR, timeZone);
  const after = offset(guess + 3 * HOUR, timeZone);
  if (before === after) return wanted - before;
  const early = wanted - before;
  const late = wanted - after;
  const earlyFits = offset(early, timeZone) === before;
  const lateFits = offset(late, timeZone) === after;
  // The clocks go back over the start, so it comes twice and the first one counts
  if (earlyFits && lateFits) return Math.min(early, late);
  if (earlyFits) return early;
  if (lateFits) return late;
  // The clocks skip the start, so the day begins the minute they land
  let lo = Math.min(early, late);
  let hi = Math.max(early, late);
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / (2 * MINUTE)) * MINUTE;
    if (offset(mid, timeZone) === before) lo = mid;
    else hi = mid;
  }
  return hi;
}

/** When the recall day named for this YYYY-MM-DD date begins in the zone */
export function dayStartOn(
  date: string,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  const wanted = new Date(`${date}T00:00:00Z`).getTime() + startHour * HOUR;
  return new Date(startAt(wanted, timeZone));
}

/** When the recall day after the one starting at dayStart begins */
export function nextRecallDayStart(
  dayStart: Date,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  // 36 hours on lands inside the next day, even across a clock change
  return recallDayStart(
    new Date(dayStart.getTime() + 36 * HOUR),
    timeZone,
    startHour,
  );
}

/** When the recall day this many days before the one starting at dayStart began */
export function earlierDayStart(
  dayStart: Date,
  days: number,
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): Date {
  // 12 hours on sits inside that day, even across a clock change
  return recallDayStart(
    new Date(dayStart.getTime() - days * DAY + 12 * HOUR),
    timeZone,
    startHour,
  );
}

/**
 * Gives the recall day of each time asked for, which must be oldest first.
 * Works a day out once and keeps it, since time zone lookups are slow.
 */
export function dayReader(
  timeZone: string,
  startHour = DAY_STARTS_AT_HOUR,
): (time: Date) => string {
  let date = "";
  let ends = Number.NEGATIVE_INFINITY;
  return (time) => {
    if (time.getTime() >= ends) {
      const day = recallDay(time, timeZone, startHour);
      date = day.date;
      ends = nextRecallDayStart(day.start, timeZone, startHour).getTime();
    }
    return date;
  };
}
