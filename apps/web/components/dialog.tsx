"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";

interface DialogProps {
  open: boolean;
  title: string;
  /** Escape and Cancel both land here */
  onClose: () => void;
  /** Artwork above the title, such as an earned stamp */
  lead?: ReactNode;
  /** Centres the title and text under the artwork */
  centered?: boolean;
  /** A wider box than the one that suits a short form */
  widthClass?: string;
  /** Id of the text a screen reader hears on opening, when focus starts past it */
  describedBy?: string;
  children: ReactNode;
}

/** A modal on the native dialog, so focus stays inside until it closes */
export function Dialog({
  open,
  title,
  onClose,
  lead,
  centered = false,
  widthClass = "max-w-110",
  describedBy,
  children,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Typing starts in the first field, not on a link above it
      dialog.querySelector<HTMLElement>("input, textarea, select")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onClose={() => {
        // In a slow page this can fire after the dialog has opened again
        if (!ref.current?.open) onClose();
      }}
      className={`m-auto w-[calc(100%-2rem)] ${widthClass} border border-border bg-card p-6 text-primary backdrop:bg-desk/80`}
    >
      {open && (
        <div
          className={`flex flex-col gap-4 ${centered ? "items-center text-center" : ""}`}
        >
          {lead}
          <h2 id={titleId} className="text-h3">
            {title}
          </h2>
          {children}
        </div>
      )}
    </dialog>
  );
}
