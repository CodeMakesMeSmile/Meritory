/** One row of a CSV file, with the line it starts on */
export type CsvRow = { line: number; cells: string[] };

/**
 * Splits CSV text into rows, with quoted cells as spreadsheets write them.
 * Returns null when a quote is never closed.
 */
export function parseCsv(text: string): CsvRow[] | null {
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;

  const endRow = () => {
    cells.push(cell);
    // A blank line is no row
    if (cells.length > 1 || cell !== "") rows.push({ line: startLine, cells });
    cells = [];
    cell = "";
  };

  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  for (let at = 0; at < input.length; at += 1) {
    const char = input[at];
    if (char === "\n") line += 1;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else if (char === "\n") {
      endRow();
      startLine = line;
    } else if (char !== "\r") {
      cell += char;
    }
  }
  if (quoted) return null;
  endRow();
  return rows;
}
