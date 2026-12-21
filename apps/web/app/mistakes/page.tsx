import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Suspense, use } from "react";
import { AppShell } from "@/components/app-shell";
import { buttonClass } from "@/components/button";
import { StepsLoader } from "@/components/steps-loader";
import { yearIn } from "@/lib/days";
import {
  type MistakeRow,
  mistakeRows,
  openLine,
  recallButton,
  recallsDue,
} from "@/lib/mistakes";
import { getContent, getMistakes, requireMe } from "@/lib/server-api";
import { MistakeList } from "./parts";

export const metadata: Metadata = { title: "Mistakes · Meritory" };

const PATH = "/mistakes";

interface Loaded {
  rows: MistakeRow[];
  open: string;
  recalls: number;
}

async function loadMistakes(thisYear: string): Promise<Loaded | null> {
  try {
    const [content, { mistakes }] = await Promise.all([
      getContent(PATH),
      getMistakes(PATH),
    ]);
    return {
      rows: mistakeRows(mistakes, content.tracks, thisYear),
      open: openLine(mistakes),
      recalls: recallsDue(mistakes).length,
    };
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

function Heading() {
  return <h1 className="text-display">Mistakes</h1>;
}

function Mistakes({ load }: { load: Promise<Loaded | null> }) {
  const loaded = use(load);
  if (!loaded) {
    return (
      <>
        <Heading />
        <div role="alert" className="flex flex-col gap-3">
          <h2 className="text-body font-semibold">Your mistakes didn't load</h2>
          <p className="text-small text-secondary">
            Check your connection, then try again. Nothing you've done is lost.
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
  const { rows, open, recalls } = loaded;
  if (rows.length === 0) {
    return (
      <>
        <Heading />
        <div className="flex max-w-140 flex-col gap-3">
          <h2 className="text-body font-semibold">Nothing to fix right now</h2>
          <p className="text-small text-secondary">
            An exercise you miss waits here for its first recall the next day. A
            card you miss on 3 different days comes here too.
          </p>
        </div>
      </>
    );
  }
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex flex-col gap-1">
          <Heading />
          <p className="text-small text-secondary">{open}</p>
        </div>
        {recalls > 0 && (
          <Link
            href={`${PATH}/recall`}
            className={`${buttonClass()} w-full sm:w-50`}
          >
            {recallButton(recalls)}
          </Link>
        )}
      </header>
      <MistakeList rows={rows} />
    </>
  );
}

export default async function MistakesPage() {
  const me = await requireMe(PATH);
  // Not awaited, so the heading shows while the mistakes load
  const load = loadMistakes(yearIn(me.timeZone));
  return (
    <AppShell page="mistakes" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <Suspense
          fallback={
            <>
              <Heading />
              <StepsLoader label="Loading your mistakes" />
            </>
          }
        >
          <Mistakes load={load} />
        </Suspense>
      </div>
    </AppShell>
  );
}
