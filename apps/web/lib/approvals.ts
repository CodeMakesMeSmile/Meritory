import {
  APPROVAL_ERRORS,
  type ApprovalsResponse,
  MAX_EMAIL,
} from "@meritory/contracts";
import { call, type JobOutcome } from "./jobs-api";

const BASE = "/api/v1/approvals";

export const approveEmail = (email: string) =>
  call<ApprovalsResponse>(BASE, { method: "POST", body: { email } });

export const takeBack = (id: string) =>
  call<ApprovalsResponse>(`${BASE}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What's wrong with an address before it's sent, or null when it can be approved */
export function emailProblem(email: string): string | null {
  const address = email.trim();
  if (address === "") return "Enter an email address.";
  if (address.length > MAX_EMAIL || !EMAIL.test(address)) {
    return "That doesn't look like an email address. Check it and try again.";
  }
  return null;
}

/** The message for an approval or a take-back that failed */
export function approvalProblem(
  outcome: Extract<JobOutcome<unknown>, { ok: false }>,
): string {
  if (outcome.reason === "offline") {
    return "You're offline. Try again once you're connected.";
  }
  if (outcome.reason === "signed_out") {
    return "You were signed out. Sign in again, then try once more.";
  }
  if (outcome.code === APPROVAL_ERRORS.full) {
    return "The list is full. Take an address back to approve another.";
  }
  if (outcome.code === APPROVAL_ERRORS.ownerOnly) {
    return "Only the owner's account can approve accounts.";
  }
  return "That didn't save. Try again in a minute.";
}
