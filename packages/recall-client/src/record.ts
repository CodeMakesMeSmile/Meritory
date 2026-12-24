import type {
  MarksResponse,
  Rank,
  RecordResponse,
  Stamp,
  TrackRank,
} from "@meritory/contracts";
import { type Track, trackLabel } from "./content.ts";
import { listed } from "./mistakes.ts";

/** Just what naming a stamp needs from the content */
export interface NamedTrack {
  id: string;
  title: string;
  chapters: readonly { skills: readonly { id: string; name: string }[] }[];
}

/** The names stamps need, small enough to send to the browser */
export function namedTracks(tracks: Track[]): NamedTrack[] {
  return tracks.map(({ id, title, chapters }) => ({
    id,
    title,
    chapters: chapters.map(({ skills }) => ({
      skills: skills.map((skill) => ({ id: skill.id, name: skill.name })),
    })),
  }));
}

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

/** "23 days on record" */
export function daysOnRecordText(count: number): string {
  return `${days(count)} on record`;
}

/** "Goal: 3 days a week" */
export function goalText(goal: number): string {
  return `Goal: ${days(goal)} a week`;
}

/** The line under the count, which never mentions a run that ended */
export function recordLine(record: RecordResponse): string {
  const best = record.bestRun > 0 ? `Best run: ${days(record.bestRun)}. ` : "";
  if (record.thisWeek.away) {
    return `${best}This week is Away, so it counts neither way.`;
  }
  if (record.bestRun === 0) {
    return "Your record starts with your first checked work.";
  }
  if (record.daysOnRecord === 0) {
    return `${best}A new run starts with your next practice day.`;
  }
  return `${best}Rest days inside your goal never end a run.`;
}

/** The squares for this week, or none in an Away week */
export function weekSquares(
  week: RecordResponse["thisWeek"],
): { filled: number; total: number } | null {
  if (week.away) return null;
  return {
    filled: week.practiceDays,
    total: Math.max(week.goal, week.practiceDays),
  };
}

/** "2 of 3 days", or just the days once the goal is passed */
export function thisWeekText(week: RecordResponse["thisWeek"]): string {
  if (week.away) return "Away";
  if (week.practiceDays > week.goal) return days(week.practiceDays);
  return `${week.practiceDays} of ${days(week.goal)}`;
}

/** This week's marks against the person's own average, which fills the scale */
export function marksPercent({ thisWeek, average }: MarksResponse): number {
  if (average === 0) return 0;
  return Math.min(100, Math.round((thisWeek * 100) / average));
}

export function marksNote({ average }: MarksResponse): string {
  if (average === 0) {
    return "Once you have a few weeks, the scale compares each week with your own average.";
  }
  const amount = average === 1 ? "1 mark" : `${average} marks`;
  return `The scale compares this week with your 8-week average of ${amount}.`;
}

/** "+5 marks" */
export function marksEarnedText(count: number): string {
  return `+${count} ${count === 1 ? "mark" : "marks"}`;
}

export const RANK_NAMES: Record<Rank, string> = {
  draft: "Draft",
  checked: "Checked",
  approved: "Approved",
  "signed-off": "Signed off",
};

/** How many of the four step squares a rank fills */
export function rankSteps(rank: Rank): number {
  return Object.keys(RANK_NAMES).indexOf(rank) + 1;
}

export interface RankRow extends TrackRank {
  name: string;
}

/** A row for each rank whose track is still in the content, in its order */
export function rankRows(tracks: Track[], ranks: TrackRank[]): RankRow[] {
  return ranks.flatMap((rank) => {
    const track = tracks.find(({ id }) => id === rank.trackId);
    return track ? [{ ...rank, name: trackLabel(track) }] : [];
  });
}

/** What the ranks mean, naming the tracks that need a recheck */
export function ranksNote(rows: RankRow[]): string {
  const due = rows.filter((row) => row.recheckDue);
  if (due.length === 0) {
    return "Ranks come from skill levels. A rank never drops.";
  }
  const fell = listed(
    due.map((row) => `${row.name} skills fell below ${RANK_NAMES[row.rank]}`),
  );
  const rechecks = due.length === 1 ? "the recheck" : "the rechecks";
  return `Some ${fell}. Review them to clear ${rechecks}. The rank never drops.`;
}

function skillName(tracks: NamedTrack[], trackId?: string, skillId?: string) {
  const track = tracks.find(({ id }) => id === trackId);
  for (const chapter of track?.chapters ?? []) {
    const skill = chapter.skills.find(({ id }) => id === skillId);
    if (skill) return skill.name;
  }
  return null;
}

function trackName(tracks: NamedTrack[], trackId?: string) {
  const track = tracks.find(({ id }) => id === trackId);
  // Stamps add "track" themselves, so a title that ends with it doesn't say it twice
  return track ? trackLabel(track).replace(/ track$/i, "") : null;
}

const WEEK_WORDS: Record<number, string> = {
  12: "twelve weeks",
  52: "fifty-two weeks",
};

/** The stamp's name, with the skill or track it was earned on */
export function stampName(stamp: Stamp, tracks: NamedTrack[]): string {
  switch (stamp.kind) {
    case "first-entry":
      return "First entry";
    case "first-mock-loop":
      return "First mock loop";
    case "retained":
      return `${skillName(tracks, stamp.trackId, stamp.skillId) ?? "A skill"} retained`;
    case "rank": {
      const track = trackName(tracks, stamp.trackId) ?? "A";
      const rank = RANK_NAMES[stamp.rank ?? "checked"].toLowerCase();
      return `${track} track ${rank}`;
    }
    case "on-record":
      return `On record for ${stamp.weeks ?? 12} weeks`;
    case "back-on-record":
      return "Back on record";
  }
}

/** The words around the seal's rings, top then bottom */
export function stampRings(
  stamp: Stamp,
  tracks: NamedTrack[],
): { top: string; bottom: string } {
  switch (stamp.kind) {
    case "first-entry":
      return { top: "First entry", bottom: "Meritory" };
    case "first-mock-loop":
      return { top: "First mock loop", bottom: "Meritory" };
    case "retained":
      return {
        top: "Retained at day 30",
        bottom: skillName(tracks, stamp.trackId, stamp.skillId) ?? "Meritory",
      };
    case "rank":
      return {
        top: RANK_NAMES[stamp.rank ?? "checked"],
        bottom: `${trackName(tracks, stamp.trackId) ?? "Meritory"} track`,
      };
    case "on-record":
      return {
        top: "On record",
        bottom: WEEK_WORDS[stamp.weeks ?? 12] ?? `${stamp.weeks} weeks`,
      };
    case "back-on-record":
      return { top: "Back on record", bottom: "Meritory" };
  }
}

/** Why the stamp was earned, for the dialog that opens when it is */
export function stampReason(
  stamp: Stamp,
  tracks: NamedTrack[],
  date: string,
): string {
  switch (stamp.kind) {
    case "first-entry":
      return `For your first piece of checked work, on ${date}.`;
    case "first-mock-loop":
      return `For your first mock loop signed off, on ${date}.`;
    case "retained": {
      const skill = skillName(tracks, stamp.trackId, stamp.skillId);
      return `For recalling ${skill ?? "a skill"} 30 days on, on ${date}.`;
    }
    case "rank": {
      const rank = RANK_NAMES[stamp.rank ?? "checked"];
      const track = trackName(tracks, stamp.trackId) ?? "a";
      return `For reaching ${rank} on the ${track} track, on ${date}.`;
    }
    case "on-record":
      return `For ${stamp.weeks ?? 12} weeks on record, on ${date}.`;
    case "back-on-record":
      return `For your first kept week after time away, on ${date}.`;
  }
}

/** "3 Nov 2026" in the learner's own time zone */
export function stampDate(earnedAt: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(new Date(earnedAt));
}

/** One string per stamp, so two reads can tell which stamps are new */
export function stampKey(stamp: Stamp): string {
  return [
    stamp.kind,
    stamp.trackId ?? "",
    stamp.skillId ?? "",
    stamp.rank ?? "",
    stamp.weeks ?? "",
  ].join("/");
}

/** The stamps in after that weren't in before */
export function newStamps(before: Stamp[], after: Stamp[]): Stamp[] {
  const had = new Set(before.map(stampKey));
  return after.filter((stamp) => !had.has(stampKey(stamp)));
}

/** What the Away weeks row says about this quarter */
export function awayLine(record: RecordResponse): string {
  const left =
    record.awayWeeksLeft === 0
      ? "None left this quarter."
      : `${record.awayWeeksLeft} left this quarter.`;
  if (record.thisWeek.away) {
    return `This week is Away. ${left}`;
  }
  return `${left} An Away week never ends a run.`;
}
