import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { linkClass } from "@/components/button";
import { getApprovals, requireMe } from "@/lib/server-api";
import { ApprovedList, ApproveForm } from "./approved-list";

export const metadata: Metadata = { title: "Approved accounts · Meritory" };

const PATH = "/settings/approved";

export default async function ApprovedPage() {
  const me = await requireMe(PATH);
  const data = me.owner ? await getApprovals(PATH) : null;
  return (
    <AppShell page="settings" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-display">Approved accounts</h1>
          <p className="text-small text-secondary">
            These email addresses get the lessons. Everyone else gets the sample
            track.
          </p>
        </div>
        {!data ? (
          <p className="text-small text-secondary">
            Only the owner's account can approve accounts.
          </p>
        ) : (
          <>
            {!data.on && (
              <p className="max-w-140 text-small text-secondary">
                Lessons are open to every account right now, so this list isn't
                used yet. It takes effect once lessons are set to approved
                accounts only.
              </p>
            )}
            <ApproveForm />
            {data.approved.length === 0 ? (
              <div className="flex max-w-140 flex-col gap-3">
                <h2 className="text-body font-semibold">
                  No one is approved yet
                </h2>
                <p className="text-small text-secondary">
                  Until you approve an email address, only your own account gets
                  the lessons.
                </p>
              </div>
            ) : (
              <>
                <ApprovedList approved={data.approved} />
                <p className="text-small text-secondary">
                  Taking approval back keeps that person's progress. They get
                  the sample track until you approve them again.
                </p>
              </>
            )}
          </>
        )}
        <Link
          href="/settings"
          className={`${linkClass} flex min-h-control items-center self-start`}
        >
          Back to Settings
        </Link>
      </div>
    </AppShell>
  );
}
