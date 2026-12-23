export const hasOutstandingBalance = (balances: { amount: bigint }[]) =>
  balances.some((balance) => 0n !== balance.amount);

/** Splits entries into those with an open balance and those that are settled, keeping order. */
export const partitionBySettled = <T>(
  items: T[],
  getBalances: (item: T) => { amount: bigint }[],
): { outstanding: T[]; settled: T[] } => ({
  outstanding: items.filter((item) => hasOutstandingBalance(getBalances(item))),
  settled: items.filter((item) => !hasOutstandingBalance(getBalances(item))),
});
