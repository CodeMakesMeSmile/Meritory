import type { MistakesResponse } from "@meritory/contracts";
import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/button";
import { SittingMessage, SittingShell } from "@/components/sitting-shell";
import { yearIn } from "@/lib/days";
import { recallItems } from "@/lib/mistakes";
import { getContent, getMistakes, requireMe } from "@/lib/server-api";
import { MistakeSitting } from "./sitting";

export const metadata: Metadata = { title: "Recall mistakes · Meritory" };

const PATH = "/mistakes/recall";

export default async function MistakeRecallPage() {
  const [me, content, loaded] = await Promise.all([
    requireMe(PATH),
    getContent(PATH),
    getMistakes(PATH).catch((error: unknown): MistakesResponse | null => {
      unstable_rethrow(error);
      return null;
    }),
  ]);
  const items = loaded
    ? recallItems(content, loaded.mistakes, yearIn(me.timeZone))
    : [];

  let body: ReactNode;
  if (!loaded) {
    body = (
      <SittingMessage
        title="Your mistakes didn't load"
        text="Check your connection, then try again. Nothing you've done is lost."
        action={
          <Link href={PATH} className={`${buttonClass()} w-full sm:w-50`}>
            Try again
          </Link>
        }
      />
    );
  } else if (items.length === 0) {
    body = (
      <SittingMessage
        title="Nothing to recall right now"
        text="Mistakes shows the day each recall is due."
        action={
          <Link href="/mistakes" className={`${buttonClass()} w-full sm:w-50`}>
            Back to Mistakes
          </Link>
        }
      />
    );
  } else {
    body = <MistakeSitting items={items} />;
  }

  return <SittingShell timeZone={me.timeZone}>{body}</SittingShell>;
}
