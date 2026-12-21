import type { ReactNode } from "react";
import { KeepSession } from "./keep-session";
import { TimeZoneSync } from "./time-zone-sync";

/** The page around a sitting, without the rail so the card has the page */
export function SittingShell({
  timeZone,
  children,
}: {
  timeZone: string;
  children: ReactNode;
}) {
  return (
    <main className="graph-paper min-h-screen px-4 py-8 md:py-10">
      <KeepSession />
      <TimeZoneSync timeZone={timeZone} />
      <div className="mx-auto flex max-w-180 flex-col gap-5">{children}</div>
    </main>
  );
}

/** What a sitting shows when it has no cards */
export function SittingMessage({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action: ReactNode;
}) {
  return (
    <>
      <div className="flex flex-col gap-2 border border-accent bg-card p-5 md:p-8">
        <h1 className="text-h2">{title}</h1>
        <p className="text-secondary">{text}</p>
      </div>
      <div className="flex justify-end">{action}</div>
    </>
  );
}
