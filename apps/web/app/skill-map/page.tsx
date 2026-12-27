import { todayUtc } from "@meritory/content";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { Suspense, use } from "react";
import { AppShell } from "@/components/app-shell";
import { buttonClass } from "@/components/button";
import { StepsLoader } from "@/components/steps-loader";
import { certificationViews } from "@/lib/certifications";
import type { Track } from "@/lib/content";
import { yearIn } from "@/lib/days";
import { getContent, getSkills, requireMe } from "@/lib/server-api";
import {
  type ChapterView,
  chapterViews,
  mapLine,
  waitingLine,
} from "@/lib/skill-map";
import { LevelKey, LevelKeyBody, skillMapPath, TrackLinks } from "./parts";
import { KeyDisclosure, SkillList } from "./skill-list";
import { TakeItFurther } from "./take-it-further";

export const metadata: Metadata = { title: "Skill map · Meritory" };

type MapLoad = Promise<ChapterView[] | null>;

function MapLine({ load, track }: { load: MapLoad; track: Track }) {
  const chapters = use(load);
  return (
    <p className="text-small text-secondary">
      {chapters ? mapLine(track, chapters) : waitingLine(track)}
    </p>
  );
}

function Chapters({
  load,
  path,
  track,
}: {
  load: MapLoad;
  path: string;
  track: Track;
}) {
  const chapters = use(load);
  if (!chapters) {
    return (
      <div role="alert" className="flex flex-col gap-3 pt-3">
        <h2 className="text-body font-semibold">
          Your skill levels didn't load
        </h2>
        <p className="text-small text-secondary">
          Check your connection, then try again. Nothing you've done is lost.
        </p>
        <Link href={path} className={`${buttonClass("secondary")} self-start`}>
          Try again
        </Link>
      </div>
    );
  }
  return (
    <>
      <SkillList chapters={chapters} />
      <TakeItFurther
        entries={certificationViews(track, chapters, todayUtc())}
        listed={track.certifications?.length ?? 0}
      />
    </>
  );
}

export default async function SkillMapPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const asked = typeof query.track === "string" ? query.track : null;
  const here = asked
    ? `/skill-map?track=${encodeURIComponent(asked)}`
    : "/skill-map";
  const [me, content] = await Promise.all([requireMe(here), getContent(here)]);
  const tracks = content.tracks;
  const track = tracks.find((t) => t.id === asked) ?? tracks[0];
  if (!track) notFound();
  const path = skillMapPath(track, tracks[0]);
  const thisYear = yearIn(me.timeZone);
  // Not awaited, so the tracks and the key show while the levels load
  const load: MapLoad = getSkills(track.id, path).then(
    (skills) => chapterViews(track, skills, thisYear),
    (error: unknown) => {
      unstable_rethrow(error);
      return null;
    },
  );

  return (
    <AppShell page="skill-map" user={me}>
      <div className="mx-auto flex max-w-281 flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-display">Skill map</h1>
          <Suspense
            fallback={
              <p className="text-small text-secondary">{waitingLine(track)}</p>
            }
          >
            <MapLine load={load} track={track} />
          </Suspense>
        </header>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <TrackLinks tracks={tracks} current={track} />
            <div className="lg:hidden">
              <KeyDisclosure>
                <LevelKeyBody />
              </KeyDisclosure>
            </div>
            <Suspense
              fallback={<StepsLoader label="Loading your skill levels" />}
            >
              <Chapters load={load} path={path} track={track} />
            </Suspense>
          </div>
          <aside className="hidden lg:block">
            <LevelKey />
          </aside>
        </div>
      </div>
    </AppShell>
  );
}
