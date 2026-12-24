import type {
  CompanyCardsResponse,
  CompanyResponse,
  ConfirmMatchBody,
  CreateJobBody,
  JobResponse,
  SaveCardsBody,
  SaveFactsBody,
  SetRequestBody,
} from "@meritory/contracts";

export type JobOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "signed_out" | "offline" | "failed"; code?: string };

async function send<T>(
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown },
  base = "/api/v1/jobs",
): Promise<JobOutcome<T>> {
  return call<T>(`${base}${path}`, init);
}

export async function call<T>(
  url: string,
  init: { method: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown },
): Promise<JobOutcome<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method,
      cache: "no-store",
      headers:
        init.body === undefined
          ? undefined
          : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 401) return { ok: false, reason: "signed_out" };
  if (res.status === 204) return { ok: true, value: null as T };
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // A body that isn't JSON counts as a failed request
  }
  if (!res.ok || data === null) {
    const code = (data as { code?: unknown } | null)?.code;
    return {
      ok: false,
      reason: "failed",
      code: typeof code === "string" ? code : undefined,
    };
  }
  return { ok: true, value: data as T };
}

const one = (id: string) => `/${encodeURIComponent(id)}`;

export const createJob = (body: CreateJobBody) =>
  send<JobResponse>("", { method: "POST", body });

export const getJob = (id: string) =>
  send<JobResponse>(one(id), { method: "GET" });

export const readJobAgain = (id: string) =>
  send<JobResponse>(`${one(id)}/read`, { method: "POST" });

export const confirmMatch = (id: string, body: ConfirmMatchBody) =>
  send<JobResponse>(`${one(id)}/requirements`, { method: "PUT", body });

export const makeActive = (id: string) =>
  send<null>(`${one(id)}/active`, { method: "POST" });

export const deleteJob = (id: string) =>
  send<null>(one(id), { method: "DELETE" });

export const setInterviewDate = (id: string, interviewOn: string | null) =>
  send<null>(`${one(id)}/interview`, { method: "PUT", body: { interviewOn } });

export const requestSkill = (id: string, quote: string) =>
  send<null>(`${one(id)}/requests`, { method: "POST", body: { quote } });

export const setRequestStatus = (id: string, body: SetRequestBody) =>
  send<null>(one(id), { method: "PUT", body }, "/api/v1/skill-requests");

export const mergeRequest = (id: string, into: string) =>
  send<null>(
    `${one(id)}/merge`,
    { method: "POST", body: { into } },
    "/api/v1/skill-requests",
  );

export const getCompany = (id: string) =>
  send<CompanyResponse>(`${one(id)}/company`, { method: "GET" });

export const lookUpCompany = (id: string, website: string) =>
  send<CompanyResponse>(`${one(id)}/company`, {
    method: "POST",
    body: { website },
  });

export const saveFacts = (id: string, facts: SaveFactsBody["facts"]) =>
  send<CompanyResponse>(`${one(id)}/company/facts`, {
    method: "PUT",
    body: { facts },
  });

export const addNote = (id: string, fact: string) =>
  send<CompanyResponse>(`${one(id)}/company/notes`, {
    method: "POST",
    body: { fact },
  });

export const dropFact = (id: string, factId: string) =>
  send<null>(`${one(id)}/company/facts/${encodeURIComponent(factId)}`, {
    method: "DELETE",
  });

export const saveCards = (id: string, cards: SaveCardsBody["cards"]) =>
  send<CompanyCardsResponse>(`${one(id)}/company/cards`, {
    method: "PUT",
    body: { cards },
  });

export const removeCard = (id: string, factId: string) =>
  send<null>(`${one(id)}/company/cards/${encodeURIComponent(factId)}`, {
    method: "DELETE",
  });
