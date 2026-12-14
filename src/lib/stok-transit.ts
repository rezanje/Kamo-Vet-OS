// Logika murni laporan Stok Transit — dites di __tests__/stok-transit.test.ts
//
// "Transit" = barang yang SUDAH keluar dari gudang asal tetapi BELUM masuk gudang tujuan. Ada dua jalur
// di aplikasi, dan keduanya menaruh stok di gudang TRANSIT yang sama:
//   1. Pemindahan Barang  : dokumen "Kirim Barang" berstatus "Sedang dikirim" / "Diterima Sebagian".
//                           Sisa transit per barang = qty dikirim - jumlah semua dokumen "Terima Barang" (sama persis
//                           dengan RPC post_stock_transfer_atomic dan layar detail dokumen).
//   2. Permintaan Barang  : status "Dikirim" (RPC ship_stock_request_atomic memindahkan stok ke TRANSIT). Penerimaannya
//                           sekali jadi (status "Selesai"; sisa yang tidak diterima langsung dikembalikan ke gudang
//                           pengirim), jadi selama masih "Dikirim" seluruh qty dikirim masih di transit.
//
// Nilai = sisa x HPP saat dikirim. HPP itu dibaca dari lapis biaya yang tercatat di gudang TRANSIT saat dokumen
// dikirim (qty_in x unit_cost, rata-rata tertimbang per barang per dokumen). Lapis transit dipakai bergantian
// (FIFO per barang) oleh semua dokumen, jadi sisa lapis tidak bisa dipakai per dokumen; harga saat KIRIM-lah yang
// tetap dan dapat ditelusuri. Barang tanpa lapis biaya tidak diberi nilai karangan: nilainya kosong dan dihitung.

import { sisaTransit } from "./pemindahan";
import { PERAN_STOK } from "./stok-analisis";

export const HALAMAN_TRANSIT = "/laporan/stok-slow-moving/transit";
/** Sama dengan laporan stok lain (Slow Moving / Harus Order): peran pengelola + sub-menu diizinkan Akses Grup. */
export const PERAN_TRANSIT = PERAN_STOK;

export const STATUS_PEMINDAHAN = ["Sedang dikirim", "Diterima Sebagian"] as const;
export const STATUS_PERMINTAAN = "Dikirim" as const;
export const SUMBER_LAPIS = { pemindahan: "transfer", permintaan: "kirim-permintaan" } as const;

const MS_JAM = 3_600_000;
export const BATAS_KUNING_JAM = 24; // lebih dari 1 hari
export const BATAS_MERAH_JAM = 72; // lebih dari 3 hari

export type Bucket = "baru" | "lewat1" | "lewat3";
export type Jenis = "pemindahan" | "permintaan";

const angka = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
/** Membuang debu floating-point (0.1 + 0.2) tanpa mengubah angka sah sampai 6 desimal. */
const bulat = (n: number): number => Math.round(n * 1e6) / 1e6;
const satu = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** Jam sejak dikirim. Waktu kosong/tidak terbaca/di masa depan = 0 (tidak pernah negatif atau NaN). */
export function umurJam(dikirimPada: string | null | undefined, sekarang: Date): number {
  const t = dikirimPada ? new Date(dikirimPada).getTime() : NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, (sekarang.getTime() - t) / MS_JAM);
}
/** Hari penuh (24 jam) sejak dikirim. */
export function umurHari(dikirimPada: string | null | undefined, sekarang: Date): number {
  return Math.floor(umurJam(dikirimPada, sekarang) / 24 + 1e-9);
}
/** Kuning = LEBIH dari 1 hari, merah = LEBIH dari 3 hari (tepat 24/72 jam belum dihitung). */
export function bucketUmur(dikirimPada: string | null | undefined, sekarang: Date): Bucket {
  const j = umurJam(dikirimPada, sekarang);
  return j > BATAS_MERAH_JAM ? "lewat3" : j > BATAS_KUNING_JAM ? "lewat1" : "baru";
}

// ---- bentuk baris database (kolom nyata; relasi to-one bisa objek atau larik) ----
type Rel<T> = T | T[] | null;
export type GudangDb = { id: string; code: string; name: string; branch_id: string | null; branches: Rel<{ id: string; name: string }> };
type BarangDb = { id: string; code: string; name: string; unit: string | null };
export type DokPemindahan = {
  id: string; no_pemindahan: string; tanggal: string; created_at: string; status: string | null; keterangan: string | null;
  from: Rel<GudangDb>; to: Rel<GudangDb>; pembuat: Rel<{ full_name: string | null }>;
  stock_transfer_items: { item_id: string; qty: number | string; selected_qty?: number | string | null; satuan?: string | null; faktor?: number | string | null; items: Rel<BarangDb> }[] | null;
};
export type TerimaPemindahan = { id: string; source_transfer_id: string | null; stock_transfer_items: { item_id: string; qty: number | string }[] | null };
export type DokPermintaan = {
  id: string; no_request: string; status: string | null; shipped_at: string | null; created_at: string;
  sender: Rel<GudangDb>; tujuan: Rel<{ id: string; name: string }>; pengirim: Rel<{ full_name: string | null }>;
  stock_request_items: { item_id: string | null; nama: string | null; satuan: string | null; faktor: number | string | null; qty_dikirim: number | string | null; items: Rel<BarangDb> }[] | null;
};
export type LapisBiaya = { source_ref: string | null; source: string; item_id: string; qty_in: number | string; unit_cost: number | string };

export type Lokasi = { gudang: string | null; kode: string | null; cabang: string | null; cabangId: string | null };
export type ItemTransit = { itemId: string | null; kode: string | null; nama: string; satuan: string; dikirim: number; diterima: number; sisa: number; nilai: number | null };
export type BarisTransit = {
  jenis: Jenis; id: string; nomor: string; href: string; status: string;
  dikirimPada: string; tanggalDokumen: string | null; umurJam: number; umurHari: number; bucket: Bucket;
  asal: Lokasi; tujuan: Lokasi; pengirim: string | null; keterangan: string | null;
  item: ItemTransit[]; jumlahItemSisa: number; jumlahItemDokumen: number; totalSisa: number;
  nilai: number; nilaiLengkap: boolean; statusTidakSinkron: boolean;
};

function lokasiGudang(g: Rel<GudangDb>): Lokasi {
  const w = satu(g);
  if (!w) return { gudang: null, kode: null, cabang: null, cabangId: null };
  const c = satu(w.branches);
  return { gudang: w.name, kode: w.code, cabang: c?.name ?? null, cabangId: c?.id ?? w.branch_id ?? null };
}

/** Rata-rata HPP tertimbang per (sumber, dokumen, barang) dari lapis yang tercatat saat dikirim. */
function biayaKirim(lapis: LapisBiaya[]): Map<string, number> {
  const jumlah = new Map<string, { qty: number; nilai: number }>();
  for (const l of lapis) {
    const qty = angka(l.qty_in);
    if (!l.source_ref || !(qty > 0)) continue;
    const kunci = `${l.source}|${l.source_ref}|${l.item_id}`;
    const a = jumlah.get(kunci) ?? { qty: 0, nilai: 0 };
    a.qty += qty; a.nilai += qty * angka(l.unit_cost);
    jumlah.set(kunci, a);
  }
  return new Map([...jumlah].map(([k, a]) => [k, a.nilai / a.qty]));
}

function rakit(b: Omit<BarisTransit, "totalSisa" | "nilai" | "nilaiLengkap" | "jumlahItemSisa" | "jumlahItemDokumen" | "statusTidakSinkron" | "umurJam" | "umurHari" | "bucket">, sekarang: Date, jumlahItemDokumen: number): BarisTransit {
  const totalSisa = bulat(b.item.reduce((a, i) => a + i.sisa, 0));
  return {
    ...b, umurJam: umurJam(b.dikirimPada, sekarang), umurHari: umurHari(b.dikirimPada, sekarang), bucket: bucketUmur(b.dikirimPada, sekarang),
    jumlahItemSisa: b.item.length, jumlahItemDokumen, totalSisa,
    nilai: bulat(b.item.reduce((a, i) => a + (i.nilai ?? 0), 0)),
    nilaiLengkap: b.item.every((i) => i.nilai !== null),
    statusTidakSinkron: totalSisa <= 0,
  };
}

export function susunTransit(
  masukan: { pemindahan: DokPemindahan[]; terima: TerimaPemindahan[]; permintaan: DokPermintaan[]; lapis: LapisBiaya[] },
  sekarang: Date,
): BarisTransit[] {
  const biaya = biayaKirim(masukan.lapis);
  const hasil: BarisTransit[] = [];

  const diterimaPerDokumen = new Map<string, Record<string, number>>();
  for (const t of masukan.terima) {
    if (!t.source_transfer_id) continue;
    const peta = diterimaPerDokumen.get(t.source_transfer_id) ?? {};
    for (const r of t.stock_transfer_items ?? []) peta[r.item_id] = (peta[r.item_id] ?? 0) + angka(r.qty);
    diterimaPerDokumen.set(t.source_transfer_id, peta);
  }
  for (const d of masukan.pemindahan) {
    const baris = d.stock_transfer_items ?? [];
    const dikirim: Record<string, number> = {};
    const info = new Map<string, BarangDb | null>();
    for (const r of baris) { dikirim[r.item_id] = (dikirim[r.item_id] ?? 0) + angka(r.qty); if (!info.has(r.item_id)) info.set(r.item_id, satu(r.items)); }
    const diterima = diterimaPerDokumen.get(d.id) ?? {};
    // Rumus yang sama dengan layar detail dokumen dan RPC penerimaan: lib/pemindahan.ts#sisaTransit.
    const sisa = sisaTransit(dikirim, diterima);
    const item: ItemTransit[] = [];
    for (const [itemId, qtyKirim] of Object.entries(dikirim)) {
      const sisaItem = bulat(sisa[itemId] ?? 0);
      if (!(sisaItem > 0)) continue;
      const b = info.get(itemId) ?? null;
      const hpp = biaya.get(`${SUMBER_LAPIS.pemindahan}|${d.no_pemindahan}|${itemId}`);
      item.push({
        itemId, kode: b?.code ?? null, nama: b?.name ?? "(barang tidak terbaca)", satuan: b?.unit ?? "",
        dikirim: bulat(qtyKirim), diterima: bulat(diterima[itemId] ?? 0), sisa: sisaItem, nilai: hpp === undefined ? null : bulat(sisaItem * hpp),
      });
    }
    hasil.push(rakit({
      jenis: "pemindahan", id: d.id, nomor: d.no_pemindahan, href: `/pos/pemindahan/${d.id}`, status: d.status ?? "",
      dikirimPada: d.created_at, tanggalDokumen: d.tanggal, asal: lokasiGudang(d.from), tujuan: lokasiGudang(d.to),
      pengirim: satu(d.pembuat)?.full_name ?? null, keterangan: d.keterangan, item,
    }, sekarang, Object.keys(dikirim).length));
  }

  for (const r of masukan.permintaan) {
    const baris = r.stock_request_items ?? [];
    const item: ItemTransit[] = [];
    for (const l of baris) {
      const dikirim = bulat(angka(l.qty_dikirim) * (angka(l.faktor) > 0 ? angka(l.faktor) : 1));
      if (!(dikirim > 0)) continue;
      const b = satu(l.items);
      const hpp = l.item_id ? biaya.get(`${SUMBER_LAPIS.permintaan}|${r.no_request.slice(0, 40)}|${l.item_id}`) : undefined;
      item.push({
        itemId: l.item_id, kode: b?.code ?? null, nama: b?.name ?? l.nama ?? "(barang tidak terbaca)", satuan: b?.unit ?? "",
        dikirim, diterima: 0, sisa: dikirim, nilai: hpp === undefined ? null : bulat(dikirim * hpp),
      });
    }
    const tujuan = satu(r.tujuan);
    hasil.push(rakit({
      jenis: "permintaan", id: r.id, nomor: r.no_request, href: `/pos/permintaan/${r.id}`, status: r.status ?? "",
      dikirimPada: r.shipped_at ?? r.created_at, tanggalDokumen: null, asal: lokasiGudang(r.sender),
      tujuan: { gudang: null, kode: null, cabang: tujuan?.name ?? null, cabangId: tujuan?.id ?? null },
      pengirim: satu(r.pengirim)?.full_name ?? null, keterangan: null, item,
    }, sekarang, baris.filter((l) => angka(l.qty_dikirim) > 0).length));
  }

  return hasil.sort((a, b) => b.umurJam - a.umurJam || a.nomor.localeCompare(b.nomor));
}

export type RingkasTransit = { jumlah: number; lebih1: number; lebih3: number; totalSisa: number; totalNilai: number; barisTanpaHpp: number };
export function ringkasTransit(baris: BarisTransit[]): RingkasTransit {
  return {
    jumlah: baris.length,
    lebih1: baris.filter((b) => b.bucket !== "baru").length,
    lebih3: baris.filter((b) => b.bucket === "lewat3").length,
    totalSisa: bulat(baris.reduce((a, b) => a + b.totalSisa, 0)),
    totalNilai: bulat(baris.reduce((a, b) => a + b.nilai, 0)),
    barisTanpaHpp: baris.reduce((a, b) => a + b.item.filter((i) => i.nilai === null).length, 0),
  };
}

// ---- filter (URL) ----
export type FilterTransit = { umurMin: number; asal: string; tujuan: string; status: string; jenis: "" | Jenis };
export const OPSI_UMUR = [0, 1, 2, 3, 7, 14, 30] as const;
export const OPSI_STATUS = ["Sedang dikirim", "Diterima Sebagian", "Dikirim"] as const;
const BATAS_ID = 64;

export function bacaFilterTransit(sp: { umur?: string; asal?: string; tujuan?: string; status?: string; jenis?: string }): FilterTransit {
  const u = sp.umur === undefined || sp.umur === "" ? NaN : Number(sp.umur);
  const umurMin = Number.isInteger(u) && u >= 0 && u <= 365 ? u : 1;
  const id = (v: string | undefined) => { const s = (v ?? "").trim(); return s.length > 0 && s.length <= BATAS_ID && /^[A-Za-z0-9_-]+$/.test(s) ? s : ""; };
  return {
    umurMin, asal: id(sp.asal), tujuan: id(sp.tujuan),
    status: (OPSI_STATUS as readonly string[]).includes(sp.status ?? "") ? String(sp.status) : "",
    jenis: sp.jenis === "pemindahan" || sp.jenis === "permintaan" ? sp.jenis : "",
  };
}

export function saringTransit(baris: BarisTransit[], f: Partial<FilterTransit> & { umurMin: number }): BarisTransit[] {
  return baris.filter((b) =>
    (f.umurMin <= 0 || b.umurJam > f.umurMin * 24)
    && (!f.asal || b.asal.cabangId === f.asal)
    && (!f.tujuan || b.tujuan.cabangId === f.tujuan)
    && (!f.status || b.status === f.status)
    && (!f.jenis || b.jenis === f.jenis));
}

// ---- notifikasi ringan: hanya waktu kirim per dokumen terbuka ----
export type TitikTransit = { jenis: Jenis; dikirimPada: string | null };
export function hitungPeringatan(titik: TitikTransit[], sekarang: Date): { lebih1: number; lebih3: number; pemindahan: number; permintaan: number } {
  const lama = titik.filter((t) => bucketUmur(t.dikirimPada, sekarang) !== "baru");
  return {
    lebih1: lama.length,
    lebih3: lama.filter((t) => bucketUmur(t.dikirimPada, sekarang) === "lewat3").length,
    pemindahan: lama.filter((t) => t.jenis === "pemindahan").length,
    permintaan: lama.filter((t) => t.jenis === "permintaan").length,
  };
}
