export function shareBill(orders: number[], total: number): number[] {
  const ordered = orders.reduce((sum, order) => sum + order, 0);
  // Whole numbers, so equal remainders always compare as equal
  const remainders = orders.map((order) => (total * order) % ordered);
  const shares = orders.map(
    (order, i) => (total * order - remainders[i]) / ordered,
  );
  const leftover = total - shares.reduce((sum, share) => sum + share, 0);
  const byRemainder = orders
    .map((_, i) => i)
    .sort((x, y) => remainders[y] - remainders[x] || x - y);
  for (const i of byRemainder.slice(0, leftover)) shares[i] += 1;
  return shares;
}
