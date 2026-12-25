import type {
  MarksResponse,
  ProgressResponse,
  RecordResponse,
  Stamp,
} from "@meritory/contracts";
import { type RankRow, rankRows, type Track } from "@meritory/recall-client";
import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Suspense, use } from "react";
import { AppShell } from "@/components/app-shell";
import { buttonClass } from "@/components/button";
import { StepsLoader } from "@/components/steps-loader";
import {
  type PracticeRow,
  practiceRows,
  type RehearsalRow,
  rehearsalRows,
} from "@/lib/progress";
import {
  getContent,
  getMarks,
  getProgress,
  getRecord,
  getStamps,
  requireMe,
} from "@/lib/server-api";
import {
  PracticeSection,
  ReadinessGates,
  RecallSection,
  RehearsalsSection,
} from "./parts";
import { RanksCard, RecordCard, StampsCard } from "./record-parts";

export const metadata: Metadata = { title: "Progress · Meritory" };

const PATH = "/progress";

type Loaded = Pick<ProgressResponse, "recall" | "gates"> & {
  rows: PracticeRow[];
  rehearsals: RehearsalRow[];
  ranks: RankRow[];
  tracks: Track[];
  /** Each of these says on its own card when it didn't load */
  record: RecordResponse | null;
  marks: MarksResponse | null;
  stamps: Stamp[] | null;
};

/** A read the page can go without, which its card says didn't load */
async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

async function loadProgress(timeZone: string): Promise<Loaded | null> {
  try {
    const [content, progress, record, marks, stamps] = await Promise.all([
      getContent(PATH),
      getProgress(PATH),
      optional(() => getRecord(PATH)),
      optional(() => getMarks(PATH)),
      optional(() => getStamps(PATH)),
    ]);
    const { recall, tracks, gates, ranks, rehearsals } = progress;
    return {
      recall,
      gates,
      rows: practiceRows(content.tracks, tracks),
      // An API from before this list sends none
      rehearsals: rehearsalRows(content.tracks, rehearsals ?? [], timeZone),
      ranks: rankRows(content.tracks, ranks),
      tracks: content.tracks,
      record,
      marks,
      stamps: stamps?.stamps ?? null,
    };
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

function Results({
  load,
  timeZone,
}: {
  load: Promise<Loaded | null>;
  timeZone: string;
}) {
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
        <RehearsalsSection rows={progress.rehearsals} />
        <StampsCard
          stamps={progress.stamps}
          tracks={progress.tracks}
          timeZone={timeZone}
        />
      </div>
      <aside className="flex flex-col gap-4">
        <RecordCard record={progress.record} marks={progress.marks} />
        <ReadinessGates gates={progress.gates} />
        <RanksCard rows={progress.ranks} />
      </aside>
    </div>
  );
}

export default async function ProgressPage() {
  const me = await requireMe(PATH);
  // Not awaited, so the heading shows while the results load
  const load = loadProgress(me.timeZone);
  return (
    <AppShell page="progress" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display">Progress</h1>
          <p className="text-small text-secondary">
            Recall, practice, and rehearsals from the last 30 days
          </p>
        </header>
        <Suspense fallback={<StepsLoader label="Loading your progress" />}>
          <Results load={load} timeZone={me.timeZone} />
        </Suspense>
      </div>
    </AppShell>
  );
}
