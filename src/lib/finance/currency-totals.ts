export type CurrencyAmount = {
  amount: number | string | null | undefined;
  currency: string | null | undefined;
};

export function aggregateCurrencyTotals(
  entries: readonly CurrencyAmount[],
): Record<string, number> {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    if (entry.amount === null || entry.amount === undefined || entry.amount === "") {
      continue;
    }
    const amount = Number(entry.amount);
    const currency = entry.currency?.trim().toUpperCase() || "GBP";
    if (!Number.isFinite(amount) || !/^[A-Z]{3}$/.test(currency)) continue;
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  return Object.fromEntries([...totals.entries()].sort(([left], [right]) => left.localeCompare(right)));
}
