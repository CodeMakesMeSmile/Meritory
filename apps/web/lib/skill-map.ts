import type {
  SkillLevel,
  SkillProgress,
  SkillsResponse,
} from "@meritory/contracts";
import { plural } from "@meritory/recall-client";
import { type Chapter, chapterPath, type Track, trackLabel } from "./content";
import { exercisePath } from "./practice";

/** Days a card must be recalled on, the same rule the API uses */
const RECALL_DAYS = 3;

const LEVEL_NAMES: Record<SkillLevel, string> = {
  unseen: "Unseen",
  learning: "Learning",
  independent: "Independent",
  retained: "Retained",
};

/** How many of a level's three squares are filled */
export const LEVEL_PLACES: Record<SkillLevel, number> = {
  unseen: 0,
  learning: 1,
  independent: 2,
  retained: 3,
};

export const LEVEL_MAX = 3;

/** The level in words, as screen readers hear the squares */
export function levelWords(
  level: SkillLevel,
  downFrom: SkillLevel | null,
): string {
  const name = LEVEL_NAMES[level];
  return downFrom ? `${name}, down from ${LEVEL_NAMES[downFrom]}` : name;
}

const solid = (level: SkillLevel) =>
  level === "independent" || level === "retained";

export interface DetailRow {
  label: string;
  lines: string[];
}

export interface SkillView {
  id: string;
  name: string;
  level: SkillLevel;
  words: string;
  rows: DetailRow[];
  link: { text: string; href: string } | null;
}

export interface ChapterView {
  id: string;
  title: string;
  solid: number;
  total: number;
  skills: SkillView[];
}

/** A day in words, with the year only when it isn't this one */
export function dayText(day: string, thisYear: string): string {
  const [year = "", month = "1", date = "1"] = day.split("-");
  const time = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(date)),
  );
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    ...(year === thisYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(time);
}

/** Every card of a skill, worded for how many there are */
function everyCard(count: number): string {
  if (count === 1) return "Its card";
  if (count === 2) return "Both cards";
  return `All ${count} cards`;
}

/** No card of a skill, worded for how many there are */
function noCard(count: number): string {
  if (count === 1) return "Its card not";
  if (count === 2) return "Neither card";
  return `None of the ${count} cards`;
}

const daysText = (days: number) =>
  days === 1 ? "1 day" : `${days} different days`;

function recallLine(
  { level, recall }: SkillProgress,
  thisYear: string,
): string | null {
  const { cards, unanswered, steady, days, missed, missedOn } = recall;
  if (cards === 0) return null;
  if (level === "retained") {
    return `${everyCard(cards)} recalled 30 days or more after you first saw ${cards === 1 ? "it" : "them"}`;
  }
  if (missed > 0 && missedOn) {
    const on = dayText(missedOn, thisYear);
    if (missed === 1) {
      return cards === 1
        ? `Its card missed on ${on}`
        : `1 of ${cards} cards missed on ${on}`;
    }
    const who =
      missed === cards ? everyCard(cards) : `${missed} of ${cards} cards`;
    return `${who} missed, the latest on ${on}`;
  }
  if (steady === cards)
    return `${everyCard(cards)} recalled on ${daysText(days)}`;
  if (unanswered === cards) return `${noCard(cards)} recalled yet`;
  if (cards === 1) return `Its card recalled on ${daysText(days)} so far`;
  const base =
    steady === 0
      ? `${noCard(cards)} recalled on ${RECALL_DAYS} different days yet`
      : `${steady} of ${cards} cards recalled on ${RECALL_DAYS} different days`;
  if (unanswered === 0) return base;
  return `${base}, and ${plural(unanswered, "new card")} not recalled yet`;
}

/** What recall still needs before the skill can be Independent */
function cardsToGo({ recall }: SkillProgress): string | null {
  const { cards, steady, unanswered } = recall;
  const short = cards - steady;
  if (short === 0) return null;
  const when = `on ${RECALL_DAYS} different days`;
  if (steady === 0) {
    if (cards === 1) return `Recall it ${when}`;
    return `Recall ${cards === 2 ? "both cards" : `all ${cards} cards`} ${when}`;
  }
  if (short === unanswered) {
    return short === 1
      ? `Recall the new card ${when}`
      : `Recall the ${short} new cards ${when}`;
  }
  return short === 1
    ? `Recall the other card ${when}`
    : `Recall the other ${short} cards ${when}`;
}

const sentence = (text: string) =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

/** The rows a skill shows when it's opened, and where to go next */
export function skillDetails(
  progress: SkillProgress,
  {
    track,
    chapter,
    thisYear,
  }: { track: Track; chapter: Chapter; thisYear: string },
): Pick<SkillView, "rows" | "link"> {
  const { level, downFrom, recallOnly, passes, recall } = progress;
  const rows: DetailRow[] = [
    { label: "Level", lines: [levelWords(level, downFrom)] },
  ];
  if (level === "unseen") {
    rows.push({
      label: "To reach Learning",
      lines: ["Answer a card or finish an exercise."],
    });
    return {
      rows,
      link: {
        text: `Read ${chapter.title}`,
        href: chapterPath(track.id, chapter.id),
      },
    };
  }

  const titleOf = (id: string) =>
    chapter.exercises.find((exercise) => exercise.id === id)?.title ?? id;
  const recalled = recallLine(progress, thisYear);
  if (recalled) rows.push({ label: "Recall", lines: [recalled] });

  const practised = passes.filter((pass) => pass.as === "practice");
  const checks = passes.filter((pass) => pass.as === "transfer-check");
  const rehearsals = passes.filter((pass) => pass.as === "rehearsal");
  if (recallOnly) {
    rows.push({
      label: "Exercises",
      lines: ["None written yet, so this level uses recall only"],
    });
  } else if (practised.length > 0) {
    rows.push({
      label: "Exercises",
      lines: practised.map(
        (pass) =>
          `${titleOf(pass.exerciseId)}: ${pass.scoredBy === "tests" ? "all tests passed" : "passed, self-scored"}`,
      ),
    });
  } else if (checks.length === 0) {
    // A passed transfer check is the skill's exercise, so its own row says so
    rows.push({ label: "Exercises", lines: ["None passed yet"] });
  }
  if (checks.length > 0) {
    rows.push({
      label: "Transfer check",
      lines: checks.map(
        (pass) =>
          `${titleOf(pass.exerciseId)} passed on ${dayText(pass.passedOn, thisYear)}`,
      ),
    });
  }
  if (rehearsals.length === 1 && rehearsals[0]) {
    rows.push({
      label: "Rehearsal",
      lines: [
        `Passed on ${dayText(rehearsals[0].passedOn, thisYear)}. Rehearsals never change a level.`,
      ],
    });
  } else if (rehearsals.length > 1) {
    rows.push({
      label: "Rehearsal",
      lines: [
        ...rehearsals.map(
          (pass) =>
            `${titleOf(pass.exerciseId)} passed on ${dayText(pass.passedOn, thisYear)}`,
        ),
        "Rehearsals never change a level.",
      ],
    });
  }

  if (downFrom) {
    rows.push({
      label: "To go back up",
      lines: [
        recall.missed > 1
          ? "Get those cards right on a later day."
          : "Get that card right on a later day.",
      ],
    });
    return { rows, link: null };
  }
  if (level === "independent") {
    const them = recall.cards === 1 ? "it" : "them";
    const who =
      recall.cards === 1
        ? "it"
        : recall.cards === 2
          ? "both cards"
          : `all ${recall.cards} cards`;
    const earliest = recall.retainedFrom
      ? ` The earliest that can happen is ${dayText(recall.retainedFrom, thisYear)}.`
      : "";
    rows.push({
      label: "To reach Retained",
      lines: [
        `Recall ${who} 30 days or more after you first saw ${them}.${earliest}`,
      ],
    });
    return { rows, link: null };
  }
  if (level !== "learning") return { rows, link: null };

  const passed = new Set(
    passes
      .filter((pass) => pass.as !== "rehearsal")
      .map((pass) => pass.exerciseId),
  );
  const needsExercise = !recallOnly && passed.size === 0;
  const cards = cardsToGo(progress);
  const exercise = "pass an exercise without looking anything up";
  const steps = [cards, needsExercise ? exercise : null].filter(
    (step) => step !== null,
  );
  if (steps.length > 0) {
    rows.push({
      label: "To reach Independent",
      lines: [sentence(steps.join(", and "))],
    });
  }
  const next = needsExercise
    ? chapter.exercises.find(
        (item) =>
          item.skills.includes(progress.skillId) && !passed.has(item.id),
      )
    : undefined;
  return {
    rows,
    link: next
      ? {
          text: `Open ${next.title}`,
          href: exercisePath(track.id, chapter.id, next.id),
        }
      : null,
  };
}

/** A skill nothing has been saved for yet */
function unseen(chapterId: string, skillId: string): SkillProgress {
  return {
    chapterId,
    skillId,
    level: "unseen",
    downFrom: null,
    recallOnly: false,
    recall: {
      cards: 0,
      unanswered: 0,
      steady: 0,
      days: 0,
      missed: 0,
      missedOn: null,
      retainedFrom: null,
    },
    passes: [],
  };
}

/** Every chapter of a track with its skills, in the track's own order */
export function chapterViews(
  track: Track,
  { skills }: SkillsResponse,
  thisYear: string,
): ChapterView[] {
  const byKey = new Map(
    skills.map((skill) => [`${skill.chapterId}/${skill.skillId}`, skill]),
  );
  return [...track.chapters]
    .sort((a, b) => a.order - b.order)
    .map((chapter) => {
      const views = chapter.skills.map(({ id, name }) => {
        const progress =
          byKey.get(`${chapter.id}/${id}`) ?? unseen(chapter.id, id);
        return {
          id,
          name,
          level: progress.level,
          words: levelWords(progress.level, progress.downFrom),
          ...skillDetails(progress, { track, chapter, thisYear }),
        };
      });
      return {
        id: chapter.id,
        title: chapter.title,
        solid: views.filter((view) => solid(view.level)).length,
        total: views.length,
        skills: views,
      };
    });
}

/** What screen readers hear for a chapter's squares */
export function chapterCountWords({ solid, total }: ChapterView): string {
  return `${solid} of ${plural(total, "skill")} Independent or Retained`;
}

const skillCount = (track: Track) =>
  track.chapters.reduce((sum, chapter) => sum + chapter.skills.length, 0);

/** The line under the heading while levels load, or when they don't */
export function waitingLine(track: Track): string {
  return `${plural(skillCount(track), "skill")} in ${trackLabel(track)}`;
}

/** The line under the heading once levels are in */
export function mapLine(track: Track, chapters: ChapterView[]): string {
  const skills = chapters.flatMap((chapter) => chapter.skills);
  if (skills.every((skill) => skill.level === "unseen")) {
    return "Nothing answered yet. Squares fill as you recall cards and pass exercises.";
  }
  const count = skills.filter((skill) => solid(skill.level)).length;
  return `${count} of ${skills.length} ${trackLabel(track)} skills are Independent or Retained`;
}
