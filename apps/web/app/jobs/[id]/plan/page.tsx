import type { PlanResponse } from "@meritory/contracts";
import { LEVEL_MAX, LEVEL_PLACES, levelWords } from "@meritory/recall-client";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { buttonClass, linkClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import { chapterPath } from "@/lib/content";
import {
  askedLine,
  planIntro,
  REQUEST_STATUS,
  requestedLine,
} from "@/lib/jobs";
import { getJobPlan, requireMe } from "@/lib/server-api";
import { NotOpen } from "../../parts";
import { InterviewDate } from "./interview-date";
import { RequestSkill } from "./request-skill";

export const metadata: Metadata = { title: "Your plan · Meritory" };

function LearnFirst({ plan }: { plan: PlanResponse }) {
  return (
    <section aria-labelledby="learn-first" className="flex flex-col">
      <h2 id="learn-first" className="text-h3">
        Learn first
      </h2>
      <p className="mt-1 text-small text-secondary">
        In the order your new lessons will come. The most asked-for skills you
        haven't learned yet go first.
      </p>
      {plan.learnFirst.length === 0 ? (
        <p className="mt-4 text-small text-secondary">
          Nothing this job asks for has a lesson yet, so your lessons keep their
          usual order.
        </p>
      ) : (
        <ol className="mt-2 flex flex-col">
          {plan.learnFirst.map((skill, index) => (
            <li
              key={`${skill.trackId}/${skill.chapterId}/${skill.skillId}`}
              className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-2 border-b border-border-subtle py-4"
            >
              <span className="text-small text-secondary">{index + 1}</span>
              <div className="flex flex-col gap-1">
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-body font-semibold">{skill.name}</span>
                  <span className="text-small font-semibold text-gold">
                    {skill.track}
                  </span>
                </p>
                <p className="text-small text-secondary">{askedLine(skill)}</p>
              </div>
              <span className="pt-1.5">
                <span className="sr-only">{levelWords(skill.level, null)}</span>
                <CountSquares
                  filled={LEVEL_PLACES[skill.level]}
                  total={LEVEL_MAX}
                />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function NotCovered({ plan }: { plan: PlanResponse }) {
  if (plan.notCovered.length === 0) return null;
  return (
    <section aria-labelledby="not-covered" className="flex flex-col">
      <h2 id="not-covered" className="text-h3">
        Not covered yet
      </h2>
      <ul className="mt-2 flex flex-col">
        {plan.notCovered.map((item, index) => (
          <li
            // Two lines can quote the same words
            key={`${index}-${item.quote}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-border-subtle py-4"
          >
            <div className="flex flex-col gap-1">
              <span className="text-body font-semibold wrap-break-word">
                {item.quote}
              </span>
              <span className="text-small text-secondary">
                {item.request
                  ? requestedLine(item.request.requestedOn)
                  : item.required
                    ? "Required"
                    : "Nice to have"}
              </span>
            </div>
            {item.request ? (
              <span className="flex min-h-control items-start pt-0.5 text-small font-semibold text-secondary">
                {REQUEST_STATUS[item.request.status]}
              </span>
            ) : (
              <RequestSkill id={plan.job.id} quote={item.quote} />
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-small text-secondary">
        Missing skills you request are counted, without your name, so the next
        lessons written are the ones people need. Meritory doesn't write lessons
        with AI. A person writes each one, so a request may take a while.
      </p>
    </section>
  );
}

export default async function PlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const jobPath = `/jobs/${encodeURIComponent(id)}`;
  const path = `${jobPath}/plan`;
  const me = await requireMe(path);
  if (!me.owner) {
    return (
      <AppShell page="jobs" user={me}>
        <h1 className="text-display">Your plan</h1>
        <NotOpen />
      </AppShell>
    );
  }
  const plan = await getJobPlan(id, path);
  if (plan === null) notFound();
  // Nothing is planned until the match is saved
  if (plan === "unchecked") redirect(jobPath);
  const { job, next } = plan;
  return (
    <AppShell page="jobs" user={me}>
      <div className="@container mx-auto flex max-w-281 flex-col gap-8">
        <header className="flex flex-col gap-4 @3xl:flex-row @3xl:items-start @3xl:justify-between">
          <div className="flex flex-col gap-2">
            <h1 className="text-display">Your plan</h1>
            <p className="text-small text-secondary">
              {planIntro(job, plan.daysLeft)}
            </p>
          </div>
          {next ? (
            <Link
              href={chapterPath(next.trackId, next.chapterId)}
              className={`${buttonClass("primary")} w-full @3xl:w-auto`}
            >
              Start the next lesson
            </Link>
          ) : null}
        </header>
        {!job.active && (
          <p className="text-small">
            This job isn't active, so your lessons follow another job or their
            usual order. Make it active on{" "}
            <Link href="/jobs" className={linkClass}>
              Jobs
            </Link>
            .
          </p>
        )}
        <div className="grid gap-8 @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:gap-6">
          <div className="flex flex-col gap-8">
            <LearnFirst plan={plan} />
            <NotCovered plan={plan} />
            <p className="text-small text-secondary">
              The active job changes the order of new lessons only. Reviews
              already due stay where they are.
            </p>
          </div>
          <div className="flex flex-col gap-4">
            <InterviewDate id={job.id} date={job.interviewOn} />
            <Link
              href={jobPath}
              className={`${linkClass} flex min-h-control items-center self-start`}
            >
              Check the match again
            </Link>
            <Link
              href={`${jobPath}/company`}
              className={`${linkClass} flex min-h-control items-center self-start`}
            >
              Company facts
            </Link>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
