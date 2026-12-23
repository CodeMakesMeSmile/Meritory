"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { getCompany } from "@/lib/jobs-api";

/** Checks on the look-up every few seconds, and shows the result once it ends */
export function Looking({ id, company }: { id: string; company: string }) {
  const router = useRouter();

  useEffect(() => {
    const timer = setInterval(async () => {
      const now = await getCompany(id);
      if (now.ok && now.value.status !== "looking") router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [id, router]);

  return (
    <section aria-live="polite" className="flex flex-col gap-1">
      <h2 className="text-body font-semibold">Looking up {company}</h2>
      <p className="text-small text-secondary">
        The company's own site comes first. Other sites are labeled "Not from
        the company".
      </p>
    </section>
  );
}
