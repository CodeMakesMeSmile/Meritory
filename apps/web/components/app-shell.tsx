import Link from "next/link";
import type { ReactNode } from "react";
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
      className={`focus-ring flex h-control items-center rounded-control text-body ${inset} ${
        current ? "bg-accent text-on-accent" : "text-primary hover:bg-sunken"
      }`}
    >
      {children}
    </Link>
  );
}

/** The rail beside every signed-in page that isn't a recall sitting */
export function AppShell({
  page,
  user,
  children,
}: {
  page: Page;
  user: { id: string; name: string; timeZone: string };
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <KeepSession />
      <DraftOwner userId={user.id} />
      <TimeZoneSync timeZone={user.timeZone} />
      <nav
        aria-label="Main"
        className="flex flex-wrap items-center gap-x-2 gap-y-3 bg-rail px-4 py-3 md:sticky md:top-0 md:h-screen md:w-59 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:gap-6 md:p-6"
      >
        <span className="px-3">
          <LogoLockup />
        </span>
        {/* On a phone the account sits beside the logo, with the pages on their own row */}
        <div className="order-3 flex w-full flex-wrap gap-1 md:order-none md:w-auto md:flex-col">
          <NavItem href="/" current={page === "home"}>
            Home
          </NavItem>
          <NavItem href="/skill-map" current={page === "skill-map"}>
            Skill map
          </NavItem>
          <NavItem href="/progress" current={page === "progress"}>
            Progress
          </NavItem>
          <NavItem href="/settings" current={page === "settings"}>
            Settings
          </NavItem>
        </div>
        <div className="order-2 ml-auto flex min-w-0 items-center gap-2 md:order-none md:mt-auto md:ml-0 md:flex-col md:items-stretch md:gap-3">
          <NavItem href="/account" current={false} inset="px-3">
            <span className="max-w-32 truncate md:max-w-none">{user.name}</span>
          </NavItem>
        </div>
      </nav>
      <main className="graph-paper min-w-0 flex-1 px-4 py-8 md:px-10 md:py-9">
        {children}
      </main>
    </div>
  );
}
