import {
  type DecisionRecord,
  MAX_OPTION_NAME,
  MAX_RECORD_CELL,
  MAX_RECORD_TEXT,
  RECORD_PARTS,
  type RecordPart,
  recordRows,
} from "@meritory/contracts";
import type { RefObject } from "react";
import { linkClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import { Markdown } from "@/components/markdown";
import { factDay, metLine, type ReviewCheck } from "@/lib/decision-record";
import type { DesignExercise } from "@/lib/practice";

export type Brief = NonNullable<DesignExercise["brief"]>;

/** A fact a brief leans on, as the lessons give it */
export interface BriefFact {
  id: string;
  claim: string;
  sources: { url: string; title: string }[];
  checkedOn: string;
}

const BRIEF_PARTS = [
  ["team", "Team"],
  ["load", "Load"],
  ["latency", "Latency"],
  ["budget", "Budget"],
  ["data", "Data"],
] as const;

const box = "border border-border bg-card p-5 md:p-6";

// The row names, then one column for each option
const columns = "lg:grid-cols-[14rem_repeat(3,minmax(0,1fr))]";

/** The limits a record must name, and the dated facts the brief leans on */
export function BriefStrip({
  brief,
  facts,
  checkedOn,
}: {
  brief: Brief;
  facts: readonly BriefFact[];
  checkedOn: string | null;
}) {
  return (
    <section aria-label="Brief" className={`flex flex-col gap-4 ${box}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-h3">Brief</h2>
        {checkedOn && (
          <p className="text-small text-secondary">
            Facts checked on {factDay(checkedOn)}
          </p>
        )}
      </div>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {BRIEF_PARTS.map(([part, label]) => (
          <div key={part} className="flex flex-col gap-1">
            <dt className="text-small text-secondary">{label}</dt>
            <dd>{brief[part]}</dd>
          </div>
        ))}
      </dl>
      {facts.length > 0 && (
        <details>
          <summary
            className={`${linkClass} flex min-h-control w-fit cursor-pointer items-center`}
          >
            Sources
          </summary>
          <ul className="flex flex-col gap-3 pt-2">
            {facts.map((fact) => (
              <li key={fact.id} className="flex flex-col gap-1">
                <span>{fact.claim}</span>
                <span className="text-small text-secondary">
                  {fact.sources.map((source, at) => (
                    <span key={source.url}>
                      {at > 0 && ", "}
                      <a
                        href={source.url}
                        rel="noopener noreferrer nofollow"
                        className={linkClass}
                      >
                        {source.title}
                      </a>
                    </span>
                  ))}
                  , checked {factDay(fact.checkedOn)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const HINTS: Record<RecordPart, string> = {
  decision: 'What you will do, as a full sentence that starts with "We will".',
  consequences: "What changes after this, good and bad.",
  revisit: "The change in the brief that would make you decide again.",
};

// An option is its place in the record, so its place names it
const SLOTS = ["first", "second", "third"] as const;

const optionLabel = (record: DecisionRecord, at: number) =>
  record.options[at]?.name.trim() || `Option ${at + 1}`;

/** The table of options against the brief, then the decision and what follows from it */
export function RecordEditor({
  idPrefix,
  patterns,
  record,
  onChange,
}: {
  idPrefix: string;
  patterns: Brief["patterns"];
  record: DecisionRecord;
  onChange: (record: DecisionRecord) => void;
}) {
  const rows = recordRows(patterns);
  const setOption = (
    at: number,
    change: (
      option: DecisionRecord["options"][number],
    ) => DecisionRecord["options"][number],
  ) =>
    onChange({
      ...record,
      options: record.options.map((option, index) =>
        index === at ? change(option) : option,
      ),
    });

  return (
    <>
      <section
        aria-labelledby={`${idPrefix}-options`}
        className={`flex flex-col gap-4 ${box}`}
      >
        <h2 id={`${idPrefix}-options`} className="text-h3">
          Your options against the brief
        </h2>
        <div className="flex flex-col">
          <fieldset
            className={`grid gap-4 border-b border-border pb-4 lg:gap-0 lg:pb-0 ${columns}`}
          >
            <legend className="sr-only">Name your options and your pick</legend>
            <p
              aria-hidden="true"
              className="hidden py-3 text-small text-secondary lg:block"
            >
              Against
            </p>
            {SLOTS.map((slot, at) => (
              <div
                key={slot}
                className={`flex flex-col gap-1 lg:px-1 lg:py-3 ${record.pick === at ? "lg:bg-sunken" : ""}`}
              >
                <label className="flex flex-col gap-1">
                  <span className="text-small text-secondary">
                    {at === 2
                      ? "Option 3, if you have one"
                      : `Option ${at + 1}`}
                  </span>
                  <input
                    type="text"
                    value={record.options[at]?.name ?? ""}
                    maxLength={MAX_OPTION_NAME}
                    onChange={(event) => {
                      const name = event.target.value;
                      setOption(at, (old) => ({ ...old, name }));
                    }}
                    className="focus-ring h-control border border-border bg-card px-3 text-body font-semibold"
                  />
                </label>
                <label className="flex min-h-control w-fit cursor-pointer items-center gap-2 text-small">
                  <input
                    type="radio"
                    name={`${idPrefix}-pick`}
                    checked={record.pick === at}
                    onChange={() => onChange({ ...record, pick: at })}
                    className="size-4 accent-(--color-accent-default)"
                  />
                  My pick
                </label>
              </div>
            ))}
          </fieldset>
          {rows.map((row) => (
            <fieldset
              key={row.id}
              className={`grid min-w-0 gap-2 border-b border-border py-4 lg:gap-0 lg:py-0 ${columns}`}
            >
              <legend className="sr-only">
                {row.pattern !== null && `Access pattern ${row.pattern}: `}
                {row.text}
              </legend>
              <p
                aria-hidden="true"
                className="flex items-baseline gap-2 font-semibold lg:py-3 lg:pr-3 lg:font-normal"
              >
                {row.pattern !== null && (
                  <span className="font-mono text-small text-secondary">
                    AP{row.pattern}
                  </span>
                )}
                {row.text}
              </p>
              {SLOTS.map((slot, at) => (
                <label
                  key={slot}
                  className={`flex flex-col gap-1 lg:p-1 ${record.pick === at ? "lg:bg-sunken" : ""}`}
                >
                  <span className="text-small text-secondary lg:sr-only">
                    {optionLabel(record, at)}
                  </span>
                  <textarea
                    rows={2}
                    value={record.options[at]?.cells[row.id] ?? ""}
                    maxLength={MAX_RECORD_CELL}
                    onChange={(event) => {
                      const cell = event.target.value;
                      setOption(at, (old) => ({
                        ...old,
                        cells: { ...old.cells, [row.id]: cell },
                      }));
                    }}
                    className="focus-ring min-h-control resize-y border border-border bg-card px-3 py-2 text-body"
                  />
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <p className="text-small text-secondary">
          Name two options or more, then fill every cell against the brief, even
          the ones that rule an option out. It's saved in this browser only.
        </p>
      </section>
      <section
        aria-label="Your decision"
        className={`flex flex-col gap-4 ${box}`}
      >
        {RECORD_PARTS.map((part) => (
          <div key={part.id} className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-${part.id}`}
              className="text-body font-semibold"
            >
              {part.text}
            </label>
            <p
              id={`${idPrefix}-${part.id}-hint`}
              className="text-small text-secondary"
            >
              {HINTS[part.id]}
            </p>
            <textarea
              id={`${idPrefix}-${part.id}`}
              aria-describedby={`${idPrefix}-${part.id}-hint`}
              rows={3}
              value={record[part.id]}
              maxLength={MAX_RECORD_TEXT}
              onChange={(event) =>
                onChange({ ...record, [part.id]: event.target.value })
              }
              className="focus-ring min-h-20 resize-y border border-border bg-card p-3 text-body"
            />
          </div>
        ))}
      </section>
    </>
  );
}

/** What the six checks are, before the record is scored */
export function ReviewChecksList({ names }: { names: readonly string[] }) {
  return (
    <section
      aria-label="What the review checks"
      className={`flex flex-col gap-3 ${box}`}
    >
      <h2 className="text-h3">What the review checks</h2>
      <ul className="flex flex-col gap-2 text-small">
        {names.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <p className="text-small text-secondary">
        Your pick isn't graded, only how you reached it. You score the record
        yourself against these checks.
      </p>
    </section>
  );
}

/** Each check as Met or Fix, with the sentence for the level the learner picked */
export function RecordReview({
  checks,
  headingRef,
  headingId,
}: {
  checks: readonly ReviewCheck[];
  headingRef?: RefObject<HTMLHeadingElement | null>;
  headingId: string;
}) {
  const met = checks.filter((check) => check.met).length;
  return (
    <section
      aria-labelledby={headingId}
      className={`flex flex-col gap-4 ${box}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="text-h3 focus:outline-none"
        >
          {metLine(checks)}
        </h2>
        <CountSquares filled={met} total={checks.length} />
      </div>
      <ul className="flex flex-col gap-4">
        {checks.map((check) => (
          <li key={check.id} className="flex items-start gap-3">
            <span
              className={`mt-1 w-10 shrink-0 border px-1 text-center font-mono text-tag uppercase ${
                check.met ? "border-border" : "border-danger text-danger"
              }`}
            >
              {check.met ? "Met" : "Fix"}
            </span>
            <span className="flex flex-col gap-1">
              <span className="font-semibold">{check.name}</span>
              <Markdown
                text={check.reason}
                inline
                className="text-small text-secondary"
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
