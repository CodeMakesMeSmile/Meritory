import type {
  ConfirmMatchBody,
  CreateJobBody,
  JobResponse,
} from "@meritory/contracts";

export type JobOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "signed_out" | "offline" | "failed"; code?: string };

async function send<T>(
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown },
): Promise<JobOutcome<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/jobs${path}`, {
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
