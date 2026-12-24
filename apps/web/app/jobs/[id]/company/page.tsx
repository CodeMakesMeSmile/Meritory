import type { CompanyResponse } from "@meritory/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { linkClass } from "@/components/button";
import { getCompany, requireMe } from "@/lib/server-api";
import { NotOpen } from "../../parts";
import { AddNote } from "./add-note";
import { FactList } from "./fact-list";
import { LookAgain, LookUpForm } from "./look-up";
import { Looking } from "./looking";

export const metadata: Metadata = { title: "Company facts · Meritory" };

function Heading({ company }: { company: string }) {
  return (
    <header className="flex flex-col gap-2">
      <h1 className="text-display">Company facts</h1>
      <p className="text-small text-secondary">{company}</p>
    </header>
  );
}

/** What the look-up says, above the facts when there are any */
function Status({ id, found }: { id: string; found: CompanyResponse }) {
  switch (found.status) {
    case "none":
      return (
        <section
          aria-labelledby="look-up-title"
          className="flex max-w-148 flex-col gap-4"
        >
          <div className="flex flex-col gap-1">
            <h2 id="look-up-title" className="text-h3">
              Look up {found.company}
            </h2>
            <p className="text-small text-secondary">
              Meritory searches the web for the product, values, interview
              stages, and recent news, starting from the company's own site.
              Each fact comes with its source, and nothing is used until you
              tick it.
            </p>
          </div>
          <LookUpForm id={id} website={null} label="Look it up" />
        </section>
      );
    case "looking":
      return <Looking id={id} company={found.company} />;
    case "failed":
      return (
        <section className="flex max-w-148 flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-body font-semibold">
              The company lookup didn't finish
            </h2>
            <p className="text-small text-secondary">
              Nothing was saved. Your plan still works without company facts.
            </p>
          </div>
          {found.website && <LookAgain id={id} website={found.website} />}
        </section>
      );
    default:
      return null;
  }
}

export default async function CompanyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const jobPath = `/jobs/${encodeURIComponent(id)}`;
  const path = `${jobPath}/company`;
  const me = await requireMe(path);
  if (!me.owner) {
    return (
      <AppShell page="jobs" user={me}>
        <h1 className="text-display">Company facts</h1>
        <NotOpen />
      </AppShell>
    );
  }
  const found = await getCompany(id, path);
  if (found === null) notFound();
  const { facts } = found;
  const nothingFound = found.status === "found" && facts.length === 0;
  return (
    <AppShell page="jobs" user={me}>
      <div className="@container mx-auto flex max-w-281 flex-col gap-8">
        {facts.length > 0 ? (
          <>
            <FactList
              // A new look-up, note, or drop starts over from what's saved
              key={facts.map((fact) => fact.id).join("|")}
              id={id}
              company={found.company}
              facts={facts}
            />
            <Status id={id} found={found} />
          </>
        ) : (
          <>
            <Heading company={found.company} />
            <Status id={id} found={found} />
            {nothingFound && (
              <section className="flex flex-col gap-1">
                <h2 className="text-body font-semibold">
                  Nothing useful was found about {found.company}
                </h2>
                <p className="text-small text-secondary">
                  Your plan still works without company facts. Try the company's
                  main site, or add what you know below.
                </p>
              </section>
            )}
          </>
        )}
        <div className="flex max-w-148 flex-col gap-8">
          <AddNote id={id} />
          {(found.status === "found" ||
            (found.status === "failed" && facts.length > 0)) && (
            <section
              aria-labelledby="look-again-title"
              className="flex flex-col gap-4"
            >
              <h2 id="look-again-title" className="text-h3">
                Look it up again
              </h2>
              <p className="text-small text-secondary">
                Facts you ticked and your notes stay. The rest are replaced.
              </p>
              <LookUpForm
                id={id}
                website={found.website}
                label="Look it up again"
              />
            </section>
          )}
          <div className="flex flex-col">
            {facts.some((fact) => fact.kept) && (
              <Link
                href={`${path}/cards`}
                className={`${linkClass} flex min-h-control items-center self-start`}
              >
                Make recall cards
              </Link>
            )}
            <Link
              href={`${jobPath}/plan`}
              className={`${linkClass} flex min-h-control items-center self-start`}
            >
              Back to your plan
            </Link>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
