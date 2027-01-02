import {
  daysOnRecordText,
  thisWeekText,
  weekSquares,
} from "@meritory/recall-client";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { getRecord } from "@/lib/server-api";
import { CountSquares } from "./count-squares";
import { DraftOwner } from "./draft-owner";
import { KeepSession } from "./keep-session";
import { LogoLockup } from "./logo";
import { TimeZoneSync } from "./time-zone-sync";

type Page =
  | "home"
  | "chapter"
  | "mistakes"
  | "skill-map"
  | "progress"
  | "jobs"
  | "settings";

function NavItem({
  href,
  current,
  inset = "px-2 md:px-3",
  children,
}: {
  href: string;
  current: boolean;
  inset?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={`focus-ring flex h-control items-center rounded-control text-body md:shrink-0 ${inset} ${
        current
          ? "bg-accent text-on-accent forced-colors:border-2"
          : "text-primary hover:bg-sunken"
      }`}
    >
      {children}
    </Link>
  );
}

/** Days on record and this week's squares, at the foot of the rail */
async function RailRecord() {
  let record: Awaited<ReturnType<typeof getRecord>>;
  try {
    record = await getRecord("/");
  } catch (error) {
    // The rest of the page still works without it
    unstable_rethrow(error);
    return null;
  }
  const squares = weekSquares(record.thisWeek);
  return (
    <div className="hidden flex-col gap-2 px-3 pt-5 text-small text-secondary md:flex">
      <p>{daysOnRecordText(record.daysOnRecord)}</p>
      <p className="flex items-center gap-2">
        This week
        {squares ? (
          <>
            <CountSquares filled={squares.filled} total={squares.total} />
            <span className="sr-only">{thisWeekText(record.thisWeek)}</span>
          </>
        ) : (
          <span>{thisWeekText(record.thisWeek)}</span>
        )}
      </p>
    </div>
  );
}

/** The rail beside every signed-in page that isn't a recall sitting */
export function AppShell({
  page,
  user,
  children,
}: {
  page: Page;
  /** Owner marks the account that runs the AI, the only one with Jobs for now */
  user: { id: string; name: string; timeZone: string; owner?: boolean };
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <KeepSession />
      <DraftOwner userId={user.id} />
      <TimeZoneSync timeZone={user.timeZone} />
      <nav
        aria-label="Main"
        className="flex flex-wrap items-center gap-x-2 gap-y-3 bg-rail px-4 py-3 md:sticky md:top-0 md:h-screen md:w-59 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:gap-1 md:overflow-y-auto md:p-6"
      >
        <span className="px-3 md:mb-5">
          <LogoLockup />
        </span>
        {/* On a phone Settings and the account sit beside the logo, with the pages on their own row */}
        <div className="order-3 flex w-full flex-wrap gap-1 md:order-none md:w-auto md:flex-col">
          <NavItem href="/" current={page === "home"}>
            Home
          </NavItem>
          <NavItem href="/mistakes" current={page === "mistakes"}>
            Mistakes
          </NavItem>
          <NavItem href="/skill-map" current={page === "skill-map"}>
            Skill map
          </NavItem>
          <NavItem href="/progress" current={page === "progress"}>
            Progress
          </NavItem>
          {user.owner && (
            <NavItem href="/jobs" current={page === "jobs"}>
              Jobs
            </NavItem>
          )}
        </div>
        <div className="order-2 ml-auto flex min-w-0 items-center gap-1 md:contents">
          <NavItem href="/settings" current={page === "settings"}>
            Settings
          </NavItem>
          <div className="min-w-0 md:mt-auto">
            <NavItem href="/account" current={false} inset="px-3">
              <span className="max-w-18 truncate sm:max-w-32 md:max-w-none">
                {user.name}
              </span>
            </NavItem>
          </div>
        </div>
        <Suspense fallback={null}>
          <RailRecord />
        </Suspense>
      </nav>
      <main className="graph-paper min-w-0 flex-1 px-4 py-8 md:px-10 md:py-9">
        {children}
      </main>
    </div>
  );
}
