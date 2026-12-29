import { SETTINGS_DESCRIPTION } from "@meritory/recall-client";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { linkClass } from "@/components/button";
import { allChapters } from "@/lib/content";
import { passwordlessWay } from "@/lib/passwordless-way";
import {
  getContent,
  getResetCounts,
  getSettings,
  requireMe,
} from "@/lib/server-api";
import { readTheme, THEME_COOKIE } from "@/lib/theme";
import { SettingsCards } from "./settings-cards";

export const metadata: Metadata = { title: "Settings · Meritory" };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [me, settings, content, counts, jar, { confirmed }] = await Promise.all(
    [
      requireMe("/settings"),
      getSettings("/settings"),
      getContent("/settings"),
      // Only the reset needs them, so its card says when they didn't load
      getResetCounts("/settings").catch((error: unknown) => {
        unstable_rethrow(error);
        return null;
      }),
      cookies(),
      searchParams,
    ],
  );
  const tracks = [
    ...new Map(
      allChapters(content).map(({ track }) => [
        track.id,
        { id: track.id, name: track.title },
      ]),
    ).values(),
  ];
  return (
    <AppShell page="settings" user={me}>
      <div className="mx-auto flex w-full max-w-180 flex-col gap-6 md:mx-0">
        <header className="flex flex-col gap-1">
          <h1 className="text-display">Settings</h1>
          <p className="text-small text-secondary">{SETTINGS_DESCRIPTION}</p>
        </header>
        <SettingsCards
          initial={settings}
          tracks={tracks}
          theme={readTheme(jar.get(THEME_COOKIE)?.value)}
          account={{
            id: me.id,
            owner: me.owner === true,
            signInWith: passwordlessWay(me.signInMethods),
          }}
          counts={counts}
          // Another account may have come back, and the waiting reset isn't for it
          confirmed={confirmed === me.id}
        />
        {me.owner && (
          <Link
            href="/settings/approved"
            className={`${linkClass} flex min-h-control items-center self-start`}
          >
            Approved accounts
          </Link>
        )}
      </div>
    </AppShell>
  );
}
