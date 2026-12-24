"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Button, linkClass } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { REQUEST_STEPS, requestProblem } from "@/lib/jobs";
import { requestSkill } from "@/lib/jobs-api";

/** Asks for a skill no lesson covers, after saying how requests are handled */
export function RequestSkill({ id, quote }: { id: string; quote: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send() {
    setPending(true);
    setProblem(null);
    const outcome = await requestSkill(id, quote);
    setPending(false);
    if (!outcome.ok) {
      setProblem(requestProblem(outcome));
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        className={`${linkClass} flex min-h-control items-center self-start`}
        onClick={() => setOpen(true)}
      >
        Request it
      </button>
      <Dialog
        open={open}
        title={`Request ${quote}`}
        onClose={() => {
          setOpen(false);
          setProblem(null);
        }}
      >
        <p className="text-small text-secondary">
          Your request is counted with others who need it, without your name.
          Lessons are written by a person, so this shows where it stands rather
          than a date.
        </p>
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-1 text-small">
          {REQUEST_STEPS.map(([name, meaning]) => (
            <div key={name} className="contents">
              <dt className="font-semibold">{name}</dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
        {problem && <Alert tone="danger">{problem}</Alert>}
        <div className="flex flex-wrap items-center gap-4">
          <Button
            type="button"
            aria-busy={pending}
            disabled={pending}
            onClick={() => void send()}
          >
            {pending ? "Requesting" : "Request it"}
          </Button>
          <button
            type="button"
            className={`${linkClass} flex min-h-control items-center`}
            onClick={() => setOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Dialog>
    </>
  );
}
