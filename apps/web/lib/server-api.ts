import "server-only";
import type {
  ApprovalsResponse,
  CodingRehearsalResponse,
  CompanyCardsResponse,
  CompanyResponse,
  ContentResponse,
  InterviewDateResponse,
  JobResponse,
  JobsResponse,
  MarksResponse,
  MeResponse,
  MistakesResponse,
  MixedPracticeResponse,
  PlanResponse,
  ProgressResponse,
  RecallDueResponse,
  RecallSessionResponse,
  RecordResponse,
  ResetCountsResponse,
  SettingsResponse,
  SkillRequestsResponse,
  SkillsResponse,
  StampsResponse,
  TodayResponse,
  TransferChecksResponse,
  WeekHoursResponse,
} from "@meritory/contracts";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:4000";

async function send(
  route: string,
  path: string,
  extra: Record<string, string> = {},
): Promise<Response> {
  const cookie = (await headers()).get("cookie") ?? "";
  // Next's own cache would key on the cookie, so it never shares anything here
  const res = await fetch(`${API_ORIGIN}${route}`, {
    headers: { cookie, ...extra },
    cache: "no-store",
  });
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (!res.ok && res.status !== 304) {
    throw new Error(`GET ${route} failed with ${res.status}`);
  }
  return res;
}

/**
 * Reads a signed-in API route with this request's cookie. An invalid session
 * goes to sign in, and comes back to path afterwards.
 */
export async function serverGet<T>(route: string, path: string): Promise<T> {
  return (await (await send(route, path)).json()) as T;
}

/** The signed-in user, or a trip to sign in when the session isn't valid */
export function requireMe(path: string): Promise<MeResponse> {
  return serverGet<MeResponse>("/v1/me", path);
}

// One copy of each bundle serves until its ETag changes. There are two where
// lessons are for approved accounts: the lessons, and the sample track.
const bundles = new Map<string, ContentResponse>();
const KEPT_BUNDLES = 2;

/** Every chapter and card this account gets, read once per page request and sent again only when changed */
export const getContent = cache(async (path: string) => {
  const res = await send(
    "/v1/content",
    path,
    bundles.size > 0 ? { "if-none-match": [...bundles.keys()].join(", ") } : {},
  );
  const etag = res.headers.get("etag");
  // The API names which bundle is unchanged, so one account never gets another's
  const only = bundles.size === 1 ? [...bundles.values()][0] : undefined;
  const kept = etag ? bundles.get(etag) : only;
  if (res.status === 304 && kept) return kept;
  if (res.status === 304) {
    bundles.clear();
    return (await (await send("/v1/content", path)).json()) as ContentResponse;
  }
  const content = (await res.json()) as ContentResponse;
  if (etag) {
    bundles.set(etag, content);
    // The oldest goes, and is fetched again if an account still gets it
    for (const tag of bundles.keys()) {
      if (bundles.size <= KEPT_BUNDLES) break;
      bundles.delete(tag);
    }
  }
  return content;
});

export function getDue(path: string): Promise<RecallDueResponse> {
  return serverGet<RecallDueResponse>("/v1/recall/due", path);
}

export function getSession(path: string): Promise<RecallSessionResponse> {
  // Only the website can show company cards, so it alone asks for them
  return serverGet<RecallSessionResponse>(
    "/v1/recall/session?company=true",
    path,
  );
}

export function getInterviewDate(path: string): Promise<InterviewDateResponse> {
  return serverGet<InterviewDateResponse>("/v1/me/interview-date", path);
}

export function getTransferChecks(
  path: string,
): Promise<TransferChecksResponse> {
  return serverGet<TransferChecksResponse>(
    "/v1/practice/transfer-checks",
    path,
  );
}

/** Whether a coding rehearsal can start on an exercise, and how long it runs */
export function getCodingRehearsal(
  path: string,
  exercise: { trackId: string; chapterId: string; exerciseId: string },
): Promise<CodingRehearsalResponse> {
  const query = new URLSearchParams(exercise);
  return serverGet<CodingRehearsalResponse>(
    `/v1/practice/coding-rehearsal?${query}`,
    path,
  );
}

export function getToday(path: string): Promise<TodayResponse> {
  return serverGet<TodayResponse>("/v1/today", path);
}

export function getMixedPractice(path: string): Promise<MixedPracticeResponse> {
  return serverGet<MixedPracticeResponse>("/v1/practice/mixed", path);
}

export function getJobs(path: string): Promise<JobsResponse> {
  return serverGet<JobsResponse>("/v1/jobs", path);
}

/** One job, or null when it isn't this learner's */
export async function getJobById(
  id: string,
  path: string,
): Promise<JobResponse | null> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(`${API_ORIGIN}/v1/jobs/${encodeURIComponent(id)}`, {
    headers: { cookie },
    cache: "no-store",
  });
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`GET /v1/jobs/:id failed with ${res.status}`);
  return (await res.json()) as JobResponse;
}

/** A job's plan, null when it isn't the learner's, or "unchecked" before its match is saved */
export async function getJobPlan(
  id: string,
  path: string,
): Promise<PlanResponse | null | "unchecked"> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(
    `${API_ORIGIN}/v1/jobs/${encodeURIComponent(id)}/plan`,
    { headers: { cookie }, cache: "no-store" },
  );
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (res.status === 404 || res.status === 400) return null;
  if (res.status === 409) return "unchecked";
  if (!res.ok)
    throw new Error(`GET /v1/jobs/:id/plan failed with ${res.status}`);
  return (await res.json()) as PlanResponse;
}

/** What was found about a job's company, or null for a job that isn't the learner's */
export async function getCompany(
  id: string,
  path: string,
): Promise<CompanyResponse | null> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(
    `${API_ORIGIN}/v1/jobs/${encodeURIComponent(id)}/company`,
    { headers: { cookie }, cache: "no-store" },
  );
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok)
    throw new Error(`GET /v1/jobs/:id/company failed with ${res.status}`);
  return (await res.json()) as CompanyResponse;
}

/** A job's kept facts as recall cards, or null for a job that isn't the learner's */
export async function getCompanyCards(
  id: string,
  path: string,
): Promise<CompanyCardsResponse | null> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(
    `${API_ORIGIN}/v1/jobs/${encodeURIComponent(id)}/company/cards`,
    { headers: { cookie }, cache: "no-store" },
  );
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok)
    throw new Error(`GET /v1/jobs/:id/company/cards failed with ${res.status}`);
  return (await res.json()) as CompanyCardsResponse;
}

/** The owner's requested skills, or null for anyone else */
export async function getSkillRequests(
  path: string,
): Promise<SkillRequestsResponse | null> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(`${API_ORIGIN}/v1/skill-requests`, {
    headers: { cookie },
    cache: "no-store",
  });
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (res.status === 403) return null;
  if (!res.ok)
    throw new Error(`GET /v1/skill-requests failed with ${res.status}`);
  return (await res.json()) as SkillRequestsResponse;
}

/** The approved addresses, or null for an account that isn't the owner's */
export async function getApprovals(
  path: string,
): Promise<ApprovalsResponse | null> {
  const cookie = (await headers()).get("cookie") ?? "";
  const res = await fetch(`${API_ORIGIN}/v1/approvals`, {
    headers: { cookie },
    cache: "no-store",
  });
  if (res.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  if (res.status === 403) return null;
  if (!res.ok) throw new Error(`GET /v1/approvals failed with ${res.status}`);
  return (await res.json()) as ApprovalsResponse;
}

export function getMistakes(path: string): Promise<MistakesResponse> {
  return serverGet<MistakesResponse>("/v1/mistakes", path);
}

export function getWeekHours(path: string): Promise<WeekHoursResponse> {
  return serverGet<WeekHoursResponse>("/v1/hours/week", path);
}

export function getSettings(path: string): Promise<SettingsResponse> {
  return serverGet<SettingsResponse>("/v1/me/settings", path);
}

/** What a reset would clear, for each track and for everything */
export function getResetCounts(path: string): Promise<ResetCountsResponse> {
  return serverGet<ResetCountsResponse>("/v1/me/progress", path);
}

export function getProgress(path: string): Promise<ProgressResponse> {
  return serverGet<ProgressResponse>("/v1/progress", path);
}

export function getSkills(
  trackId: string,
  path: string,
): Promise<SkillsResponse> {
  return serverGet<SkillsResponse>(
    `/v1/tracks/${encodeURIComponent(trackId)}/skills`,
    path,
  );
}

export function getRecord(path: string): Promise<RecordResponse> {
  return serverGet<RecordResponse>("/v1/me/record", path);
}

export function getMarks(path: string): Promise<MarksResponse> {
  return serverGet<MarksResponse>("/v1/me/marks", path);
}

export function getStamps(path: string): Promise<StampsResponse> {
  return serverGet<StampsResponse>("/v1/me/stamps", path);
}
