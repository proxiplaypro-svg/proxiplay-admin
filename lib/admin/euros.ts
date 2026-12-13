/** Euros as typed ("11,90", "11.90", "100"), 0 when empty; null when it is not an amount with at most two decimals. */
export function parseEuros(typed: string): number | null {
  const amount = typed.replace(/[\s€]/g, "").replace(",", ".");
  if (!amount) return 0;
  return /^\d+(\.\d{1,2})?$/.test(amount) ? Number(amount) : null;
}

export function formatEuros(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(".", ",");
}
