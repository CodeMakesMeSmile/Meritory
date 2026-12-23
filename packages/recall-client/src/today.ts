import type { RecallDueResponse, TodayItem } from "@meritory/contracts";
import type { Chapter, Track } from "./content.ts";
import { plural } from "./home.ts";
import { dayName } from "./interview.ts";

/** Titles a mistakes reason names before it counts the rest */
const NAMED = 3;

/** "A", "A and B", or "A, B, and C" */
function listed(names: readonly string[]): string {
  if (names.length < 3) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

const dayNumber = (date: string) =>
  Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** "yesterday", "on Tuesday" within the last week, or "on December 1" */
function missedDay(day: string, today: string): string {
  const daysAgo = dayNumber(today) - dayNumber(day);
  if (daysAgo === 1) return "yesterday";
  if (daysAgo > 1 && daysAgo < 7) {
    const weekday = new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
    return `on ${weekday}`;
  }
  return `on ${dayName(day)}`;
}

/** "today", "tomorrow", or "in 12 days" */
function interviewDay(daysLeft: number): string {
  if (daysLeft <= 0) return "today";
  return daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`;
}

/** The one plain reason an item is on Today's list */
export function todayReason(item: TodayItem, today: string): string {
  switch (item.kind) {
    case "check":
      return `Checks that ${item.forTitle} carries over to a new problem`;
    case "mistakes": {
      const more = item.titles.length - NAMED;
      const names = listed(
        more > 0
          ? [...item.titles.slice(0, NAMED), `${more} more`]
          : item.titles,
      );
      const day = missedDay(item.missedOn, today);
      const when = item.severalDays ? day.replace(/^on /, "since ") : day;
      return `Missed ${when}: ${names}`;
    }
    case "recall": {
      if (item.due === 0) return plural(item.offered, "new card");
      const due = `${plural(item.due, "card")} due today`;
      return item.offered > 0 ? `${due} and ${item.offered} new` : due;
    }
    case "company": {
      if (item.due === 0) return plural(item.offered, "new company card");
      const due = `${plural(item.due, "company card")} due today`;
      return item.offered > 0 ? `${due} and ${item.offered} new` : due;
    }
    case "rehearsal":
      return `Your interview is ${interviewDay(item.daysLeft)}.`;
    case "mixed":
      return `Mixes ${plural(item.patterns, "pattern")} you've practised on their own`;
    case "priority":
      return "A skill you've studied but not shown yet";
  }
}

/** The short note beside an item's title, such as "Coding", "2 mistakes", or "45 minutes" */
export function todayMeta(item: TodayItem): string | null {
  switch (item.kind) {
    case "check":
    case "priority":
      return item.exerciseKind === "coding" ? "Coding" : "Design";
    case "mistakes":
      return plural(item.titles.length, "mistake");
    case "recall":
    case "company":
      return plural(item.due + item.offered, "card");
    case "rehearsal":
      return plural(item.minutes, "minute");
    case "mixed":
      return null;
  }
}

/** Whether an item is due work, which gets the DUE tag */
export const isDue = (item: TodayItem) =>
  item.kind === "check" ||
  item.kind === "mistakes" ||
  item.kind === "recall" ||
  item.kind === "company";

/** The line under "That's everything for today" */
export function nothingLeftLine(due: RecallDueResponse): string {
  const newLater =
    due.newCardsPerDay > 0 && due.chapters.some((c) => c.new > 0);
  const tomorrow =
    due.dueTomorrow > 0
      ? ` ${plural(due.dueTomorrow, "card")} ${due.dueTomorrow === 1 ? "comes" : "come"} back tomorrow${newLater ? `, plus up to ${due.newCardsPerDay} new.` : "."}`
      : newLater
        ? ` Up to ${due.newCardsPerDay} new cards arrive tomorrow.`
        : "";
  return `You've done today's work.${tomorrow}`;
}

/** Said on Home to an account that has only the sample track */
export const SAMPLE_NOTE =
  "You have the sample track. The full lessons open when your account is approved.";

/** The line over the items after the top 3, such as "3 more today" */
export const moreToday = (count: number) => `${count} more today`;

type Placed = { track: Track; chapter: Chapter };

/** An item's title, and its track when it belongs to one */
export function todayTitle(
  item: TodayItem,
  chapters: readonly Placed[],
): { title: string; track?: Track } {
  const find = (trackId: string, chapterId: string) =>
    chapters.find((c) => c.track.id === trackId && c.chapter.id === chapterId);
  switch (item.kind) {
    case "check":
      return {
        title: item.title,
        track: find(item.trackId, item.chapterId)?.track,
      };
    case "mistakes":
      return { title: "Mistakes to recall" };
    case "recall": {
      const found = find(item.trackId, item.chapterId);
      return { title: found?.chapter.title ?? "", track: found?.track };
    }
    case "company":
      return { title: item.company };
    case "rehearsal":
      return {
        title: "Timed rehearsal",
        track: find(item.trackId, item.chapterId)?.track,
      };
    case "mixed":
      return { title: "Mixed practice" };
    case "priority": {
      const found = find(item.trackId, item.chapterId);
      const skill = found?.chapter.skills.find((s) => s.id === item.skillId);
      return { title: skill?.name ?? "", track: found?.track };
    }
  }
}
