import type { ProgressResponse } from "@meritory/contracts";
import { CountSquares } from "@/components/count-squares";
import { Scale } from "@/components/scale";
import {
  dueLine,
  evidenceLine,
  missedLine,
  PRACTICE_COLUMNS,
  type PracticeRow,
  type RehearsalRow,
  recalledPercent,
} from "@/lib/progress";

export function RecallSection({
  recall,
}: {
  recall: ProgressResponse["recall"];
}) {
  const percent = recalledPercent(recall);
  return (
    <section aria-labelledby="recall-heading" className="flex flex-col gap-3">
      <h2 id="recall-heading" className="text-h3">
        Recall
      </h2>
      {recall.answered === 0 ? (
        <p className="text-small text-secondary">
          No cards recalled in the last 30 days. Your results show here once you
          recall some.
        </p>
      ) : (
        <>
          <p className="text-body font-semibold">
            {percent}% recalled. Your target is {recall.target}%.
          </p>
          <Scale percent={percent} />
          <p className="flex flex-wrap gap-x-3 text-small text-secondary">
            <span>{dueLine(recall)}</span> <span>{missedLine(recall)}</span>
          </p>
          <p className="text-small text-secondary">{evidenceLine(recall)}</p>
        </>
      )}
    </section>
  );
}

/** Results by track, as a table where there's room and a list where there isn't */
export function PracticeSection({ rows }: { rows: PracticeRow[] }) {
  return (
    <section
      aria-labelledby="practice-heading"
      className="@container flex flex-col gap-3"
    >
      <h2 id="practice-heading" className="text-h3">
        Practice
      </h2>
      {rows.length === 0 ? (
        <p className="text-small text-secondary">
          No exercises finished in the last 30 days.
        </p>
      ) : (
        <>
          <table
            aria-labelledby="practice-heading"
            className="hidden w-full table-fixed text-left text-small @lg:table"
          >
            <thead>
              <tr className="h-8 border-b border-border-subtle text-secondary">
                {["Track", ...PRACTICE_COLUMNS].map((column) => (
                  <th key={column} scope="col" className="font-normal">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="h-control">
                  <th
                    scope="row"
                    className="pr-3 font-semibold text-gold wrap-break-word"
                  >
                    {row.name}
                  </th>
                  {row.values.map((value, index) => (
                    <td key={PRACTICE_COLUMNS[index]}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col gap-4 pt-1 pb-3 text-small @lg:hidden">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-col gap-1">
                <h3 className="font-semibold text-gold">{row.name}</h3>
                <dl className="flex flex-col gap-1">
                  {row.values.map((value, index) => (
                    <div
                      key={PRACTICE_COLUMNS[index]}
                      className="flex justify-between gap-3"
                    >
                      <dt className="text-secondary">
                        {PRACTICE_COLUMNS[index]}
                      </dt>
                      <dd className="text-right">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <p className="text-small text-secondary">
            A transfer check is a similar exercise 3 days later, to see if the
            skill carries over.
          </p>
        </>
      )}
    </section>
  );
}

/** Rehearsals by date, as a table where there's room and a list where there isn't */
export function RehearsalsSection({ rows }: { rows: RehearsalRow[] }) {
  return (
    <section
      aria-labelledby="rehearsals-heading"
      className="@container flex flex-col gap-3"
    >
      <h2 id="rehearsals-heading" className="text-h3">
        Rehearsals
      </h2>
      {rows.length === 0 ? (
        <>
          <p className="text-body font-semibold">
            No rehearsals in the last 30 days
          </p>
          <p className="text-small text-secondary">
            A rehearsal is one timed go at a problem, with no hints. Start one
            from the Rehearse tab on an exercise, and the result shows here.
          </p>
        </>
      ) : (
        <>
          <table
            aria-labelledby="rehearsals-heading"
            className="hidden w-full table-fixed text-left text-small @2xl:table"
          >
            <thead>
              <tr className="h-8 border-b border-border-subtle text-secondary">
                <th scope="col" className="w-24 font-normal">
                  Date
                </th>
                <th scope="col" className="font-normal">
                  Exercise
                </th>
                <th scope="col" className="w-49 font-normal">
                  Result
                </th>
                <th scope="col" className="w-51 font-normal">
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="h-control">
                  <td className="py-3">{row.date}</td>
                  <th
                    scope="row"
                    className="py-3 pr-4 font-normal wrap-break-word"
                  >
                    {row.title}
                  </th>
                  <td className="py-3">{row.result}</td>
                  <td className="py-3">{row.time}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col gap-4 pt-1 pb-3 text-small @2xl:hidden">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-col gap-1">
                <h3 className="font-semibold wrap-break-word">{row.title}</h3>
                <dl className="flex flex-col gap-1">
                  {(
                    [
                      ["Date", row.date],
                      ["Result", row.result],
                      ["Time", row.time],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt className="text-secondary">{label}</dt>
                      <dd className="text-right">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <p className="text-small text-secondary">
            A rehearsal is one timed go at a problem, with no hints. Results
            show here for 30 days and don't change your skill levels.
          </p>
        </>
      )}
    </section>
  );
}

/** Goals to aim for, which never say a learner is ready */
export function ReadinessGates({
  gates,
}: {
  gates: ProgressResponse["gates"];
}) {
  const goals = [
    {
      label: "Medium coding exercises passed on the first try",
      ...gates.firstTries,
    },
    { label: "Design rehearsals passed", ...gates.rehearsals },
  ];
  return (
    <section
      aria-labelledby="gates-heading"
      className="flex flex-col gap-4 border border-border bg-card p-5"
    >
      <h2 id="gates-heading" className="text-h3">
        Readiness gates
      </h2>
      <dl className="flex flex-col gap-4 text-small">
        {goals.map(({ label, passed, goal }) => (
          <div key={label} className="flex flex-col gap-2">
            <dt className="font-semibold">{label}</dt>
            <dd className="flex items-center gap-3 font-mono text-secondary">
              <CountSquares filled={passed} total={goal} />
              {passed} of {goal}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-small text-secondary">
        These are goals to aim for. They can't tell you how an interview will
        go.
      </p>
    </section>
  );
}
