import { nextRecallDayStart, recallDayStart } from "./day.ts";
import { addDays, recallDate } from "./interview.ts";

/** Days a card must be recalled on before its skill can be Independent */
export const RECALL_DAYS = 3;

/** Days from a card's first answer to the recall that can make its skill Retained */
export const RETAINED_AFTER_DAYS = 30;

export type SkillLevel = "unseen" | "learning" | "independent" | "retained";

export interface CardAnswer {
  /** Any id that's unique among the answers */
  card: string;
  at: Date;
  recalled: boolean;
  dueAt: Date;
}

export interface CardHistory {
  /** The first answer on each recall day, oldest first */
  days: { day: string; recalled: boolean }[];
  /** When the card comes back, from its latest answer */
  dueAt: Date;
}

/** Groups answers by card and recall day. Answers must be oldest first. */
export function cardHistories(
  answers: readonly CardAnswer[],
  timeZone: string,
  startHour: number,
): Map<string, CardHistory> {
  const histories = new Map<string, CardHistory>();
  let day = "";
  let dayEnds = Number.NEGATIVE_INFINITY;
  for (const { card, at, recalled, dueAt } of answers) {
    // Once for each day, since time zone lookups are slow
    if (at.getTime() >= dayEnds) {
      day = recallDate(at, timeZone, startHour);
      const start = recallDayStart(at, timeZone, startHour);
      dayEnds = nextRecallDayStart(start, timeZone, startHour).getTime();
    }
    const history = histories.get(card);
    if (!history) {
      histories.set(card, { days: [{ day, recalled }], dueAt });
      continue;
    }
    history.dueAt = dueAt;
    if (history.days.at(-1)?.day !== day) history.days.push({ day, recalled });
  }
  return histories;
}

export interface SkillEvidence {
  /** One entry for each of the skill's cards, empty until it's answered */
  cards: readonly (CardHistory | undefined)[];
  hasExercise: boolean;
  /** Finished an exercise, passed or not */
  practised: boolean;
  /** Passed an exercise without looking anything up */
  passed: boolean;
}

export interface SkillStanding {
  level: SkillLevel;
  /** The level held before a missed card lowered it */
  downFrom: SkillLevel | null;
  recall: {
    cards: number;
    unanswered: number;
    /** Cards recalled on enough different days */
    steady: number;
    /** The fewest days any of its cards was recalled on */
    days: number;
    /** Cards whose latest day began with a miss */
    missed: number;
    missedOn: string | null;
    /** The first day the skill could be Retained, for an Independent skill */
    retainedFrom: string | null;
  };
}

const recalledDays = (card: CardHistory | undefined) =>
  card?.days.filter((answer) => answer.recalled) ?? [];

const retainedDay = (card: CardHistory) =>
  addDays(card.days[0]?.day ?? "", RETAINED_AFTER_DAYS);

function isRetained(card: CardHistory | undefined): boolean {
  if (!card) return false;
  const from = retainedDay(card);
  return recalledDays(card).some((answer) => answer.day >= from);
}

const latest = (days: string[]) => days.toSorted().at(-1) ?? "";

/** A skill's level, worked out from its cards and exercises */
export function skillStanding(
  { cards, hasExercise, practised, passed }: SkillEvidence,
  today: string,
  dayOf: (time: Date) => string,
): SkillStanding {
  const answered = cards.filter((card) => card !== undefined);
  const recalled = cards.map((card) => recalledDays(card).length);
  const steady = recalled.filter((days) => days >= RECALL_DAYS).length;
  const missedOn = answered.flatMap(({ days }) => {
    const last = days.at(-1);
    return last && !last.recalled ? [last.day] : [];
  });

  let earned: SkillLevel = "unseen";
  if (answered.length > 0 || practised) earned = "learning";
  if (cards.length > 0 && steady === cards.length && (passed || !hasExercise)) {
    earned = cards.every(isRetained) ? "retained" : "independent";
  }
  let level = earned;
  if (missedOn.length > 0) {
    if (earned === "retained") level = "independent";
    if (earned === "independent") level = "learning";
  }

  // A card only comes back on its due day, and only its first answer that day counts
  const nextChance = (card: CardHistory) =>
    latest([
      retainedDay(card),
      dayOf(card.dueAt),
      card.days.at(-1)?.day === today ? addDays(today, 1) : today,
    ]);
  const waiting = answered.filter((card) => !isRetained(card));

  return {
    level,
    downFrom: level === earned ? null : earned,
    recall: {
      cards: cards.length,
      unanswered: cards.length - answered.length,
      steady,
      days: recalled.length > 0 ? Math.min(...recalled) : 0,
      missed: missedOn.length,
      missedOn: missedOn.length > 0 ? latest(missedOn) : null,
      retainedFrom:
        level === "independent" && earned === "independent"
          ? latest(waiting.map(nextChance))
          : null,
    },
  };
}
