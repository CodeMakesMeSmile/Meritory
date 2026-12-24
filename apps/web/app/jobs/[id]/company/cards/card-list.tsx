"use client";

import { type CompanyCard, MAX_FACT } from "@meritory/contracts";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { TextField } from "@/components/text-field";
import {
  addCardsLabel,
  cardsScheduleLine,
  companyProblem,
  foundOnLine,
  sourceLabel,
} from "@/lib/jobs";
import { removeCard, saveCards } from "@/lib/jobs-api";

interface Row {
  id: string;
  question: string;
  answer: string;
}

function Source({ card }: { card: CompanyCard }) {
  if (card.mine || !card.url) {
    return <p className="text-small text-secondary">Your note</p>;
  }
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-small">
      <a
        href={card.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className={`${linkClass} wrap-break-word`}
      >
        {sourceLabel(card.url)}
      </a>
      {card.foundOn && (
        <span className="text-secondary">{foundOnLine(card.foundOn)}</span>
      )}
    </p>
  );
}

/** Each kept fact as a question and answer, checked before it joins recall */
export function CardList({
  id,
  company,
  interviewOn,
  cards,
}: {
  id: string;
  company: string;
  interviewOn: string | null;
  cards: CompanyCard[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(() =>
    cards.map((card) => ({
      id: card.id,
      question: card.question ?? "",
      answer: card.answer,
    })),
  );
  // A fact with no question yet opens ready to write one
  const [editing, setEditing] = useState<Set<string>>(
    () =>
      new Set(
        cards.filter((card) => card.question === null).map((card) => card.id),
      ),
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const adding = cards.filter((card) => !card.added).length;

  const change = (cardId: string, next: Partial<Row>) => {
    setSaved(false);
    setRows((now) =>
      now.map((row) => (row.id === cardId ? { ...row, ...next } : row)),
    );
  };

  const toggle = (cardId: string) =>
    setEditing((now) => {
      const next = new Set(now);
      if (!next.delete(cardId)) next.add(cardId);
      return next;
    });

  async function save() {
    if (rows.some((row) => row.question.trim() === "")) {
      setProblem("Every card needs a question. Write one for each fact.");
      return;
    }
    if (rows.some((row) => row.answer.trim() === "")) {
      setProblem("Every card needs an answer.");
      return;
    }
    setPending(true);
    setProblem(null);
    const outcome = await saveCards(id, rows);
    setPending(false);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    setEditing(new Set());
    setSaved(true);
    router.refresh();
  }

  async function remove(cardId: string) {
    setProblem(null);
    const outcome = await removeCard(id, cardId);
    if (!outcome.ok) {
      setProblem(companyProblem(outcome));
      return;
    }
    setRemoving(null);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 @3xl:flex-row @3xl:items-start @3xl:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-display">Recall cards</h1>
          <p className="text-small text-secondary">
            {company}. Check each question and answer before it's added. You can
            change either one.
          </p>
        </div>
        <Button
          type="button"
          aria-busy={pending}
          disabled={pending}
          className="w-full @3xl:w-auto"
          onClick={() => void save()}
        >
          {pending ? "Saving" : addCardsLabel(adding)}
        </Button>
      </header>
      {problem && <Alert tone="danger">{problem}</Alert>}
      {saved && !problem && <Alert tone="success">Saved to recall.</Alert>}
      <ul className="flex max-w-148 flex-col">
        {rows.map((row) => {
          const card = byId.get(row.id);
          if (!card) return null;
          const open = editing.has(row.id);
          const questionId = `question-${row.id}`;
          return (
            <li
              key={row.id}
              className="flex flex-col gap-2 border-b border-border-subtle py-4"
            >
              {open ? (
                <>
                  <TextField
                    id={`edit-question-${row.id}`}
                    label="Question"
                    value={row.question}
                    maxLength={MAX_FACT}
                    onChange={(event) =>
                      change(row.id, { question: event.target.value })
                    }
                  />
                  <TextField
                    id={`edit-answer-${row.id}`}
                    label="Answer"
                    value={row.answer}
                    maxLength={MAX_FACT}
                    onChange={(event) =>
                      change(row.id, { answer: event.target.value })
                    }
                  />
                </>
              ) : (
                <>
                  <h2 className="text-small font-semibold">Question</h2>
                  <p id={questionId} className="text-body wrap-break-word">
                    {row.question}
                  </p>
                  <div className="flex flex-col gap-1 bg-sunken px-3 py-2">
                    <p className="text-small wrap-break-word">{row.answer}</p>
                  </div>
                </>
              )}
              <Source card={card} />
              <div className="flex flex-wrap items-center gap-x-4">
                {card.added && (
                  <span className="text-small text-secondary">In recall</span>
                )}
                {removing === row.id ? (
                  <>
                    <span className="text-small">
                      Take this card out of recall?
                    </span>
                    <button
                      type="button"
                      className="focus-ring flex min-h-control items-center text-link text-danger hover:underline"
                      onClick={() => void remove(row.id)}
                    >
                      Take it out
                    </button>
                    <button
                      type="button"
                      className={`${linkClass} flex min-h-control items-center`}
                      onClick={() => setRemoving(null)}
                    >
                      Keep it
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`${linkClass} flex min-h-control items-center`}
                      aria-describedby={open ? undefined : questionId}
                      onClick={() => toggle(row.id)}
                    >
                      {open ? "Done" : "Edit"}
                    </button>
                    {card.added && (
                      <button
                        type="button"
                        className={`${linkClass} flex min-h-control items-center`}
                        aria-describedby={open ? undefined : questionId}
                        onClick={() => setRemoving(row.id)}
                      >
                        Take out of recall
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="max-w-148 text-small text-secondary">
        {cardsScheduleLine(interviewOn)}
      </p>
    </div>
  );
}
