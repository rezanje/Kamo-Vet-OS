// Pencocokan baris berkas pencairan Shopee ke order di sistem — murni (tanpa database), supaya mudah diuji.
// Potongan yang DIBUKUKAN = total order − dana diterima (diturunkan; sama dengan yang dihitung database).
// Biaya di berkas hanya ditampilkan sebagai pembanding.
import type { BarisPencairan } from "./shopee-pencairan";

export type SaleRef = {
  id: string; external_ref: string | null; no_struk: string | null; total: number; branch_id: string | null; branch_name: string;
  marketplace_status: string | null; voided_at: string | null; disbursed_at: string | null; created_at: string;
};
export type ItemPratinjau = {
  baris: number; orderNo: string; tanggalDana: string | null; dana: number; totalOrder: number | null; potongan: number | null; potonganFile: number | null;
  noStruk: string | null; toko: string | null; dilepasSistem: string | null; alasan: string | null;
};
export type BarisKirim = { order_ref: string; dana: number; potongan: number };
export type BatchPencairan = {
  key: string; branchId: string; branchName: string; tanggal: string; lines: BarisKirim[];
  /** Jumlah dana SEMUA baris batch ini = nilai yang harus sama dengan mutasi bank (aturan blokir database). */
  danaBank: number;
  jumlahCocok: number; danaCocok: number; potonganCocok: number;
  /** Dana baris batch ini yang TIDAK akan dibukukan (anomali / tidak ada di sistem / sudah cair): perlu dicocokkan manual. */
  danaDikecualikan: number;
  bolehKonfirmasi: boolean; alasanBlok: string | null;
};
export type PratinjauPencairan = {
  kelompok: { cocok: ItemPratinjau[]; sudahCair: ItemPratinjau[]; tidakAda: ItemPratinjau[]; anomali: ItemPratinjau[] };
  batch: BatchPencairan[];
  perToko: { toko: string; jumlah: number; dana: number }[];
  perTanggal: { tanggal: string; jumlah: number; dana: number }[];
  gandaDiBerkas: string[];
  orderSistemTidakDiBerkas: number;
  bolehKonfirmasi: boolean;
};

const bulat = (n: number) => Math.round(n * 100) / 100;
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
/** Batas baris per panggilan RPC online_disburse_import (database menolak > 1000). */
export const MAKS_BARIS_RPC = 1000;

export function cocokkanPencairan({ baris, sales, belumCair, hariIni }: { baris: BarisPencairan[]; sales: SaleRef[]; belumCair: SaleRef[]; hariIni: string }): PratinjauPencairan {
  const peta = new Map<string, SaleRef[]>();
  for (const x of sales) if (x.external_ref) peta.set(x.external_ref, [...(peta.get(x.external_ref) ?? []), x]);
  const hitung = new Map<string, number>();
  for (const r of baris) hitung.set(r.orderNo, (hitung.get(r.orderNo) ?? 0) + 1);
  const gandaDiBerkas = [...hitung].filter(([, n]) => n > 1).map(([k]) => k);

  type Kategori = keyof PratinjauPencairan["kelompok"];
  const kelompok: PratinjauPencairan["kelompok"] = { cocok: [], sudahCair: [], tidakAda: [], anomali: [] };
  const sale = new Map<ItemPratinjau, SaleRef | null>();
  const nilaiBeda = new Set<string>();
  const tambah = (k: Kategori, r: BarisPencairan, s: SaleRef | null, alasan: string | null) => {
    const item: ItemPratinjau = {
      baris: r.baris, orderNo: r.orderNo, tanggalDana: r.tanggalDana, dana: r.dana, totalOrder: s ? Number(s.total) : r.totalOrderFile,
      potongan: s ? bulat(Number(s.total) - r.dana) : r.potonganFile, potonganFile: r.potonganFile, noStruk: s?.no_struk ?? null,
      toko: s?.branch_name ?? null, dilepasSistem: s?.disbursed_at ?? null, alasan,
    };
    kelompok[k].push(item); sale.set(item, s);
  };

  for (const r of baris) {
    const cocokSales = peta.get(r.orderNo) ?? [];
    const aktif = cocokSales.filter(x => !x.voided_at);
    const s = aktif.length === 1 ? aktif[0] : cocokSales.length === 1 ? cocokSales[0] : null;
    if (r.galat) { tambah("anomali", r, s, `Baris berkas bermasalah: ${r.galat}`); continue; }
    if (hitung.get(r.orderNo)! > 1) { tambah("sudahCair", r, s, "Nomor pesanan ganda di berkas — perbaiki berkasnya dulu."); continue; }
    if (cocokSales.length === 0) { tambah("tidakAda", r, null, "Ada di Shopee, tidak ada di sistem — impor pesanannya dulu."); continue; }
    if (aktif.length > 1) { tambah("anomali", r, null, "Nomor pesanan ganda di sistem (lebih dari satu order aktif)."); continue; }
    if (aktif.length === 0) { tambah("anomali", r, cocokSales[0], "Order sudah dibatalkan di sistem."); continue; }
    const a = aktif[0];
    if (a.marketplace_status !== "piutang") { tambah("sudahCair", r, a, "Sudah cair / sudah lunas di sistem — tidak dibukukan lagi."); continue; }
    if (r.totalOrderFile !== null && Math.abs(r.totalOrderFile - Number(a.total)) > 1) {
      tambah("anomali", r, a, `Nilai beda: Harga Produk di berkas ${rp(r.totalOrderFile)} ≠ total order di sistem ${rp(Number(a.total))}.`); nilaiBeda.add(r.orderNo); continue;
    }
    if (r.dana <= 0) { tambah("anomali", r, a, r.dana === 0 ? "Dana nol." : "Dana negatif."); continue; }
    if (r.dana > Number(a.total)) { tambah("anomali", r, a, "Dana melebihi total order."); continue; }
    tambah("cocok", r, a, null);
  }

  // Toko yang tersentuh berkas; baris "tidak ada di sistem" hanya bisa ditempelkan bila toko-nya jelas (hanya satu).
  const tokoSet = new Map<string, string>();
  for (const [, s] of sale) if (s?.branch_id) tokoSet.set(s.branch_id, s.branch_name);
  const tokoTunggal = tokoSet.size === 1 ? [...tokoSet][0] : null;

  const totalFile = new Map(baris.map(r => [r.orderNo, r.totalOrderFile] as const));
  const fileTotal = (o: string) => totalFile.get(o) ?? 0;
  const batchMap = new Map<string, BatchPencairan>();
  const semuaItem: { item: ItemPratinjau; kat: Kategori }[] = (Object.keys(kelompok) as Kategori[]).flatMap(kat => kelompok[kat].map(item => ({ item, kat })));
  semuaItem.sort((x, y) => x.item.baris - y.item.baris);
  for (const { item, kat } of semuaItem) {
    if (!item.tanggalDana) continue;
    if (hitung.get(item.orderNo)! > 1) continue; // ganda: tidak dikirim (database menolak nomor ganda)
    const s = sale.get(item) ?? null;
    let branchId: string | null = s?.branch_id ?? null, branchName = s?.branch_name ?? "";
    if (!branchId && kat === "tidakAda" && tokoTunggal) { branchId = tokoTunggal[0]; branchName = tokoTunggal[1]; }
    if (!branchId) continue;
    if (item.alasan && kat === "anomali" && item.alasan.startsWith("Baris berkas bermasalah")) continue; // tak terbaca: tidak dikirim
    const key = `${branchId}|${item.tanggalDana}`;
    let bt = batchMap.get(key);
    if (!bt) { bt = { key, branchId, branchName, tanggal: item.tanggalDana, lines: [], danaBank: 0, jumlahCocok: 0, danaCocok: 0, potonganCocok: 0, danaDikecualikan: 0, bolehKonfirmasi: false, alasanBlok: null }; batchMap.set(key, bt); }
    // "Nilai beda": potongan dihitung dari Harga Produk berkas, sehingga database menolak baris ini (total_tidak_cocok) dan tidak membukukannya.
    const potongan = nilaiBeda.has(item.orderNo) && item.totalOrder !== null && s ? bulat(fileTotal(item.orderNo) - item.dana)
      : s ? bulat(Number(s.total) - item.dana) : (item.potonganFile ?? 0);
    bt.lines.push({ order_ref: item.orderNo, dana: item.dana, potongan });
    bt.danaBank = bulat(bt.danaBank + item.dana);
    if (kat === "cocok") { bt.jumlahCocok++; bt.danaCocok = bulat(bt.danaCocok + item.dana); bt.potonganCocok = bulat(bt.potonganCocok + potongan); }
    else bt.danaDikecualikan = bulat(bt.danaDikecualikan + item.dana);
  }
  const batch = [...batchMap.values()].sort((a, b) => a.branchName.localeCompare(b.branchName) || a.tanggal.localeCompare(b.tanggal));
  for (const bt of batch) {
    bt.alasanBlok = gandaDiBerkas.length ? "Berkas memuat nomor pesanan ganda — perbaiki berkasnya dulu."
      : bt.tanggal > hariIni ? "Tanggal dana di masa depan — tidak bisa dibukukan."
      : bt.jumlahCocok === 0 ? "Tidak ada order yang bisa dibukukan di kelompok ini."
      : null; // > 1000 baris: dipecah deterministik saat konfirmasi (bagiBatchRpc)
    bt.bolehKonfirmasi = bt.alasanBlok === null;
  }

  const perTokoMap = new Map<string, { jumlah: number; dana: number }>();
  const perTanggalMap = new Map<string, { jumlah: number; dana: number }>();
  for (const { item } of semuaItem) {
    if (item.toko) { const v = perTokoMap.get(item.toko) ?? { jumlah: 0, dana: 0 }; v.jumlah++; v.dana = bulat(v.dana + item.dana); perTokoMap.set(item.toko, v); }
    if (item.tanggalDana) { const v = perTanggalMap.get(item.tanggalDana) ?? { jumlah: 0, dana: 0 }; v.jumlah++; v.dana = bulat(v.dana + item.dana); perTanggalMap.set(item.tanggalDana, v); }
  }
  const refsBerkas = new Set(baris.map(r => r.orderNo));
  const belumDiBerkas = new Set(belumCair.filter(x => x.external_ref && !refsBerkas.has(x.external_ref)).map(x => x.id));

  return {
    kelompok, batch,
    perToko: [...perTokoMap].map(([toko, v]) => ({ toko, ...v })).sort((a, b) => a.toko.localeCompare(b.toko)),
    perTanggal: [...perTanggalMap].map(([tanggal, v]) => ({ tanggal, ...v })).sort((a, b) => a.tanggal.localeCompare(b.tanggal)),
    gandaDiBerkas, orderSistemTidakDiBerkas: belumDiBerkas.size,
    bolehKonfirmasi: batch.some(x => x.bolehKonfirmasi),
  };
}

/**
 * Pecah baris satu kelompok (toko + tanggal) menjadi potongan <= 1000 baris untuk RPC. Urutan deterministik (nomor pesanan),
 * kunci idempotensi per potongan = sha256(hashBerkas:i/n) lewat `kunci`; satu potongan => hash berkas apa adanya (perilaku lama).
 * Dana masuk tiap potongan = jumlah dana barisnya (database mewajibkan sama); total semua potongan harus = mutasi bank (diperiksa pemanggil).
 */
export function bagiBatchRpc(lines: BarisKirim[], hashBerkas: string, kunci: (s: string) => string, maks = MAKS_BARIS_RPC): { lines: BarisKirim[]; hash: string; danaMasuk: number; ke: number; dari: number }[] {
  const urut = [...lines].sort((a, b) => (a.order_ref < b.order_ref ? -1 : a.order_ref > b.order_ref ? 1 : 0));
  const n = Math.max(1, Math.ceil(urut.length / maks));
  if (n === 1) return [{ lines: urut, hash: hashBerkas, danaMasuk: urut.reduce((a, l) => bulat(a + l.dana), 0), ke: 1, dari: 1 }];
  return Array.from({ length: n }, (_, i) => {
    const bagian = urut.slice(i * maks, (i + 1) * maks);
    return { lines: bagian, hash: kunci(`${hashBerkas}:${i + 1}/${n}`), danaMasuk: bagian.reduce((a, l) => bulat(a + l.dana), 0), ke: i + 1, dari: n };
  });
}
