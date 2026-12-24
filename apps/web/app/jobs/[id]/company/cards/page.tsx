import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { linkClass } from "@/components/button";
import { getCompanyCards, requireMe } from "@/lib/server-api";
import { NotOpen } from "../../../parts";
import { CardList } from "./card-list";

export const metadata: Metadata = { title: "Recall cards · Meritory" };

export default async function CompanyCardsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const companyPath = `/jobs/${encodeURIComponent(id)}/company`;
  const path = `${companyPath}/cards`;
  const me = await requireMe(path);
  if (!me.owner) {
    return (
      <AppShell page="jobs" user={me}>
        <h1 className="text-display">Recall cards</h1>
        <NotOpen />
      </AppShell>
    );
  }
  const found = await getCompanyCards(id, path);
  if (found === null) notFound();
  const back = (
    <Link
      href={companyPath}
      className={`${linkClass} flex min-h-control items-center self-start`}
    >
      Back to company facts
    </Link>
  );
  return (
    <AppShell page="jobs" user={me}>
      <div className="@container mx-auto flex max-w-281 flex-col gap-8">
        {found.cards.length > 0 ? (
          <CardList
            // A new kept fact starts over from what's stored, and Saved stays after a save
            key={found.cards.map((card) => card.id).join("|")}
            id={id}
            company={found.company}
            interviewOn={found.interviewOn}
            cards={found.cards}
          />
        ) : (
          <section className="flex max-w-148 flex-col gap-2">
            <h1 className="text-display">Recall cards</h1>
            <p className="text-small text-secondary">{found.company}</p>
            <h2 className="mt-4 text-body font-semibold">No kept facts yet</h2>
            <p className="text-small text-secondary">
              Tick the facts you've checked on Company facts, or add a note of
              your own. Each one can then become a card.
            </p>
          </section>
        )}
        {back}
      </div>
    </AppShell>
  );
}
