/** The hatched tag on anything due, such as a card or a rank to recheck */
export function DueTag({ label = "DUE" }: { label?: string }) {
  return (
    <span className="flex w-fit items-center gap-1 border border-border px-1 font-mono text-tag uppercase">
      <span aria-hidden="true" className="hatch size-3" />
      {label}
    </span>
  );
}
