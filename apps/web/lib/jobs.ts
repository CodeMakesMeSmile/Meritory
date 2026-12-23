import {
  JOB_ERRORS,
  type JobSummary,
  type PlanSkill,
  type RequestStatus,
} from "@meritory/contracts";
import type { JobOutcome } from "./jobs-api";

/** An interview day the way the Jobs table shows it, such as Tuesday, January 12 */
export function interviewDay(day: string | null): string {
  if (day === null) return "No date yet";
  // Noon UTC, so the date doesn't move with the reader's time zone
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
}

export function savedLine(count: number): string {
  if (count === 0) return "Nothing saved yet";
  const saved = count === 1 ? "1 saved" : `${count} saved`;
  return `${saved}. The active job sets the order of new lessons.`;
}

/** What the Match column says for one job */
export function matchLine(job: JobSummary): string {
  switch (job.status) {
    case "reading":
      return "Reading the posting";
    case "read_failed":
      return "Couldn't read the posting";
    case "checking":
      return "Match not checked yet";
    default:
      return `${job.covered} of ${job.total} ${
        job.total === 1 ? "requirement" : "requirements"
      } covered`;
  }
}

export function foundLine(total: number, covered: number): string {
  const found =
    total === 1 ? "1 requirement found" : `${total} requirements found`;
  if (total === 0) return `${found}. Add any it missed.`;
  const missing = total - covered;
  const match =
    covered === 1 ? "1 matches a lesson" : `${covered} match a lesson`;
  const notCovered =
    missing === 1 ? "1 isn't covered yet" : `${missing} aren't covered yet`;
  return `${found}. ${match}, and ${notCovered}.`;
}

/** The message for a request that failed, in the page's own words */
export function jobProblem(
  outcome: Extract<JobOutcome<unknown>, { ok: false }>,
) {
  if (outcome.reason === "offline") {
    return "You're offline. Your text is still here, so try again once you're connected.";
  }
  if (outcome.reason === "signed_out") {
    return "You were signed out. Sign in again, then try once more.";
  }
  switch (outcome.code) {
    case JOB_ERRORS.aiCapReached:
      return "This month's AI budget is used up, so the posting wasn't sent. It resets on the 1st.";
    case JOB_ERRORS.aiNotAllowed:
    case JOB_ERRORS.aiOff:
      return "Job prep isn't open to your account yet.";
    case JOB_ERRORS.unknownSkill:
      return "One of those skills isn't in the lessons anymore. Pick another.";
    default:
      return "The posting couldn't be read just now. Your text is still here, so try again in a minute.";
  }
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

/** What each stage means, as the request dialog explains it */
export const REQUEST_STEPS: [string, string][] = [
  ["Requested", "We've counted it."],
  ["Planned", "A lesson is being written."],
  ["Added", "It's in Meritory, and in your plan."],
  ["Not planned", "We won't write it for now."],
];

/** When the learner asked, such as December 23 */
export function requestedLine(day: string): string {
  const date = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
  return `You asked for this on ${date}.`;
}

/** The message for a request or status change that failed */
export function requestProblem(
  outcome: Extract<JobOutcome<unknown>, { ok: false }>,
) {
  if (outcome.reason === "offline") {
    return "You're offline. Try again once you're connected.";
  }
  if (outcome.reason === "signed_out") {
    return "You were signed out. Sign in again, then try once more.";
  }
  if (outcome.code === JOB_ERRORS.lineCovered) {
    return "A lesson already covers this now. Refresh to see it in your plan.";
  }
  return "That didn't save. Try again in a minute.";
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

/** The page's own words for the Save button, which counts the ticked facts */
export function saveFactsLabel(kept: number): string {
  if (kept === 0) return "Save";
  return kept === 1 ? "Save 1 fact" : `Save ${kept} facts`;
}

export function factsShownLine(count: number): string {
  const shown = count === 1 ? "1 fact" : `${count} facts`;
  return `${shown}. Facts start unticked, and nothing is used until you tick it.`;
}

/** The message for a company request that failed */
export function companyProblem(
  outcome: Extract<JobOutcome<unknown>, { ok: false }>,
): string {
  if (outcome.reason === "offline") {
    return "You're offline. Try again once you're connected.";
  }
  if (outcome.reason === "signed_out") {
    return "You were signed out. Sign in again, then try once more.";
  }
  switch (outcome.code) {
    case JOB_ERRORS.badWebsite:
      return "Use the company's own website, starting with https://, like https://example.com.";
    case JOB_ERRORS.aiCapReached:
      return "This month's AI budget is used up, so nothing was looked up. It resets on the 1st.";
    case JOB_ERRORS.aiNotAllowed:
    case JOB_ERRORS.aiOff:
      return "Job prep isn't open to your account yet.";
    case JOB_ERRORS.notesFull:
      return "This job has 20 notes already. Drop one to add another.";
    case JOB_ERRORS.unknownFact:
      return "One of those facts changed. Reload the page and try again.";
    case JOB_ERRORS.notKept:
      return "That fact isn't kept any more. Reload the page and try again.";
    default:
      return "That didn't go through. Try again in a minute.";
  }
}

const monthDay = (day: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));

/** When a fact was found, such as Found December 23 */
export function foundOnLine(day: string): string {
  return `Found ${monthDay(day)}`;
}

/** The button that adds cards and saves changes to ones already added */
export function addCardsLabel(adding: number): string {
  if (adding === 0) return "Save cards";
  return adding === 1 ? "Add 1 card" : `Add ${adding} cards`;
}

/** How company cards are scheduled, and when they stop */
export function cardsScheduleLine(interviewOn: string | null): string {
  const stop =
    interviewOn === null
      ? "They stop when you delete the job"
      : `They stop after your interview on ${monthDay(interviewOn)}`;
  return `Company cards follow your usual schedule and daily limits. ${stop}, and never change a skill level or Progress.`;
}
