import type { ButtonHTMLAttributes, Ref } from "react";

// A filled button needs a border in high contrast mode, where fills go
const STYLES = {
  primary: "bg-accent text-on-accent forced-colors:border",
  secondary: "border border-border bg-card text-primary",
  danger: "border border-danger bg-card text-danger",
} as const;

const WAITING_STYLES = {
  primary: "cursor-not-allowed bg-track text-secondary forced-colors:border",
  secondary:
    "cursor-not-allowed border border-border-subtle bg-card text-secondary",
  danger:
    "cursor-not-allowed border border-border-subtle bg-card text-secondary",
} as const;

type Variant = keyof typeof STYLES;

/** Also styles links that look like buttons */
export function buttonClass(variant: Variant = "primary", waiting = false) {
  const look = waiting ? WAITING_STYLES[variant] : STYLES[variant];
  return `focus-ring inline-flex h-control items-center justify-center rounded-control px-5 text-body font-semibold ${look}`;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  variant?: Variant;
  /**
   * Greyed out until a countdown ends. It stays focusable, so a screen
   * reader can still read the countdown.
   */
  waiting?: boolean;
}

/** Loading keeps the normal look, so the button doesn't flash grey */
export function Button({
  variant = "primary",
  waiting = false,
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      className={`${buttonClass(variant, waiting)} disabled:cursor-progress ${className}`}
      aria-disabled={waiting || undefined}
      {...props}
    />
  );
}

/** Gold text link. On its own it's only as tall as its text. */
export const linkClass = "focus-ring text-link text-gold hover:underline";

/** A gold text link that stands alone, with a 44px touch area around the text */
export const shortLinkClass = `${linkClass} touch-area`;
