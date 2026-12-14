export type Numeric = number | string | null;
export type InventoryMethod = "fifo" | "moving_average";
export type Balance = { warehouseId: string; itemId: string; qty: Numeric; averageCost?: Numeric };
export type CostLayer = { warehouseId: string; itemId: string; qtyLeft: Numeric; unitCost: Numeric };
export type InventoryValue = {
  warehouseId: string; itemId: string; stockQty: number | null; layerQty: number;
  difference: number | null; unpricedQty: number; pricedValue: number;
  value: number | null; averageCost: number | null; flags: string[];
};
export type CompoundLine = { id: string; recipeId: string | null; qty: Numeric; price: Numeric; discountPercent: Numeric; hpp: Numeric };
export type CompoundValue<T extends CompoundLine = CompoundLine> = T & { revenue: number; cost: number | null; grossProfit: number | null; margin: number | null };
const numeric = (value: Numeric): number | null => value !== null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
const money = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

export function valueInventory(balances: Balance[], layers: CostLayer[], method: InventoryMethod = "fifo"): InventoryValue[] {
  const groups = new Map<string, InventoryValue>();
  const group = (warehouseId: string, itemId: string) => {
    const key = `${warehouseId}:${itemId}`;
    if (!groups.has(key)) groups.set(key, { warehouseId, itemId, stockQty: null, layerQty: 0,
      difference: null, unpricedQty: 0, pricedValue: 0, value: null, averageCost: null, flags: [] });
    return groups.get(key)!;
  };
  for (const balance of balances) {
    const row = group(balance.warehouseId, balance.itemId);
    row.stockQty = numeric(balance.qty);
    if (method === "moving_average") {
      const average = numeric(balance.averageCost ?? null);
      row.averageCost = average !== null && average > 0 ? average : null;
    }
    if (row.stockQty === null) row.flags.push("Qty stok tidak valid");
  }
  for (const layer of layers) {
    const qty = numeric(layer.qtyLeft);
    if (qty === 0) continue;
    const row = group(layer.warehouseId, layer.itemId);
    if (qty === null || qty < 0) { row.flags.push("Qty lapisan tidak valid"); continue; }
    row.layerQty += qty;
    const cost = numeric(layer.unitCost);
    if (cost === null || cost <= 0 || !Number.isFinite(qty * cost) || !Number.isFinite(row.pricedValue + qty * cost)) row.unpricedQty += qty;
    else row.pricedValue += qty * cost;
  }
  return [...groups.values()].map(row => {
    if (row.stockQty === null) row.flags.push("Saldo stok tidak tersedia");
    else {
      row.difference = row.stockQty - row.layerQty;
      const precision = Number.EPSILON * Math.max(1,Math.abs(row.stockQty),Math.abs(row.layerQty)) * 8;
      if (Math.abs(row.difference) <= precision) row.difference = 0;
      if (row.difference !== 0) row.flags.push("Selisih stok/lapisan");
      if (row.stockQty < 0) row.flags.push("Stok negatif");
    }
    if (method === "moving_average") {
      const value = row.stockQty === 0 ? 0 : row.stockQty !== null && row.averageCost !== null ? row.stockQty * row.averageCost : null;
      row.value = value !== null && Number.isFinite(value) ? value : null;
      row.pricedValue = row.value ?? 0;
      row.unpricedQty = row.value === null ? Math.abs(row.stockQty ?? 0) : 0;
      if (row.value === null) row.flags.push("HPP rata-rata belum tersedia");
    } else if (row.flags.length === 0 && row.unpricedQty === 0) {
      row.value = row.pricedValue;
      row.averageCost = row.layerQty > 0 ? row.value / row.layerQty : null;
    }
    if (method === "fifo" && row.unpricedQty > 0) row.flags.push("HPP lapisan belum tersedia");
    row.flags = [...new Set(row.flags)];
    return row;
  });
}

export function compoundSales<T extends CompoundLine>(lines: T[]): CompoundValue<T>[] {
  return lines.filter(line => line.recipeId !== null).map(line => {
    const qty = numeric(line.qty), price = numeric(line.price), discount = numeric(line.discountPercent);
    if (qty === null || qty <= 0 || price === null || price < 0 || discount === null) {
      throw new Error("Nilai baris racikan tidak valid; laporan tidak dapat dihitung lengkap.");
    }
    const revenue = money(qty * price * (1 - Math.min(100, Math.max(0, discount)) / 100));
    if (!Number.isFinite(revenue)) throw new Error("Nilai baris racikan tidak valid; laporan tidak dapat dihitung lengkap.");
    const hpp = numeric(line.hpp);
    const cost = hpp !== null && hpp > 0 ? hpp : null;
    const grossProfit = cost === null ? null : money(revenue - cost);
    return { ...line, revenue, cost, grossProfit, margin: grossProfit !== null && revenue > 0 ? grossProfit / revenue * 100 : null };
  });
}

export function compoundSummary(rows: CompoundValue[]) {
  const covered = rows.filter(row => row.cost !== null);
  const revenue = money(rows.reduce((sum, row) => sum + row.revenue, 0));
  const coveredRevenue = money(covered.reduce((sum, row) => sum + row.revenue, 0));
  const cost = covered.length ? money(covered.reduce((sum, row) => sum + row.cost!, 0)) : null;
  const grossProfit = cost === null ? null : money(coveredRevenue - cost);
  return { revenue, coveredRevenue, cost, grossProfit,
    margin: grossProfit !== null && coveredRevenue > 0 ? grossProfit / coveredRevenue * 100 : null,
    missingCost: rows.length - covered.length, qty: rows.reduce((sum, row) => sum + Number(row.qty), 0) };
}

export function validReportDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function paginateReport<T>(rows: T[], input?: string): { rows: T[]; page: number; pages: number } {
  const requested = Number(input);
  const pages = Math.max(1, Math.ceil(rows.length / 100));
  const page = Math.min(pages, Number.isSafeInteger(requested) && requested > 0 ? requested : 1);
  return { rows: rows.slice((page - 1) * 100, page * 100), page, pages };
}

/** Satu mutasi kartu stok (stock_moves): qty + masuk / − keluar dalam satuan dasar, unit_cost = HPP per satuan saat mutasi. */
export type StockMove = { warehouseId: string; itemId: string; qty: Numeric; unitCost: Numeric };
export const FLAG_NILAI_NEGATIF = "Nilai per tanggal negatif — periksa kartu stok";
export const FLAG_MUTASI_TIDAK_SAH = "Mutasi kartu stok tidak sah";

/**
 * Nilai persediaan per tanggal lampau (permintaan Aldi, 14 Des 2026): posisi hari ini dikurangi
 * seluruh mutasi kartu stok SETELAH tanggal itu. Qty = qty hari ini − Σqty; nilai = nilai hari ini − Σ(qty × HPP mutasi).
 * Baris yang qty dan nilainya nol pada tanggal itu dibuang; barang yang hari ini sudah habis tetapi
 * masih ada pada tanggal itu ikut muncul. Hasilnya taksiran dari kartu stok, bukan snapshot tutup buku.
 */
export function rollbackInventory(current: InventoryValue[], moves: StockMove[]): InventoryValue[] {
  const net = new Map<string, { warehouseId: string; itemId: string; qty: number; value: number; invalid: boolean }>();
  for (const move of moves) {
    const key = `${move.warehouseId}:${move.itemId}`;
    if (!net.has(key)) net.set(key, { warehouseId: move.warehouseId, itemId: move.itemId, qty: 0, value: 0, invalid: false });
    const row = net.get(key)!;
    const qty = numeric(move.qty), cost = numeric(move.unitCost);
    if (qty === null || cost === null || !Number.isFinite(qty * cost)) { row.invalid = true; continue; }
    row.qty += qty;
    row.value += qty * cost;
  }
  const keys = new Set([...current.map(row => `${row.warehouseId}:${row.itemId}`), ...net.keys()]);
  const byKey = new Map(current.map(row => [`${row.warehouseId}:${row.itemId}`, row]));
  const zero = (warehouseId: string, itemId: string): InventoryValue => ({ warehouseId, itemId, stockQty: 0, layerQty: 0,
    difference: 0, unpricedQty: 0, pricedValue: 0, value: 0, averageCost: null, flags: [] });
  const tolerance = (n: number) => Number.EPSILON * Math.max(1, Math.abs(n)) * 64;
  const result: InventoryValue[] = [];
  for (const key of keys) {
    const delta = net.get(key);
    const [warehouseId, itemId] = key.split(":");
    const base = byKey.get(key) ?? zero(warehouseId, itemId);
    const flags = base.flags.filter(flag => flag !== "Stok negatif" && flag !== FLAG_NILAI_NEGATIF);
    let qty = base.stockQty === null ? null : base.stockQty - (delta?.qty ?? 0);
    let layerQty = base.layerQty - (delta?.qty ?? 0);
    let pricedValue = base.pricedValue - (delta?.value ?? 0);
    if (qty !== null && Math.abs(qty) <= tolerance(base.stockQty ?? 0)) qty = 0;
    if (Math.abs(layerQty) <= tolerance(base.layerQty)) layerQty = 0;
    pricedValue = Math.round((pricedValue + Number.EPSILON) * 100) / 100;
    if (Object.is(pricedValue, -0)) pricedValue = 0;
    if (delta?.invalid) flags.push(FLAG_MUTASI_TIDAK_SAH);
    const value = base.value === null || delta?.invalid ? null : pricedValue;
    if (qty !== null && qty < 0) flags.push("Stok negatif");
    if (pricedValue < 0) flags.push(FLAG_NILAI_NEGATIF);
    // Kosong pada tanggal itu (qty dan nilai nol, mutasi sah) → tidak ditampilkan.
    if (qty === 0 && pricedValue === 0 && !delta?.invalid) continue;
    const qtyDasar = qty ?? layerQty;
    result.push({ ...base, stockQty: qty, layerQty, pricedValue, value,
      averageCost: value !== null && qtyDasar > 0 ? value / qtyDasar : null, flags: [...new Set(flags)] });
  }
  return result;
}
