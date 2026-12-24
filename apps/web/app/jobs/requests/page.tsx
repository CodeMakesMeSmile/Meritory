import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { getSkillRequests, requireMe } from "@/lib/server-api";
import { RequestTable } from "./request-table";

export const metadata: Metadata = { title: "Requested skills · Meritory" };

const PATH = "/jobs/requests";

export default async function RequestsPage() {
  const me = await requireMe(PATH);
  const data = me.owner ? await getSkillRequests(PATH) : null;
  return (
    <AppShell page="jobs" user={me}>
      <div className="@container mx-auto flex max-w-281 flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-display">Requested skills</h1>
          <p className="text-small text-secondary">
            Private to you. Counts are postings and people, never names.
          </p>
        </div>
        {!data ? (
          <p className="text-small text-secondary">
            Only the owner's account can see requested skills.
          </p>
        ) : data.requests.length === 0 ? (
          <div className="flex max-w-140 flex-col gap-3">
            <h2 className="text-body font-semibold">No requests yet</h2>
            <p className="text-small text-secondary">
              When someone asks for a skill their job needs and no lesson
              covers, it shows here with how many postings and people need it.
            </p>
          </div>
        ) : (
          <>
            <RequestTable requests={data.requests} choices={data.choices} />
            <p className="text-small text-secondary">
              Learners see Requested, Planned, Added, or Not planned, with no
              dates. Counts are a hint about what to write next, not a ranking.
            </p>
          </>
        )}
      </div>
    </AppShell>
  );
}
