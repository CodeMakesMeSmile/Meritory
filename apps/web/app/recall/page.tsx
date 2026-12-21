import { sittingCards } from "@meritory/recall-client";
import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/button";
import { SittingMessage, SittingShell } from "@/components/sitting-shell";
import { getContent, getDue, getSession, requireMe } from "@/lib/server-api";
import { Sitting } from "./sitting";

export const metadata: Metadata = { title: "Recall · Meritory" };

const PATH = "/recall";

export default async function RecallPage() {
  const [me, content, session] = await Promise.all([
    requireMe(PATH),
    getContent(PATH),
    getSession(PATH).catch((error: unknown) => {
      unstable_rethrow(error);
      return null;
    }),
  ]);
  const items = session ? sittingCards(content, session) : [];
  const home = (
    <Link href="/" className={`${buttonClass()} w-full sm:w-50`}>
      Back to Home
    </Link>
  );

  let body: ReactNode;
  if (!session) {
    body = (
      <SittingMessage
        title="Your cards didn't load"
        text="Check your connection, then try again. Nothing you've done is lost."
        action={
          <Link href={PATH} className={`${buttonClass()} w-full sm:w-50`}>
            Try again
          </Link>
        }
      />
    );
  } else if (items.length === 0) {
    // Only asked when nothing is due, to tell a finished day from one not started
    const due = await getDue(PATH).catch((error: unknown) => {
      unstable_rethrow(error);
      return null;
    });
    body =
      due && due.chapters.length === 0 ? (
        <SittingMessage
          title="Nothing to recall yet"
          text={
            due.newCardsPerDay > 0
              ? `Start a chapter and its cards join recall, up to ${due.newCardsPerDay} new a day.`
              : "Start a chapter and its cards join recall once new cards are back on in Settings."
          }
          action={home}
        />
      ) : (
        <SittingMessage
          title="Nothing due right now"
          text="You've done today's cards. Your next ones show up on Home."
          action={home}
        />
      );
  } else {
    body = <Sitting items={items} now={new Date().toISOString()} />;
  }

  return <SittingShell timeZone={me.timeZone}>{body}</SittingShell>;
}
