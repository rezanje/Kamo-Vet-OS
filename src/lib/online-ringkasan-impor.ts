// Ringkasan layar Impor Shopee: jumlah pesanan, produk, qty, total harga — dari FILE vs yang AKAN/SUDAH disimpan,
// plus pesanan yang tidak masuk (perlu diperiksa, sudah diimpor, dilewati, gagal) lengkap dengan qty & nilainya,
// supaya angkanya bisa dicocokkan dengan laporan Shopee. Murni (tanpa server/DB); dites di __tests__/online-ringkasan-impor.test.ts.
import type { AnalisisBaris, AnalisisPesanan } from "./shopee-import-match";

export type TotalImpor = {
  pesanan: number; produk: number; qty: number;
  /** Σ qty × Harga Setelah Diskon (nilai yang dicatat sebagai total order). */
  total: number;
  /** Σ Total Pembayaran Shopee (sudah termasuk ongkir/voucher/koin) — hanya sebagai pembanding. */
  bayarShopee: number;
  /** Pesanan yang tidak punya Total Pembayaran di file. */
  tanpaTotalPembayaran: number;
  /** Baris dengan jumlah/harga tak terbaca (dihitung 0 di qty/total). */
  barisTakValid: number;
};
export type KategoriImpor = "tersimpan" | "siap" | "perluPeriksa" | "sudahAda" | "dilewati" | "gagal";
export type HasilSimpanRingkas = { status: "ok" | "duplikat" | "dilewati" | "error" };
export type RingkasanImpor = {
  tahap: "pratinjau" | "setelah-simpan";
  /** Seluruh isi file, apa pun statusnya. */
  file: TotalImpor;
  /** Pratinjau: pesanan siap (akan diposting). Setelah simpan: pesanan yang benar-benar tersimpan. */
  disimpan: TotalImpor;
  kategori: Record<KategoriImpor, TotalImpor>;
  /** file − disimpan (pesanan, qty, total). Semua nol = seluruh isi file masuk. */
  selisih: { pesanan: number; qty: number; total: number };
  cocok: boolean;
};

export const DEFINISI_IMPOR: readonly string[] = [
  "Isi file = semua pesanan di file Shopee, termasuk yang dibatalkan/belum bayar/sudah pernah diimpor.",
  "Total harga = Σ qty × Harga Setelah Diskon per baris (nilai yang dicatat sebagai total order). Bukan Total Pembayaran Shopee, yang sudah memuat ongkir, voucher, koin, dan biaya lain.",
  "Qty = jumlah kolom Jumlah semua baris (satuan Shopee).",
  "Produk di isi file = SKU Shopee berbeda (Nomor Referensi SKU, atau SKU Induk + variasi, atau nama). Produk di Akan/Sudah disimpan = barang master berbeda (beberapa SKU Shopee bisa menuju satu barang master).",
  "Selisih = isi file dikurangi yang akan/sudah disimpan; harus sama dengan jumlah baris pesanan yang tidak masuk di bawahnya.",
];

const KATEGORI: KategoriImpor[] = ["tersimpan", "siap", "perluPeriksa", "sudahAda", "dilewati", "gagal"];
const finite = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const bulat2 = (n: number) => Math.round(n * 100) / 100;
const bulat3 = (n: number) => Math.round(n * 1000) / 1000;

/** Kunci produk di isi file: SKU Shopee (referensi, atau induk+variasi, atau nama+variasi). */
const kunciShopee = (l: AnalisisBaris): string => {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  if (l.skuRef.trim()) return `sku:${norm(l.skuRef)}`;
  if (l.skuInduk.trim()) return `induk:${norm(l.skuInduk)}|${norm(l.variasi)}`;
  return `nama:${norm(l.namaProduk)}|${norm(l.variasi)}`;
};

function total(pesanan: AnalisisPesanan[], kunci: (l: AnalisisBaris) => string): TotalImpor {
  const produk = new Set<string>();
  let qty = 0, nilai = 0, bayar = 0, tanpa = 0, rusak = 0;
  for (const a of pesanan) {
    if (a.order.totalPembayaran === null) tanpa++; else bayar += finite(a.order.totalPembayaran);
    for (const l of a.lines) {
      produk.add(kunci(l));
      if (!Number.isFinite(l.qty) || !Number.isFinite(l.harga)) rusak++;
      qty += finite(l.qty); nilai += finite(l.qty) * finite(l.harga);
    }
  }
  return { pesanan: pesanan.length, produk: produk.size, qty: bulat3(qty), total: bulat2(nilai), bayarShopee: bulat2(bayar), tanpaTotalPembayaran: tanpa, barisTakValid: rusak };
}

const kunciMaster = (l: AnalisisBaris): string => (l.item ? `item:${l.item.id}` : `belum:${kunciShopee(l)}`);

/** Hasil simpan (jika ada) menentukan nasib tiap pesanan; analisis ulang setelah simpan menandai yang tersimpan sebagai 'duplikat', jadi tidak dipakai untuk itu. */
function kategoriPesanan(a: AnalisisPesanan, hasil?: HasilSimpanRingkas): KategoriImpor {
  if (hasil) return hasil.status === "ok" ? "tersimpan" : hasil.status === "duplikat" ? "sudahAda" : "gagal";
  return a.status === "siap" ? "siap" : a.status === "perlu-perbaikan" ? "perluPeriksa" : a.status === "duplikat" ? "sudahAda" : "dilewati";
}

export function ringkasImpor(analisis: AnalisisPesanan[], hasil: Record<string, HasilSimpanRingkas>): RingkasanImpor {
  const tahap = Object.keys(hasil).length > 0 ? "setelah-simpan" : "pratinjau";
  const grup = Object.fromEntries(KATEGORI.map((k) => [k, [] as AnalisisPesanan[]])) as Record<KategoriImpor, AnalisisPesanan[]>;
  for (const a of analisis) grup[kategoriPesanan(a, hasil[a.order.orderNo])].push(a);
  const file = total(analisis, kunciShopee);
  const kategori = Object.fromEntries(KATEGORI.map((k) => [k, total(grup[k], k === "tersimpan" || k === "siap" ? kunciMaster : kunciShopee)])) as Record<KategoriImpor, TotalImpor>;
  const disimpan = tahap === "pratinjau" ? kategori.siap : kategori.tersimpan;
  const selisih = { pesanan: file.pesanan - disimpan.pesanan, qty: bulat3(file.qty - disimpan.qty), total: bulat2(file.total - disimpan.total) };
  return { tahap, file, disimpan, kategori, selisih, cocok: selisih.pesanan === 0 && selisih.qty === 0 && selisih.total === 0 };
}
