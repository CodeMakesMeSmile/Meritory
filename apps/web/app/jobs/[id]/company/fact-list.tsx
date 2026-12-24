"use client";

import { type CompanyFact, MAX_FACT } from "@meritory/contracts";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { TextField } from "@/components/text-field";
import {
  companyProblem,
  factsShownLine,
  saveFactsLabel,
  sourceLabel,
} from "@/lib/jobs";
import { dropFact, saveFacts } from "@/lib/jobs-api";

interface Row {
  id: string;
  kept: boolean;
  fact: string;
}

function Tick({
  id,
  checked,
  label,
  onChange,
}: {
  id: string;
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex size-control shrink-0 cursor-pointer items-start justify-center pt-0.5"
    >
      <input
        id={id}
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        aria-label={label}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span
        aria-hidden="true"
        className="flex size-5 items-center justify-center border-2 border-primary text-on-accent peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:shadow-focus [&>svg]:invisible peer-checked:[&>svg]:visible"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M2.5 7.5 5.5 10.5 11.5 3.5"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      </span>
    </label>
  );
}

function Source({ fact }: { fact: CompanyFact }) {
  if (fact.mine || !fact.url) {
    return <p className="text-small text-secondary">Your note</p>;
  }
  return (
    <div className="flex flex-col gap-1 bg-sunken px-3 py-2">
      <p className="text-small wrap-break-word">"{fact.quote}"</p>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-small">
        <a
          href={fact.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className={`${linkClass} wrap-break-word`}
        >
          {sourceLabel(fact.url)}
        </a>
        {!fact.fromCompany && (
          <span className="text-secondary">Not from the company</span>
        )}
        {fact.edited && <span className="text-secondary">Edited</span>}
      </p>
    </div>
  );
}

/** Found facts and notes, each ticked by the learner before it's used */
export function FactList({
  id,
  company,
  facts,
}: {
  id: string;
  company: string;
  facts: CompanyFact[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(() =>
    facts.map(({ id: factId, kept, fact }) => ({ id: factId, kept, fact })),
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [dropping, setDropping] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  const change = (factId: string, next: Partial<Row>) => {
    setSaved(false);
    setRows((now) =>
      now.map((row) => (row.id === factId ? { ...row, ...next } : row)),
    );
  };

  async function save() {
    if (rows.some((row) => row.fact.trim() === "")) {
      setProblem("A fact can't be empty. Drop it instead.");
      return;
    }
    setPending(true);
    setProblem(null);
    const outcome = await saveFacts(id, rows);
    setPending(false);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    setEditing(null);
    setSaved(true);
    router.refresh();
  }

  async function drop(factId: string) {
    setProblem(null);
    const outcome = await dropFact(id, factId);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    setDropping(null);
    setRows((now) => now.filter((row) => row.id !== factId));
    router.refresh();
  }

  const kept = rows.filter((row) => row.kept).length;
  const byId = new Map(facts.map((fact) => [fact.id, fact]));

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 @3xl:flex-row @3xl:items-start @3xl:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-display">Company facts</h1>
          <p className="text-small text-secondary">
            {company}. Tick each fact once you've read its source. Only ticked
            facts are kept, and they can become recall cards.
          </p>
        </div>
        <Button
          type="button"
          aria-busy={pending}
          disabled={pending}
          className="w-full @3xl:w-auto"
          onClick={() => void save()}
        >
          {pending ? "Saving" : saveFactsLabel(kept)}
        </Button>
      </header>
      {problem && <Alert tone="danger">{problem}</Alert>}
      {saved && !problem && <Alert tone="success">Saved.</Alert>}
      <ul className="flex max-w-148 flex-col">
        {rows.map((row) => {
          const fact = byId.get(row.id);
          if (!fact) return null;
          const textId = `fact-${row.id}`;
          return (
            <li
              key={row.id}
              className="flex gap-2 border-b border-border-subtle py-4"
            >
              <Tick
                id={`keep-${row.id}`}
                checked={row.kept}
                label={fact.mine ? "Keep this note" : "Keep this fact"}
                onChange={(checked) => change(row.id, { kept: checked })}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                {editing === row.id ? (
                  <TextField
                    id={`edit-${row.id}`}
                    label="The fact, in your words"
                    value={row.fact}
                    maxLength={MAX_FACT}
                    onChange={(event) =>
                      change(row.id, { fact: event.target.value })
                    }
                  />
                ) : (
                  <p id={textId} className="text-body wrap-break-word">
                    {row.fact}
                  </p>
                )}
                <Source fact={fact} />
                <div className="flex flex-wrap items-center gap-x-4">
                  {dropping === row.id ? (
                    <>
                      <span className="text-small">
                        {fact.mine ? "Drop this note?" : "Drop this fact?"}
                      </span>
                      <button
                        type="button"
                        className="focus-ring flex min-h-control items-center text-link text-danger hover:underline"
                        onClick={() => void drop(row.id)}
                      >
                        Drop it
                      </button>
                      <button
                        type="button"
                        className={`${linkClass} flex min-h-control items-center`}
                        onClick={() => setDropping(null)}
                      >
                        Keep it
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`${linkClass} flex min-h-control items-center`}
                        aria-describedby={textId}
                        onClick={() =>
                          setEditing(editing === row.id ? null : row.id)
                        }
                      >
                        {editing === row.id ? "Done" : "Edit"}
                      </button>
                      <button
                        type="button"
                        className={`${linkClass} flex min-h-control items-center`}
                        aria-describedby={textId}
                        onClick={() => setDropping(row.id)}
                      >
                        Drop
                      </button>
                    </>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-small text-secondary">{factsShownLine(rows.length)}</p>
    </div>
  );
}
