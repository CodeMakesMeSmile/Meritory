import type { ReactNode } from "react";
import { Alert } from "@/components/alert";
import { linkClass } from "@/components/button";
import { CountSquares } from "@/components/count-squares";
import {
  type CertificationView,
  FURTHER_EMPTY,
  FURTHER_FOOTNOTE,
  FURTHER_HIDDEN,
  FURTHER_INTRO,
} from "@/lib/certifications";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 md:grid-cols-[7.5rem_minmax(0,1fr)] md:gap-x-4">
      <dt className="text-secondary">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Entry({ entry }: { entry: CertificationView }) {
  return (
    <li className="flex flex-col gap-3 border-t border-border py-5">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="text-body font-semibold">{entry.name}</h3>
          <p className="text-small text-secondary">Run by {entry.provider}</p>
        </div>
        <p className="flex min-h-6 flex-wrap items-center gap-2 md:max-w-1/2 md:justify-end">
          {entry.ready && (
            <span className="border border-border bg-card px-2 py-0.5 font-mono text-tag">
              Ready
            </span>
          )}
          <CountSquares filled={entry.solid} total={entry.total} />
          <span className="font-mono text-small text-secondary">
            {entry.countWords}
          </span>
        </p>
      </div>
      <dl className="flex flex-col gap-2 text-small">
        {entry.matches.length > 0 && (
          <Row label="Matches">
            {entry.matches.map((match) => (
              <div key={match.line}>
                {match.line}
                {match.skills.length > 0 && (
                  <ul className="pl-4">
                    {match.skills.map((skill) => (
                      <li key={skill}>{skill}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </Row>
        )}
        {entry.rows.map((row) => (
          <Row key={row.label} label={row.label}>
            <span className={row.strong ? "font-semibold" : ""}>
              {row.text}
            </span>
          </Row>
        ))}
      </dl>
      {entry.warning && (
        <Alert tone="info">
          {entry.warning.lead && (
            <>
              <strong className="font-semibold">
                {entry.warning.lead}
              </strong>{" "}
            </>
          )}
          {entry.warning.text}
        </Alert>
      )}
      {/* Straight to the provider, with nothing about the learner sent along */}
      <a
        href={entry.link.href}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        className={`${linkClass} flex min-h-control items-center self-start`}
      >
        {entry.link.text}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </li>
  );
}

/** Free certificates from other providers, under the track's last chapter */
export function TakeItFurther({
  entries,
  listed,
}: {
  entries: CertificationView[];
  /** How many the track has, shown or hidden */
  listed: number;
}) {
  const none = listed > 0 ? FURTHER_HIDDEN : FURTHER_EMPTY;
  return (
    <section
      aria-labelledby="further-heading"
      className="flex flex-col pt-5 md:pt-7"
    >
      <div className="flex flex-col gap-1 pb-5">
        <h2 id="further-heading" className="text-h3">
          Take it further
        </h2>
        <p className="text-small text-secondary">
          {entries.length > 0 ? FURTHER_INTRO : none}
        </p>
      </div>
      {entries.length > 0 && (
        <>
          <ul className="flex flex-col">
            {entries.map((entry) => (
              <Entry key={entry.id} entry={entry} />
            ))}
          </ul>
          <p className="border-t border-border pt-5 text-small text-secondary">
            {FURTHER_FOOTNOTE}
          </p>
        </>
      )}
    </section>
  );
}
