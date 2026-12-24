import type { JobSummary } from "@meritory/contracts";
import Link from "next/link";
import { linkClass } from "@/components/button";
import { interviewDay, matchLine } from "@/lib/jobs";
import { MakeActive } from "./make-active";

const actionClass = `${linkClass} flex min-h-control items-center self-start`;

export function NotOpen() {
  return (
    <div className="flex max-w-140 flex-col gap-3">
      <h2 className="text-body font-semibold">Job prep isn't open yet</h2>
      <p className="text-small text-secondary">
        It reads postings with an AI provider, so it's open to the owner's
        account for now.
      </p>
    </div>
  );
}

/** What a job's row offers next */
function Action({ job }: { job: JobSummary }) {
  if (job.active) {
    return (
      <span className="flex min-h-control items-center text-small font-semibold text-gold">
        Active
      </span>
    );
  }
  if (job.status === "confirmed") return <MakeActive id={job.id} />;
  if (job.status === "reading") return null;
  return (
    <Link href={`/jobs/${encodeURIComponent(job.id)}`} className={actionClass}>
      {job.status === "checking" ? "Check the match" : "Try again"}
    </Link>
  );
}

function Name({ job }: { job: JobSummary }) {
  const title =
    job.status === "confirmed" ? (
      <Link
        href={`/jobs/${encodeURIComponent(job.id)}/plan`}
        className="focus-ring hover:underline"
      >
        {job.title}
      </Link>
    ) : (
      job.title
    );
  return (
    <>
      <span className="block text-body font-semibold wrap-break-word">
        {title}
      </span>
      <span className="mt-1 block text-secondary wrap-break-word">
        {job.company}
      </span>
    </>
  );
}

export function JobList({ jobs }: { jobs: JobSummary[] }) {
  return (
    <div className="@container">
      <table className="hidden w-full table-fixed text-left text-small @3xl:table">
        <caption className="sr-only">Saved jobs, newest first</caption>
        <thead>
          <tr className="h-8 border-b border-border-subtle text-secondary">
            <th scope="col" className="font-normal">
              Job
            </th>
            <th scope="col" className="w-50 font-normal">
              Interview
            </th>
            <th scope="col" className="w-60 font-normal">
              Match
            </th>
            <th scope="col" className="w-34 font-normal">
              <span className="sr-only">Next step</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr
              key={job.id}
              className="border-b border-border-subtle align-top"
            >
              <th scope="row" className="py-4 pr-8 font-normal">
                <Name job={job} />
              </th>
              <td className="py-4 pr-3 leading-6">
                <span className={job.interviewOn ? "" : "text-secondary"}>
                  {interviewDay(job.interviewOn)}
                </span>
              </td>
              <td className="py-4 pr-3 leading-6">
                <span
                  className={job.status === "confirmed" ? "" : "text-secondary"}
                >
                  {matchLine(job)}
                </span>
              </td>
              <td className="py-2">
                <Action job={job} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-col text-small @3xl:hidden">
        {jobs.map((job) => (
          <li
            key={job.id}
            className="flex flex-col border-b border-border-subtle py-4"
          >
            <h2>
              <Name job={job} />
            </h2>
            <dl className="mt-3 mb-1 flex max-w-100 flex-col gap-1">
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Interview</dt>
                <dd className="text-right">{interviewDay(job.interviewOn)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Match</dt>
                <dd className="text-right">{matchLine(job)}</dd>
              </div>
            </dl>
            <Action job={job} />
          </li>
        ))}
      </ul>
    </div>
  );
}
