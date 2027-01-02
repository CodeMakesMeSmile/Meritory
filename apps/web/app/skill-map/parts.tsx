import type { SkillLevel } from "@meritory/contracts";
import Link from "next/link";
import { CountSquares } from "@/components/count-squares";
import { type Track, trackLabel } from "@/lib/content";
import { LEVEL_MAX, LEVEL_PLACES } from "@/lib/skill-map";

/** Where each track's map lives, with the first track at the bare address */
export function skillMapPath(track: Track, first: Track | undefined) {
  return track === first
    ? "/skill-map"
    : `/skill-map?track=${encodeURIComponent(track.id)}`;
}

/** A skill's level as three squares, which screen readers hear in words */
export function LevelMeter({
  level,
  words,
}: {
  level: SkillLevel;
  words: string;
}) {
  // A native meter is better supported than the role, so the squares are drawn beside it
  return (
    <span>
      <meter
        className="sr-only"
        aria-label="Level"
        min={0}
        max={LEVEL_MAX}
        value={LEVEL_PLACES[level]}
        aria-valuetext={words}
      >
        {words}
      </meter>
      <CountSquares filled={LEVEL_PLACES[level]} total={LEVEL_MAX} />
    </span>
  );
}

/** The tracks as links, since each one has its own address */
export function TrackLinks({
  tracks,
  current,
}: {
  tracks: Track[];
  current: Track;
}) {
  return (
    <nav aria-label="Tracks" className="border-b border-border">
      <ul className="-mb-px flex flex-wrap gap-x-6">
        {tracks.map((track) => {
          const here = track === current;
          return (
            <li key={track.id}>
              <Link
                href={skillMapPath(track, tracks[0])}
                aria-current={here ? "page" : undefined}
                className={`focus-ring touch-area flex h-control items-center border-b-2 text-body ${
                  here
                    ? "border-gold font-semibold text-gold"
                    : "border-transparent text-secondary hover:text-primary forced-colors:border-b-0 forced-colors:pb-0.5"
                }`}
              >
                {trackLabel(track)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const LEVELS: { level: SkillLevel; name: string; meaning: string }[] = [
  { level: "unseen", name: "Unseen", meaning: "Nothing answered yet." },
  {
    level: "learning",
    name: "Learning",
    meaning: "You've answered a card or finished an exercise.",
  },
  {
    level: "independent",
    name: "Independent",
    meaning:
      "Every card recalled on 3 different days, and an exercise passed without looking anything up.",
  },
  {
    level: "retained",
    name: "Retained",
    meaning:
      "Every card recalled again 30 days or more after you first saw it.",
  },
];

/** What each level means, in the card beside the map or opened on a phone */
export function LevelKeyBody() {
  return (
    <div className="flex flex-col gap-4 text-small">
      <ul className="flex flex-col gap-4">
        {LEVELS.map(({ level, name, meaning }) => (
          <li key={level} className="flex flex-col gap-1">
            <span className="flex items-center gap-2 font-semibold">
              <CountSquares filled={LEVEL_PLACES[level]} total={LEVEL_MAX} />
              {name}
            </span>
            <span className="text-secondary">{meaning}</span>
          </li>
        ))}
      </ul>
      <p className="text-secondary">
        A missed card lowers a skill by one level until you get that card right
        on a later day.
      </p>
      <p className="text-secondary">
        A chapter's squares fill as its skills reach Independent.
      </p>
    </div>
  );
}

export function LevelKey() {
  return (
    <section
      aria-labelledby="levels-heading"
      className="flex flex-col gap-4 border border-border bg-card p-5"
    >
      <h2 id="levels-heading" className="text-h3">
        What the levels mean
      </h2>
      <LevelKeyBody />
    </section>
  );
}
