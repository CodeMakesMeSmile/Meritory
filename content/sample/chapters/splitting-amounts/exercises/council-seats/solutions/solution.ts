export function assignSeats(members: number[], seats: number): number[] {
  const students = members.reduce((sum, size) => sum + size, 0);
  // Whole numbers, so equal remainders always compare as equal
  const remainders = members.map((size) => (seats * size) % students);
  const counts = members.map(
    (size, i) => (seats * size - remainders[i]) / students,
  );
  const leftover = seats - counts.reduce((sum, count) => sum + count, 0);
  const byRemainder = members
    .map((_, i) => i)
    .sort((x, y) => remainders[y] - remainders[x] || x - y);
  for (const i of byRemainder.slice(0, leftover)) counts[i] += 1;
  return counts;
}
