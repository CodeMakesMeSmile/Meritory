import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getJobById, requireMe } from "@/lib/server-api";
import { NotOpen } from "../parts";
import { CheckMatch } from "./check-match";

export const metadata: Metadata = { title: "Check the match · Meritory" };

export default async function JobPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const path = `/jobs/${encodeURIComponent(id)}`;
  const me = await requireMe(path);
  if (!me.owner) {
    return (
      <AppShell page="jobs" user={me}>
        <h1 className="text-display">Check the match</h1>
        <NotOpen />
      </AppShell>
    );
  }
  const job = await getJobById(id, path);
  if (!job) notFound();
  return (
    <AppShell page="jobs" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <CheckMatch job={job} />
      </div>
    </AppShell>
  );
}
