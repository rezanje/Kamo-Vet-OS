import { lineSubtotal, type CartLine } from "./pos-calc";
import { PosDecimal } from "./pos-money";

type GroupComponent = { item_type: string };
type CashierLine = CartLine & { nama: string; item_type?: string; faktor?: number; group_components?: GroupComponent[] | null };
type CostLayer = { qty_left: number; unit_cost: number };
type InventoryLine = { item_id: string; item_type?: string; qty: number; faktor?: number };
type StockCostLine = InventoryLine & { group_components?: { item_type: string; component_item_id: string; total_base_qty: number }[] };

/**
 * P03: barang yang dikunci harga minimumnya = Persediaan, atau paket Grup yang berisi
 * komponen Persediaan (dinilai terhadap jumlah HPP komponennya). Jasa tetap boleh gratis.
 */
export function isPriceFloorGoods(line: { item_type?: string; group_components?: GroupComponent[] | null }): boolean {
  return line.item_type === "Persediaan"
    || (line.item_type === "Grup" && (line.group_components ?? []).some(component => component.item_type === "Persediaan"));
}

export function cashierStockCostEvents(lines: StockCostLine[]) {
  const events: (InventoryLine & { item_type: "Persediaan"; pricedLineIndex: number | null; costLineIndex: number })[] = [];
  lines.forEach((line, index) => {
    if (line.item_type === "Persediaan" && line.item_id) events.push({ item_id: line.item_id, item_type: "Persediaan", qty: line.qty, faktor: line.faktor ?? 1, pricedLineIndex: index, costLineIndex: index });
    if (line.item_type === "Grup") for (const component of line.group_components ?? []) {
      if (component.item_type === "Persediaan") events.push({ item_id: component.component_item_id, item_type: "Persediaan", qty: component.total_base_qty, faktor: 1, pricedLineIndex: null, costLineIndex: index });
    }
  });
  return events;
}

/** Per cart line: its own FIFO cost, or the summed cost of a Grup's stock components; null when unknown. */
export function cashierLineCosts(lineCount: number, events: { costLineIndex: number }[], eventCosts: (number | null)[]): (number | null)[] {
  const sums: (InstanceType<typeof PosDecimal> | null | undefined)[] = Array.from({ length: lineCount }, () => undefined);
  events.forEach((event, index) => {
    const current = sums[event.costLineIndex];
    if (current === null) return;
    const cost = eventCosts[index];
    sums[event.costLineIndex] = cost == null || !Number.isFinite(cost) ? null : (current ?? new PosDecimal(0)).plus(cost);
  });
  return sums.map(sum => (sum == null ? null : sum.toNumber()));
}

/** Match the active FIFO take order; a known high cost safely covers shortages and zero-price layers. */
export function conservativeFifoCost(qtyBase: number, layers: CostLayer[], knownCost: number): number | null {
  if (!Number.isFinite(qtyBase) || qtyBase <= 0) return null;
  let remaining = new PosDecimal(qtyBase);
  let unpriced = new PosDecimal(0);
  let cost = new PosDecimal(0);
  for (const layer of layers) {
    if (remaining.lte(0)) break;
    if (!Number.isFinite(Number(layer.qty_left)) || !Number.isFinite(Number(layer.unit_cost)) || Number(layer.qty_left) < 0 || Number(layer.unit_cost) < 0) return null;
    const taken = PosDecimal.min(remaining, layer.qty_left);
    cost = cost.plus(taken.times(layer.unit_cost));
    if (Number(layer.unit_cost) === 0) unpriced = unpriced.plus(taken);
    remaining = remaining.minus(taken);
  }
  if (remaining.plus(unpriced).gt(0)) {
    if (!Number.isFinite(knownCost) || knownCost <= 0) return null;
    cost = cost.plus(remaining.plus(unpriced).times(knownCost));
  }
  return cost.toNumber();
}

/** Quote separate cart rows in posting order; the second row cannot reuse the first row's cheap layer. */
export function quoteCashierLineCosts(
  lines: InventoryLine[], layers: (CostLayer & { item_id: string })[], knownCosts: Map<string, number>,
): (number | null)[] {
  const queues = new Map<string, CostLayer[]>();
  for (const layer of layers) {
    const queue = queues.get(layer.item_id) ?? [];
    queue.push({ qty_left: Number(layer.qty_left), unit_cost: Number(layer.unit_cost) });
    queues.set(layer.item_id, queue);
  }
  return lines.map(line => {
    if (line.item_type !== "Persediaan" || !line.item_id) return null;
    const qtyBase = new PosDecimal(line.qty).times(line.faktor ?? 1).toNumber();
    const queue = queues.get(line.item_id) ?? [];
    const cost = conservativeFifoCost(qtyBase, queue, knownCosts.get(line.item_id) ?? 0);
    let remaining = qtyBase;
    for (const layer of queue) {
      const taken = Math.min(remaining, layer.qty_left);
      layer.qty_left -= taken;
      remaining -= taken;
      if (remaining <= 0) break;
    }
    return cost;
  });
}

/** The line redeemed by a grooming loyalty voucher (index in the priced lines) and the voucher amount on it. */
export type VoucherBaris = { index: number; potongan: number };

/**
 * `below_waived` is INFORMATION: a reward line of an Owner-approved promo sells below cost (allowed). `waived: true` on a `below` finding =
 * the line is waived but a receipt-level discount (voucher/points/total discount) pushed it under the after-promo price (refused).
 */
export type PriceFloorFinding = { index: number; nama: string; paket: boolean; kind: "zero" | "unknown" | "below" | "below_waived"; net: number; hpp: number | null; waived?: boolean };

/**
 * Every goods line whose net (after item and allocated basket discounts) is zero, of unknown cost, or below HPP.
 * `waived[i]` (promo_floor_waiver of the line): same floor as the DB P05_PROMO_WAIVER = least(hpp, price after the promo); net must stay > 0 and an unknown cost still refuses.
 * `voucherBaris` (grooming loyalty voucher): charged to the line it redeems, like the DB VOUCHER_GROOMING_BARIS; only the rest of the receipt-level reduction is shared pro rata.
 */
export function priceFloorFindings(lines: CashierLine[], netTotal: number, lineCosts: (number | null)[], waived: readonly boolean[] = [], voucherBaris: VoucherBaris | null = null): PriceFloorFinding[] {
  const lineNets = lines.map(lineSubtotal);
  if (voucherBaris && lineNets[voucherBaris.index] !== undefined && Number.isFinite(netTotal)) {
    const reduction = lineNets.reduce((sum, value) => sum.plus(value), new PosDecimal(0)).minus(netTotal);
    const amount = PosDecimal.max(0, PosDecimal.min(voucherBaris.potongan || 0, reduction, lineNets[voucherBaris.index]));
    lineNets[voucherBaris.index] = new PosDecimal(lineNets[voucherBaris.index]).minus(amount).toNumber();
  }
  const afterItems = lineNets.reduce((sum, value) => sum.plus(value), new PosDecimal(0));
  const findings: PriceFloorFinding[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!isPriceFloorGoods(line)) continue;
    const paket = line.item_type === "Grup";
    const nama = line.nama || (paket ? "Paket" : "Barang persediaan");
    const lineNet = new PosDecimal(lineNets[index]);
    const effectiveNet = afterItems.gt(0) && Number.isFinite(netTotal) ? lineNet.times(netTotal).div(afterItems) : new PosDecimal(0);
    const hpp = lineCosts[index] ?? null;
    if (!effectiveNet.isFinite() || effectiveNet.lte(0)) findings.push({ index, nama, paket, kind: "zero", net: 0, hpp });
    else if (hpp == null || !Number.isFinite(hpp) || hpp < 0) findings.push({ index, nama, paket, kind: "unknown", net: effectiveNet.toNumber(), hpp: null });
    else if (waived[index] === true && !paket && lineNet.lt(hpp)) {
      // relaxed floor = the after-promo price itself: only a receipt-level reduction can go below it
      if (effectiveNet.lt(lineNet)) findings.push({ index, nama, paket, kind: "below", net: effectiveNet.toNumber(), hpp, waived: true });
      else findings.push({ index, nama, paket, kind: "below_waived", net: effectiveNet.toNumber(), hpp });
    }
    else if (effectiveNet.lt(hpp)) findings.push({ index, nama, paket, kind: "below", net: effectiveNet.toNumber(), hpp });
  }
  return findings;
}

/** Total-level discounts, ordinary vouchers and points are allocated by each line's share after item discounts; a grooming loyalty voucher (`voucherBaris`) only reduces its own line. */
export function cashierPriceFloorIssue(lines: CashierLine[], netTotal: number, fifoLineCosts: (number | null)[], waived: readonly boolean[] = [], ownerBelowCost: readonly boolean[] = [], voucherBaris: VoucherBaris | null = null): string | null {
  if (!Number.isFinite(netTotal) || netTotal < 0 || fifoLineCosts.length !== lines.length) return "Harga neto atau HPP aktif tidak dapat diverifikasi.";
  // Jual di bawah modal (Owner/berizin, alasan terisi, barang Persediaan; cermin P06_OWNER_BELOW_COST di database): hanya temuan "di bawah HPP" baris itu
  // yang dilewati. Harga neto nol, HPP tak diketahui, paket Grup, dan baris promo-waiver tetap menolak.
  const lolos = (f: PriceFloorFinding) => f.kind === "below" && !f.paket && !f.waived && lines[f.index]?.item_type === "Persediaan" && ownerBelowCost[f.index] === true && waived[f.index] !== true;
  const finding = priceFloorFindings(lines, netTotal, fifoLineCosts, waived, voucherBaris).find((f) => f.kind !== "below_waived" && !lolos(f));
  if (!finding) return null;
  const { nama, paket, kind } = finding;
  if (finding.waived) return `Promo di bawah modal pada ${nama} tidak bisa digabung dengan voucher, poin, atau diskon total. Hapus potongan itu atau pilih Tanpa promo.`;
  if (kind === "zero") return paket
    ? `Harga neto paket ${nama} nol; paket berisi barang Persediaan ditolak.`
    : `Harga neto ${nama} nol; penjualan Persediaan ditolak.`;
  if (kind === "unknown") return `HPP aktif ${nama} belum dapat diverifikasi; penjualan ditolak.`;
  return paket
    ? `Harga neto paket ${nama} di bawah total HPP FIFO komponennya; penjualan ditolak.`
    : `Harga neto ${nama} di bawah batas aman HPP FIFO; penjualan ditolak.`;
}

/**
 * Pesan ramah untuk penolakan harga minimum dari database kasir petshop
 * (cashier_post_stock_atomic, P03). Pesan lain dikembalikan apa adanya.
 */
export function cashierPriceFloorDbMessage(message: string): string {
  const rules: [string, (name: string) => string][] = [
    ["Harga neto paket Grup di bawah total HPP FIFO komponen; penjualan ditolak:",
      name => `Harga neto paket ${name} di bawah total HPP FIFO komponennya. Naikkan harga atau kurangi diskon.`],
    ["Harga neto paket Grup nol; penjualan ditolak:",
      name => `Harga neto paket ${name} nol. Paket berisi barang tidak boleh gratis.`],
    ["Harga neto Persediaan di bawah HPP FIFO; penjualan ditolak:",
      name => `Harga neto ${name} di bawah HPP FIFO. Naikkan harga atau kurangi diskon.`],
    ["Harga neto Persediaan nol; penjualan ditolak:",
      name => `Harga neto ${name} nol. Barang tidak boleh dijual gratis (jasa tetap boleh).`],
  ];
  // P06: baris punya alasan obral tapi pemosting tidak berizin (nama baris membawa petunjuk dari database)
  if (message.includes("(jual di bawah modal ditolak: hanya Owner")) {
    return "Jual di bawah modal hanya untuk Owner atau peran yang diberi izin. Hapus centang \"Jual di bawah modal\" atau minta Owner mengaktifkannya di Pengaturan > Akses Grup.";
  }
  // P05 waiver hint appended by cashier_post_stock_atomic to the name of a below-HPP promo line
  const waiverAt = message.indexOf("Harga neto Persediaan di bawah HPP FIFO; penjualan ditolak:");
  if (waiverAt >= 0 && message.includes("(baris promo di bawah HPP:")) {
    const afterPrefix = message.slice(waiverAt + "Harga neto Persediaan di bawah HPP FIFO; penjualan ditolak:".length).trim();
    const nama = afterPrefix.slice(0, afterPrefix.indexOf("(baris promo di bawah HPP:")).trim().slice(0, 120) || "barang";
    return `Promo di bawah modal pada ${nama} tidak bisa digabung dengan voucher, poin, diskon total, atau pembulatan ke bawah. Hapus potongan itu atau pilih Tanpa promo.`;
  }
  for (const [prefix, text] of rules) {
    const at = message.indexOf(prefix);
    if (at < 0) continue;
    const name = message.slice(at + prefix.length).trim().split(/[\r\n]/)[0].slice(0, 120);
    return text(name || "barang");
  }
  return message;
}
