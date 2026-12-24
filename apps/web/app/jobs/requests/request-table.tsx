"use client";

import type {
  JobSkillChoice,
  RequestStatus,
  SkillRequestSummary,
} from "@meritory/contracts";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { interviewDay, REQUEST_STATUS, requestProblem } from "@/lib/jobs";
import { mergeRequest, setRequestStatus } from "@/lib/jobs-api";
import { SkillSelect } from "../skill-select";

const STATUSES = Object.keys(REQUEST_STATUS) as RequestStatus[];

/** Picks where a request stands. Added asks which lesson skill it became. */
function StatusControl({
  request,
  choices,
}: {
  request: SkillRequestSummary;
  choices: JobSkillChoice[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState(request.status);
  const [skill, setSkill] = useState(request.skill);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = `status-${request.id}`;

  async function save(next: RequestStatus, picked: JobSkillChoice | null) {
    setPending(true);
    setProblem(null);
    const outcome = await setRequestStatus(request.id, {
      status: next,
      skill: picked
        ? {
            trackId: picked.trackId,
            chapterId: picked.chapterId,
            skillId: picked.skillId,
          }
        : null,
    });
    setPending(false);
    if (!outcome.ok) {
      setProblem(requestProblem(outcome));
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="sr-only">
        Where {request.name} stands
      </label>
      <div className="field-box">
        <select
          id={id}
          value={status}
          disabled={pending}
          onChange={(event) => {
            const next = event.target.value as RequestStatus;
            setStatus(next);
            // Added waits for the lesson skill it became
            if (next !== "added") void save(next, null);
          }}
          className="text-body text-primary"
        >
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {REQUEST_STATUS[value]}
            </option>
          ))}
        </select>
      </div>
      {status === "added" && request.status !== "added" && (
        <div className="flex flex-col gap-2">
          <SkillSelect
            id={`skill-${request.id}`}
            label="The lesson skill it became"
            choices={choices}
            value={skill}
            onChange={setSkill}
            showLabel
            noneLabel="Pick a skill"
          />
          <Button
            type="button"
            disabled={pending || !skill}
            aria-busy={pending}
            onClick={() => void save("added", skill)}
          >
            {pending ? "Saving" : "Mark it added"}
          </Button>
        </div>
      )}
      {problem && <Alert tone="danger">{problem}</Alert>}
    </div>
  );
}

/** Folds this request into another that names the same skill */
function Merge({
  request,
  others,
}: {
  request: SkillRequestSummary;
  others: SkillRequestSummary[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [into, setInto] = useState(others[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (others.length === 0) return null;
  const id = `merge-${request.id}`;

  async function merge() {
    setPending(true);
    setProblem(null);
    const outcome = await mergeRequest(request.id, into);
    setPending(false);
    if (!outcome.ok) {
      setProblem(requestProblem(outcome));
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        className={`${linkClass} flex min-h-control items-center self-start`}
        onClick={() => setOpen(true)}
      >
        Merge<span className="sr-only"> {request.name}</span>
      </button>
      <Dialog
        open={open}
        title={`Merge ${request.name}`}
        onClose={() => setOpen(false)}
      >
        <p className="text-small text-secondary">
          Use this when two names mean the same skill. Everyone who asked for
          either is kept, and each person still counts once.
        </p>
        <div className="flex flex-col gap-2">
          <label htmlFor={id} className="text-small font-semibold">
            The same skill as
          </label>
          <div className="field-box">
            <select
              id={id}
              value={into}
              onChange={(event) => setInto(event.target.value)}
              className="text-body text-primary"
            >
              {others.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {problem && <Alert tone="danger">{problem}</Alert>}
        <div className="flex flex-wrap items-center gap-4">
          <Button
            type="button"
            disabled={pending}
            aria-busy={pending}
            onClick={() => void merge()}
          >
            {pending ? "Merging" : "Merge them"}
          </Button>
          <button
            type="button"
            className={`${linkClass} flex min-h-control items-center`}
            onClick={() => setOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Dialog>
    </>
  );
}

export function RequestTable({
  requests,
  choices,
}: {
  requests: SkillRequestSummary[];
  choices: JobSkillChoice[];
}) {
  const others = (request: SkillRequestSummary) =>
    requests.filter((other) => other.id !== request.id);
  return (
    <>
      <table className="hidden w-full table-fixed text-left text-small @3xl:table">
        <caption className="sr-only">
          Requested skills, most people first
        </caption>
        <thead>
          <tr className="h-8 border-b border-border-subtle text-secondary">
            <th scope="col" className="font-normal">
              Skill
            </th>
            <th scope="col" className="w-36 font-normal">
              Postings that need it
            </th>
            <th scope="col" className="w-32 font-normal">
              People who asked
            </th>
            <th scope="col" className="w-48 font-normal">
              Soonest interview
            </th>
            <th scope="col" className="w-56 font-normal">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {requests.map((request) => (
            <tr
              key={request.id}
              className="border-b border-border-subtle align-top"
            >
              <th scope="row" className="py-4 pr-6 font-normal">
                <span className="block text-body font-semibold wrap-break-word">
                  {request.name}
                </span>
                <Merge request={request} others={others(request)} />
              </th>
              <td className="py-4 leading-6">{request.postings}</td>
              <td className="py-4 leading-6">{request.people}</td>
              <td className="py-4 pr-3 leading-6">
                {request.soonest ? interviewDay(request.soonest) : "None ahead"}
              </td>
              <td className="py-2">
                <StatusControl request={request} choices={choices} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-col text-small @3xl:hidden">
        {requests.map((request) => (
          <li
            key={request.id}
            className="flex flex-col gap-3 border-b border-border-subtle py-4"
          >
            <h2 className="text-body font-semibold wrap-break-word">
              {request.name}
            </h2>
            <dl className="flex max-w-100 flex-col gap-1">
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Postings that need it</dt>
                <dd>{request.postings}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">People who asked</dt>
                <dd>{request.people}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Soonest interview</dt>
                <dd className="text-right">
                  {request.soonest
                    ? interviewDay(request.soonest)
                    : "None ahead"}
                </dd>
              </div>
            </dl>
            <StatusControl request={request} choices={choices} />
            <Merge request={request} others={others(request)} />
          </li>
        ))}
      </ul>
    </>
  );
}
