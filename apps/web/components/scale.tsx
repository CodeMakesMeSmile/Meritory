const QUARTERS = ["25%", "50%", "75%"];

/**
 * A share drawn as a filled bar with a tick at each quarter, for beside its
 * number. Sized by attributes, since the content policy blocks inline styles.
 */
export function Scale({ percent }: { percent: number }) {
  const filled = Math.max(0, Math.min(percent, 100));
  return (
    <svg aria-hidden="true" className="block h-2.5 w-full">
      <rect width="100%" height="6" className="fill-track" />
      <rect width={`${filled}%`} height="6" className="fill-accent" />
      {QUARTERS.map((place) => (
        <rect
          key={place}
          x={place}
          y="6"
          width="3"
          height="4"
          className="fill-accent"
        />
      ))}
    </svg>
  );
}
