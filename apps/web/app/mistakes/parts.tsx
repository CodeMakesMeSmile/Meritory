import Link from "next/link";
import { linkClass } from "@/components/button";
import { DueTag } from "@/components/due-tag";
import { type MistakeRow, STEP_COLUMNS, type StepView } from "@/lib/mistakes";

function Step({ step }: { step: StepView }) {
  const spoken = <span className="sr-only">{step.spoken}</span>;
  if (step.state === "due") {
    return (
      <span className="flex h-lh items-center">
        {spoken}
        <span aria-hidden="true">
          <DueTag />
        </span>
      </span>
    );
  }
  if (step.state === "later") {
    return (
      <span className="text-secondary">
        {spoken}
        <span aria-hidden="true">{step.text}</span>
      </span>
    );
  }
  return (
    <span className={step.state === "done" ? "text-secondary" : undefined}>
      {step.text}
    </span>
  );
}

const stepLinkClass = `${linkClass} flex min-h-control items-center self-start`;

function StartCheck({ check }: { check: MistakeRow["check"] }) {
  return (
    check && (
      <Link href={check.href} className={stepLinkClass}>
        Start {check.title}
      </Link>
    )
  );
}

/** A step done somewhere else, such as a card's recall in Recall */
function StepLink({ step }: { step: StepView }) {
  return (
    step.link && (
      <Link href={step.link.href} className={stepLinkClass}>
        {step.link.text}
      </Link>
    )
  );
}

function About({ row }: { row: MistakeRow }) {
  return (
    <>
      <span className="font-semibold text-gold">{row.track}</span>
      <span className="text-secondary">{row.missed}</span>
    </>
  );
}

/** Open mistakes with their steps, as a table where there's room and a list where there isn't */
export function MistakeList({ rows }: { rows: MistakeRow[] }) {
  return (
    <div className="@container">
      <table className="hidden w-full table-fixed text-left text-small @3xl:table">
        <caption className="sr-only">Open mistakes, longest due first</caption>
        <thead>
          <tr className="h-8 border-b border-border-subtle text-secondary">
            <th scope="col" className="font-normal">
              Mistake
            </th>
            {STEP_COLUMNS.map((column) => (
              <th key={column} scope="col" className="w-42 font-normal">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className="border-b border-border-subtle align-top"
            >
              <th scope="row" className="py-4 pr-8 font-normal">
                <span className="block text-body font-semibold wrap-break-word">
                  {row.title}
                </span>
                <span className="mt-1 flex flex-wrap gap-x-3">
                  <About row={row} />
                </span>
              </th>
              {row.steps.map((step) => (
                <td key={step.name} className="py-4 pr-3 leading-6">
                  <Step step={step} />
                  <StepLink step={step} />
                  {step.name === "Transfer check" && (
                    <StartCheck check={row.check} />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-col text-small @3xl:hidden">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-col border-b border-border-subtle py-4"
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-body font-semibold wrap-break-word">
                {row.title}
              </h2>
              <About row={row} />
            </div>
            <dl className="mt-3 mb-1 flex max-w-100 flex-col gap-1">
              {row.steps.map((step) => (
                <div key={step.name} className="flex justify-between gap-3">
                  <dt className="text-secondary">{step.name}</dt>
                  <dd className="text-right">
                    <Step step={step} />
                  </dd>
                </div>
              ))}
            </dl>
            {row.steps.map((step) => (
              <StepLink key={step.name} step={step} />
            ))}
            <StartCheck check={row.check} />
          </li>
        ))}
      </ul>
    </div>
  );
}
