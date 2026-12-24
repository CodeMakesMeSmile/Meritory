import type { JobSummary } from "@meritory/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Suspense, use } from "react";
import { AppShell } from "@/components/app-shell";
import { buttonClass, linkClass } from "@/components/button";
import { StepsLoader } from "@/components/steps-loader";
import { savedLine } from "@/lib/jobs";
import { getJobs, requireMe } from "@/lib/server-api";
import { JobList, NotOpen } from "./parts";

export const metadata: Metadata = { title: "Jobs · Meritory" };

const PATH = "/jobs";

async function loadJobs(): Promise<JobSummary[] | null> {
  try {
    return (await getJobs(PATH)).jobs;
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

function Heading({ line }: { line?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-display">Jobs</h1>
      {line && <p className="text-small text-secondary">{line}</p>}
    </div>
  );
}

function Jobs({ load }: { load: Promise<JobSummary[] | null> }) {
  const jobs = use(load);
  if (!jobs) {
    return (
      <>
        <Heading />
        <div role="alert" className="flex flex-col gap-3">
          <h2 className="text-body font-semibold">Your jobs didn't load</h2>
          <p className="text-small text-secondary">
            Check your connection, then try again. Nothing you saved is lost.
          </p>
          <Link
            href={PATH}
            className={`${buttonClass("secondary")} self-start`}
          >
            Try again
          </Link>
        </div>
      </>
    );
  }
  if (jobs.length === 0) {
    return (
      <>
        <Heading line={savedLine(0)} />
        <div className="flex max-w-140 flex-col gap-3">
          <h2 className="text-body font-semibold">No jobs yet</h2>
          <p className="text-small text-secondary">
            Paste a job posting, and Meritory makes a plan from the lessons it
            has. You'll check every match before it's used.
          </p>
          <Link href={`${PATH}/new`} className={`${buttonClass()} self-start`}>
            Add a job
          </Link>
        </div>
      </>
    );
  }
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <Heading line={savedLine(jobs.length)} />
        <Link
          href={`${PATH}/new`}
          className={`${buttonClass()} w-full sm:w-auto`}
        >
          Add a job
        </Link>
      </header>
      <JobList jobs={jobs} />
      <p className="text-small text-secondary">
        Only the active job changes your plan. Reviews already due stay where
        they are.
      </p>
      <Link
        href={`${PATH}/requests`}
        className={`${linkClass} flex min-h-control items-center self-start`}
      >
        Requested skills
      </Link>
    </>
  );
}

export default async function JobsPage() {
  const me = await requireMe(PATH);
  // Not awaited, so the heading shows while the jobs load
  const load = me.owner ? loadJobs() : null;
  return (
    <AppShell page="jobs" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        {load ? (
          <Suspense
            fallback={
              <>
                <Heading />
                <StepsLoader label="Loading your jobs" />
              </>
            }
          >
            <Jobs load={load} />
          </Suspense>
        ) : (
          <>
            <Heading />
            <NotOpen />
          </>
        )}
      </div>
    </AppShell>
  );
}
