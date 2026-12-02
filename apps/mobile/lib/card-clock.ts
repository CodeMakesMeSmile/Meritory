/** A card's stopwatch, which stops while the app is in the background */
export interface CardClock {
  start: number;
  /** Background time since the card showed */
  pausedMs: number;
  /** When the app went to the background, while it's there */
  awayAt: number | null;
}

export const startClock = (now: number, away: boolean): CardClock => ({
  start: now,
  pausedMs: 0,
  awayAt: away ? now : null,
});

/** Notes the app going to the background or coming back */
export function moveClock(clock: CardClock, now: number, away: boolean) {
  if (away) return clock.awayAt === null ? { ...clock, awayAt: now } : clock;
  if (clock.awayAt === null) return clock;
  return {
    ...clock,
    pausedMs: clock.pausedMs + Math.max(0, now - clock.awayAt),
    awayAt: null,
  };
}

/** Milliseconds on the card with the app in front */
export function clockMs(clock: CardClock, now: number) {
  const away = clock.awayAt === null ? 0 : Math.max(0, now - clock.awayAt);
  return Math.max(0, now - clock.start - clock.pausedMs - away);
}
