"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { linkClass } from "@/components/button";
import { makeActive } from "@/lib/jobs-api";

/** Makes this job the one that sets the order of new lessons */
export function MakeActive({ id }: { id: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");

  async function onClick() {
    setState("saving");
    const saved = await makeActive(id);
    if (saved.ok) {
      router.refresh();
      return;
    }
    setState("failed");
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={onClick}
        disabled={state === "saving"}
        className={`${linkClass} flex min-h-control items-center self-start disabled:cursor-progress`}
      >
        Make active
      </button>
      {state === "failed" && (
        <p role="alert" className="text-small text-danger">
          That didn't save. Try again.
        </p>
      )}
    </div>
  );
}
