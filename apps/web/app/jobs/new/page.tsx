import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { requireMe } from "@/lib/server-api";
import { NotOpen } from "../parts";
import { AddJobForm } from "./add-job-form";

export const metadata: Metadata = { title: "Add a job · Meritory" };

export default async function AddJobPage() {
  const me = await requireMe("/jobs/new");
  return (
    <AppShell page="jobs" user={me}>
      <div className="flex max-w-164 flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-display">Add a job</h1>
          <p className="text-small text-secondary">
            Paste the posting, and Meritory matches it to the lessons it has.
          </p>
        </div>
        {me.owner ? <AddJobForm /> : <NotOpen />}
      </div>
    </AppShell>
  );
}
