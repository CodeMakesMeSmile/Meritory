import type { JobSummary, PlanSkill, RequestStatus } from "@meritory/contracts";

// Noon UTC, so a day doesn't move with the reader's time zone
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

/** A day such as December 23 */
export const monthDay = (day: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(noon(day));

/** An interview day the way the Jobs table shows it, such as Tuesday, January 12 */
export function interviewDay(day: string | null): string {
  if (day === null) return "No date yet";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(noon(day));
}

/** The plan's subtitle: the job, and how long until its interview */
export function planIntro(job: JobSummary, daysLeft: number | null): string {
  const role = `${job.title} at ${job.company}.`;
  if (job.interviewOn === null || daysLeft === null) {
    return `${role} No interview date yet.`;
  }
  const day = interviewDay(job.interviewOn);
  if (daysLeft < 0) return `${role} The interview on ${day} has passed.`;
  if (daysLeft === 0) return `${role} Interview today.`;
  const left = daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`;
  return `${role} Interview on ${day}, ${left}.`;
}

const TIMES = ["once", "twice"];
const LEVEL_WORDS: Record<PlanSkill["level"], string> = {
  unseen: "Unseen.",
  learning: "Learning.",
  independent: "Already Independent, so it stays in your reviews.",
  retained: "Already Retained, so it stays in your reviews.",
};

/** Why a skill sits where it does in the plan */
export function askedLine(skill: PlanSkill): string {
  const times = TIMES[skill.asked - 1] ?? `${skill.asked} times`;
  const optional = skill.required ? "" : " Nice to have.";
  return `Asked for ${times}.${optional} ${LEVEL_WORDS[skill.level]}`;
}

export const REQUEST_STATUS: Record<RequestStatus, string> = {
  requested: "Requested",
  planned: "Planned",
  added: "Added",
  not_planned: "Not planned",
};

/** When the learner asked, such as You asked for this on December 23 */
export function requestedLine(day: string): string {
  return `You asked for this on ${monthDay(day)}.`;
}

/** A source link the way a fact shows it, host and path without https:// */
export function sourceLabel(url: string): string {
  try {
    const link = new URL(url);
    const path = link.pathname === "/" ? "" : link.pathname.replace(/\/$/, "");
    return `${link.hostname.replace(/^www\./, "")}${path}`;
  } catch {
    return url;
  }
}

/** When a fact was found, such as Found December 23 */
export function foundOnLine(day: string): string {
  return `Found ${monthDay(day)}`;
}
