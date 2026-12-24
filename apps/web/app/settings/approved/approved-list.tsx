"use client";

import type { ApprovedAccount } from "@meritory/contracts";
import { monthDay } from "@meritory/recall-client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { TextField } from "@/components/text-field";
import {
  approvalProblem,
  approveEmail,
  emailProblem,
  takeBack,
} from "@/lib/approvals";

/** The field that approves an address, before or after it signs up */
export function ApproveForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function approve(event: FormEvent) {
    event.preventDefault();
    setDone(null);
    const wrong = emailProblem(email);
    if (wrong) {
      setProblem(wrong);
      return;
    }
    setPending(true);
    setProblem(null);
    const address = email.trim();
    const outcome = await approveEmail(address);
    setPending(false);
    if (!outcome.ok) {
      setProblem(approvalProblem(outcome));
      return;
    }
    setEmail("");
    setDone(`${address.toLowerCase()} is approved.`);
    router.refresh();
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void approve(event)}
      className="flex max-w-140 flex-col gap-3"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <TextField
            id="approve-email"
            label="Email address"
            type="email"
            autoComplete="off"
            spellCheck={false}
            maxLength={254}
            value={email}
            error={problem ?? undefined}
            onChange={(event) => {
              setEmail(event.target.value);
              setProblem(null);
            }}
          />
        </div>
        <Button type="submit" disabled={pending} aria-busy={pending}>
          {pending ? "Approving" : "Approve"}
        </Button>
      </div>
      <div aria-live="polite">
        {done && <Alert tone="success">{done}</Alert>}
      </div>
    </form>
  );
}

function TakeBack({ account }: { account: ApprovedAccount }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove() {
    setPending(true);
    setProblem(null);
    const outcome = await takeBack(account.id);
    setPending(false);
    if (!outcome.ok) {
      setProblem(approvalProblem(outcome));
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={pending}
        aria-busy={pending}
        aria-label={`Take back approval for ${account.email}`}
        className={`${linkClass} flex min-h-control items-center self-start`}
        onClick={() => void remove()}
      >
        {pending ? "Taking back" : "Take back"}
      </button>
      {problem && <Alert tone="danger">{problem}</Alert>}
    </div>
  );
}

/** Approved addresses, the newest first */
export function ApprovedList({ approved }: { approved: ApprovedAccount[] }) {
  return (
    <table className="w-full table-fixed text-left text-small">
      <caption className="sr-only">Approved email addresses</caption>
      <thead>
        <tr className="h-8 border-b border-border-subtle text-secondary">
          <th scope="col" className="font-normal">
            Email address
          </th>
          <th scope="col" className="hidden w-40 font-normal sm:table-cell">
            Approved on
          </th>
          <th scope="col" className="w-28">
            <span className="sr-only">Take back</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {approved.map((account) => (
          <tr
            key={account.id}
            className="border-b border-border-subtle align-middle"
          >
            <th scope="row" className="py-4 pr-6 font-normal">
              <span className="block text-body font-semibold wrap-anywhere">
                {account.email}
              </span>
              <span className="block text-secondary sm:hidden">
                Approved on {monthDay(account.approvedOn)}
              </span>
            </th>
            <td className="hidden py-4 sm:table-cell">
              {monthDay(account.approvedOn)}
            </td>
            <td className="py-2">
              <TakeBack account={account} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
