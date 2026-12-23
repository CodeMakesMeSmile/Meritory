import type { Stamp } from "@meritory/contracts";
import { rankSteps } from "@meritory/recall-client";
import { useId } from "react";

type Ink = "practice" | "recall" | "rank" | "record";

const INKS: Record<Stamp["kind"], Ink> = {
  "first-entry": "practice",
  "first-mock-loop": "practice",
  retained: "recall",
  rank: "rank",
  "on-record": "record",
  "back-on-record": "record",
};

const INK_CLASS: Record<Ink, string> = {
  practice: "text-stamp-practice",
  recall: "text-stamp-recall",
  rank: "text-stamp-rank-ink",
  record: "text-primary",
};

// Every measure is on the 96 unit drawing the Figma seal is built on
const CENTRE = 48;
const PETALS = 24;
// Width of one ring letter with its spacing, for fitting long names
const LETTER = 4.06;

/** The same stamp always presses the same way, so a reload never shuffles the page */
function seeded(text: string) {
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  const unit = (shift: number) => ((hash >>> shift) & 0xff) / 255;
  const side = unit(0) < 0.5 ? -1 : 1;
  return {
    tilt: side * (3 + unit(8) * 9),
    dx: (unit(16) - 0.5) * 6,
    dy: (unit(24) - 0.5) * 6,
  };
}

/** The guilloche: two rings of overlapping loops, offset by half a step */
function Rosette() {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="0.3">
      {Array.from({ length: PETALS * 2 }, (_, i) => {
        const outer = i % 2 === 0;
        const angle = (i * Math.PI) / PETALS;
        const ring = outer ? 19 : 18;
        return (
          <circle
            key={i}
            cx={CENTRE + ring * Math.cos(angle)}
            cy={CENTRE + ring * Math.sin(angle)}
            r={outer ? 10.6 : 10.2}
          />
        );
      })}
    </g>
  );
}

function Mark({ stamp, disc }: { stamp: Stamp; disc: string }) {
  switch (stamp.kind) {
    case "rank": {
      const filled = rankSteps(stamp.rank ?? "checked");
      return (
        <g strokeWidth="0.67" stroke="currentColor">
          {[0, 1, 2, 3].map((step) => (
            <rect
              key={step}
              x={34.9 + step * 7.2}
              y={42.1}
              width="5.28"
              height="5.28"
              className={step < filled ? "fill-current" : disc}
            />
          ))}
        </g>
      );
    }
    case "first-mock-loop":
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M53.2 42 A7 7 0 1 1 47.5 39" />
          <path d="M44.6 36 L47.8 39 L44.6 42" />
        </g>
      );
    case "back-on-record":
      return (
        <g fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M53.5 36.5 V45.5 H42.5" />
          <path d="M45.5 42.3 L42.2 45.5 L45.5 48.7" />
        </g>
      );
    default: {
      const text =
        stamp.kind === "first-entry"
          ? "1"
          : stamp.kind === "retained"
            ? "30"
            : String(stamp.weeks ?? 12);
      return (
        <text
          x={CENTRE}
          y="50"
          textAnchor="middle"
          fill="currentColor"
          fontSize="16"
          className="font-sans font-semibold"
        >
          {text}
        </text>
      );
    }
  }
}

/**
 * The round engineer's seal for an earned stamp. The ring lettering is part of
 * the artwork, so the real name and date always sit nearby as text.
 */
export function StampSeal({
  stamp,
  rings,
  date,
  size,
  pressed = false,
  label,
}: {
  stamp: Stamp;
  rings: { top: string; bottom: string };
  /** Already in the learner's time zone */
  date: string;
  /** In CSS pixels, drawn at full detail */
  size: number;
  /** Inked over the page with its own tilt, and hidden from screen readers */
  pressed?: boolean;
  /** Read out in place of the artwork when it isn't pressed */
  label?: string;
}) {
  // A plain fragment, since the generated id has characters a link may not keep
  const id = `seal${useId().replace(/[^\w-]/g, "")}`;
  const ink = INKS[stamp.kind];
  const disc = ink === "rank" ? "fill-stamp-rank" : "fill-card";
  const press = pressed
    ? seeded(`${stamp.kind}/${rings.bottom}/${date}`)
    : { tilt: 0, dx: 0, dy: 0 };
  const ring = (text: string, room: number) => ({
    fontSize: "5.6",
    letterSpacing: "0.7",
    className: "font-mono font-medium",
    fill: "currentColor",
    // A long skill name is squeezed to fit its half of the ring
    ...(text.length * LETTER > room && {
      textLength: room,
      lengthAdjust: "spacingAndGlyphs" as const,
    }),
  });
  return (
    <svg
      viewBox="-4 -4 104 104"
      width={size}
      height={size}
      role={pressed ? undefined : "img"}
      aria-hidden={pressed || undefined}
      aria-label={pressed ? undefined : label}
      className={`shrink-0 ${INK_CLASS[ink]} ${pressed ? "pressed-seal" : ""}`}
    >
      <defs>
        <path id={`${id}-top`} d="M13.7 48 A34.3 34.3 0 0 1 82.3 48" />
        <path id={`${id}-bottom`} d="M8.6 48 A39.4 39.4 0 0 0 87.4 48" />
      </defs>
      <g
        transform={`translate(${press.dx.toFixed(2)} ${press.dy.toFixed(2)}) rotate(${press.tilt.toFixed(2)} ${CENTRE} ${CENTRE})`}
      >
        <circle cx={CENTRE} cy={CENTRE} r="46.08" className={disc} />
        <circle
          cx={CENTRE}
          cy={CENTRE}
          r="45.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.68"
        />
        <circle
          cx={CENTRE}
          cy={CENTRE}
          r="42.72"
          fill="none"
          stroke="currentColor"
          strokeWidth="0.58"
        />
        <circle
          cx={CENTRE}
          cy={CENTRE}
          r="31.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="0.77"
        />
        <rect
          x="9.6"
          y="46.56"
          width="2.88"
          height="2.88"
          fill="currentColor"
        />
        <rect
          x="83.52"
          y="46.56"
          width="2.88"
          height="2.88"
          fill="currentColor"
        />
        <Rosette />
        <circle
          cx={CENTRE}
          cy={CENTRE}
          r="17.76"
          stroke="currentColor"
          strokeWidth="0.77"
          className={disc}
        />
        <text textAnchor="middle" {...ring(rings.top, 92)}>
          <textPath href={`#${id}-top`} startOffset="50%">
            {rings.top.toUpperCase()}
          </textPath>
        </text>
        <text textAnchor="middle" {...ring(rings.bottom, 88)}>
          <textPath href={`#${id}-bottom`} startOffset="50%">
            {rings.bottom.toUpperCase()}
          </textPath>
        </text>
        <Mark stamp={stamp} disc={disc} />
        <text
          x={CENTRE}
          y="56.4"
          textAnchor="middle"
          fill="currentColor"
          fontSize="3.6"
          letterSpacing="0.38"
          className="font-mono font-medium"
        >
          {date.toUpperCase()}
        </text>
      </g>
    </svg>
  );
}
