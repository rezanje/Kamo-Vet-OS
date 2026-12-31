export type QuantityPoolRule = {
  version: 1;
  unit: "PCS";
  normal_price: number;
  tiers: { qty: number; total: number }[];
};

// The only two reviewed tier shapes: the 2026 campaign (6 + 2 PCS) and its 2 PCS-only continuation from 1 Jan 2027.
// Keep in step with promos_discount_mode_valid and quantity_pool_finalize_guard (migration 20261231800000).
const REVIEWED_TIERS: readonly (readonly (readonly [qty: number, total: number])[])[] = [
  [[6, 110000], [2, 38000]],
  [[2, 38000]],
];

/** Strict JSON reader: absent/partial/new-version rules never become legacy money. */
export function parseQuantityPoolRule(value: unknown): QuantityPoolRule | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  // V1 is deliberately the reviewed Bolt/CatChoize contract, not a general
  // greedy-pricing language. Match the DB's exact JSON shape (key order aside).
  if (Object.keys(r).length !== 4 || r.version !== 1 || r.unit !== "PCS" || r.normal_price !== 20000 ||
    !Array.isArray(r.tiers)) return null;
  const given: unknown[] = r.tiers;
  const shape = REVIEWED_TIERS.find(tiers => tiers.length === given.length && tiers.every(([qty, total], index) => {
    const value = given[index];
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const t = value as Record<string, unknown>;
    return Object.keys(t).length === 2 && t.qty === qty && t.total === total;
  }));
  return shape ? {version: 1, unit: "PCS", normal_price: 20000, tiers: shape.map(([qty, total]) => ({qty, total}))} : null;
}

/** Allocation keys are source-row identities, never product/SKU identities. */
export function allocateQuantityPool(rule: QuantityPoolRule, lines: { id: string; qty: number }[]): Record<string, number> {
  if (!parseQuantityPoolRule(rule) || lines.some(line => !line.id || !Number.isSafeInteger(line.qty) || line.qty <= 0) ||
    new Set(lines.map(line => line.id)).size !== lines.length) throw new Error("Aturan atau baris quantity pool tidak valid");
  const qty = lines.reduce((sum, line) => sum + line.qty, 0);
  if (!Number.isSafeInteger(qty * rule.normal_price)) throw new Error("Nilai quantity pool melebihi batas aman");
  if (qty <= 0) return {};
  let remaining = qty, discount = 0;
  for (const tier of [...rule.tiers].sort((a, b) => b.qty - a.qty)) {
    const count = Math.floor(remaining / tier.qty);
    discount += count * (rule.normal_price * tier.qty - tier.total);
    remaining -= count * tier.qty;
  }
  // Integer products avoid floating-point ties/rounding. Persisted source input
  // position is the tie breaker; never sort by SKU, UUID or synthetic row name.
  const parts = lines.map((line, index) => {
    const product = BigInt(discount) * BigInt(line.qty);
    return {id: line.id, index, amount: Number(product / BigInt(qty)), remainder: product % BigInt(qty)};
  });
  const left = discount - parts.reduce((sum, part) => sum + part.amount, 0);
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder
    ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < left; i++) ranked[i].amount++;
  return Object.fromEntries(parts.map(part => [part.id, part.amount]));
}
