import type { ProgressResponse } from "@meritory/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Suspense, use } from "react";
import { AppShell } from "@/components/app-shell";
import { buttonClass } from "@/components/button";
import { StepsLoader } from "@/components/steps-loader";
import { type PracticeRow, practiceRows } from "@/lib/progress";
import { getContent, getProgress, requireMe } from "@/lib/server-api";
import { PracticeSection, ReadinessGates, RecallSection } from "./parts";

export const metadata: Metadata = { title: "Progress · Meritory" };

const PATH = "/progress";

type Loaded = Pick<ProgressResponse, "recall" | "gates"> & {
  rows: PracticeRow[];
};

async function loadProgress(): Promise<Loaded | null> {
  try {
    const [content, { recall, tracks, gates }] = await Promise.all([
      getContent(PATH),
      getProgress(PATH),
    ]);
    return { recall, gates, rows: practiceRows(content.tracks, tracks) };
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

function Results({ load }: { load: Promise<Loaded | null> }) {
  const progress = use(load);
  if (!progress) {
    return (
      <div role="alert" className="flex flex-col gap-3">
        <h2 className="text-body font-semibold">Your progress didn't load</h2>
        <p className="text-small text-secondary">
          Check your connection, then try again. Nothing you've done is lost.
        </p>
        <Link href={PATH} className={`${buttonClass("secondary")} self-start`}>
          Try again
        </Link>
      </div>
    );
  }
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-10">
        <RecallSection recall={progress.recall} />
        <PracticeSection rows={progress.rows} />
      </div>
      <ReadinessGates gates={progress.gates} />
    </div>
  );
}

export default async function ProgressPage() {
  const me = await requireMe(PATH);
  // Not awaited, so the heading shows while the results load
  const load = loadProgress();
  return (
    <AppShell page="progress" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display">Progress</h1>
          <p className="text-small text-secondary">
            Recall and practice from the last 30 days
          </p>
        </header>
        <Suspense fallback={<StepsLoader label="Loading your progress" />}>
          <Results load={load} />
        </Suspense>
      </div>
    </AppShell>
  );
}
