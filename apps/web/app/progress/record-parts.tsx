import type { MarksResponse, RecordResponse, Stamp } from "@meritory/contracts";
import {
  daysOnRecordText,
  goalText,
  marksNote,
  marksPercent,
  RANK_NAMES,
  type RankRow,
  rankSteps,
  ranksNote,
  recordLine,
  stampDate,
  stampKey,
  stampName,
  stampRings,
  type Track,
  thisWeekText,
  weekSquares,
} from "@meritory/recall-client";
import type { ReactNode } from "react";
import { CountSquares } from "@/components/count-squares";
import { DueTag } from "@/components/due-tag";
import { Scale } from "@/components/scale";
import { StampSeal } from "@/components/stamp-seal";

/** Seals pressed on the card, newest first, with every stamp listed below them */
export const SEALS_SHOWN = 6;

const RANK_STEPS = 4;

function Card({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  /** Mono text on the heading's right */
  aside: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 border border-border bg-card p-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id={id} className="text-h3">
          {title}
        </h2>
        <span className="font-mono text-small text-secondary">{aside}</span>
      </div>
      {children}
    </section>
  );
}

function Missing({ text }: { text: string }) {
  return <p className="text-small text-secondary">{text}</p>;
}

/** Days on record, this week's squares, and marks against the person's own average */
export function RecordCard({
  record,
  marks,
}: {
  record: RecordResponse | null;
  marks: MarksResponse | null;
}) {
  if (!record) {
    return (
      <Card id="record-heading" title="Record" aside="">
        <Missing text="Your record didn't load. Reload to try again." />
      </Card>
    );
  }
  const squares = weekSquares(record.thisWeek);
  return (
    <Card id="record-heading" title="Record" aside={goalText(record.goal)}>
      <p className="text-h2">{daysOnRecordText(record.daysOnRecord)}</p>
      <p className="text-small text-secondary">{recordLine(record)}</p>
      <div className="flex flex-col gap-3 text-small">
        <p className="flex justify-between gap-2">
          <span>This week</span>
          <span className="font-mono text-secondary">
            {thisWeekText(record.thisWeek)}
          </span>
        </p>
        {squares && (
          <CountSquares filled={squares.filled} total={squares.total} />
        )}
      </div>
      {marks ? (
        <>
          <p className="flex justify-between gap-2 text-small">
            <span>Marks this week</span>
            <span className="font-mono text-secondary">{marks.thisWeek}</span>
          </p>
          <Scale percent={marksPercent(marks)} />
          <p className="text-small text-secondary">{marksNote(marks)}</p>
        </>
      ) : (
        <Missing text="Your marks didn't load. Reload to try again." />
      )}
    </Card>
  );
}

/** Each track's rank as four steps, with the due tag when skills fell below it */
export function RanksCard({ rows }: { rows: RankRow[] }) {
  return (
    <Card id="ranks-heading" title="Ranks" aside="By track">
      <ul className="flex flex-col gap-3 text-small">
        {rows.map((row) => (
          <li key={row.trackId} className="flex flex-col gap-2">
            <p className="flex justify-between gap-2">
              <span className="text-gold">{row.name}</span>
              <span className="font-mono text-secondary">
                {RANK_NAMES[row.rank]}
              </span>
            </p>
            <div className="flex items-center gap-3">
              <CountSquares filled={rankSteps(row.rank)} total={RANK_STEPS} />
              {row.recheckDue && <DueTag label="Recheck due" />}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-small text-secondary">{ranksNote(rows)}</p>
    </Card>
  );
}

/** Earned stamps pressed onto the card, and each one's name and date as text */
export function StampsCard({
  stamps,
  tracks,
  timeZone,
}: {
  stamps: Stamp[] | null;
  tracks: Track[];
  timeZone: string;
}) {
  if (!stamps) {
    return (
      <Card id="stamps-heading" title="Stamps" aside="">
        <Missing text="Your stamps didn't load. Reload to try again." />
      </Card>
    );
  }
  if (stamps.length === 0) {
    return (
      <Card id="stamps-heading" title="Stamps" aside="None yet">
        <p className="text-small text-secondary">
          Stamps appear here with their date when you reach a milestone.
        </p>
      </Card>
    );
  }
  const dated = stamps.map((stamp) => ({
    stamp,
    key: stampKey(stamp),
    name: stampName(stamp, tracks),
    date: stampDate(stamp.earnedAt, timeZone),
  }));
  return (
    <Card id="stamps-heading" title="Stamps" aside={`${stamps.length} earned`}>
      <div className="grid max-w-128 grid-cols-2 justify-items-center gap-y-2 sm:grid-cols-3">
        {dated.slice(0, SEALS_SHOWN).map(({ stamp, key, date }, index) => (
          // Every other seal sits a little lower, so the field reads as pressed by hand
          <div key={key} className={index % 2 === 1 ? "pt-4" : ""}>
            <StampSeal
              stamp={stamp}
              rings={stampRings(stamp, tracks)}
              date={date}
              size={136}
              pressed
            />
          </div>
        ))}
      </div>
      <ul className="flex flex-col gap-2 border-t border-border-subtle pt-4">
        {dated.map(({ key, name, date }) => (
          <li key={key} className="flex justify-between gap-3 text-small">
            <span>{name}</span>
            <span className="font-mono text-note text-secondary">{date}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
