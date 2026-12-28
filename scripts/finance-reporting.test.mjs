import assert from "node:assert/strict";
import test from "node:test";
import { aggregateCurrencyTotals } from "../src/lib/finance/currency-totals.ts";

test("income and project expenses stay separated by valid currency", () => {
  assert.deepEqual(
    aggregateCurrencyTotals([
      { amount: "12.50", currency: "gbp" },
      { amount: 2.25, currency: "GBP" },
      { amount: "9", currency: "USD" },
      { amount: null, currency: "EUR" },
      { amount: "not-money", currency: "EUR" },
      { amount: 4, currency: "US" },
    ]),
    { GBP: 14.75, USD: 9 },
  );
});

test("missing project currency uses the application GBP default", () => {
  assert.deepEqual(aggregateCurrencyTotals([{ amount: "20", currency: null }]), {
    GBP: 20,
  });
});
