/** The hatched tag on anything due */
export function DueTag() {
  return (
    <span className="flex items-center gap-1 border border-border px-1 font-mono text-tag">
      <span aria-hidden="true" className="hatch size-3" />
      DUE
    </span>
  );
}
