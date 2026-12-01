// Rekap Penjualan (/penjualan): penjumlahan dilakukan database (fungsi public.penjualan_ringkasan, migrasi 20261222100000).
// Sebelumnya halaman mengunduh SELURUH tabel sales, sale_items, invoices, invoice_items lalu menjumlah di server aplikasi (puluhan detik, lalu gagal).
// Definisi angka sama dengan halaman lama (uji emas: __tests__/penjualan-ringkasan-emas.test.ts menjalankan kode lama atas baris yang sama).

export const FUNGSI_PENJUALAN = "penjualan_ringkasan";
export const BATAS_BATAL = 50;
export const NAMA_CABANG_TIDAK_DIKETAHUI = "Cabang tidak diketahui";

export type PenjualanRingkasan = {
  hariIni: string;
  bulanMulai: string;
  kartu: { posHariIni: number; posBulanIni: number; klinikHariIni: number; klinikBulanIni: number };
  pos: { trx: number; omzet: number };
  online: { trx: number; omzet: number };
  klinik: { trx: number; omzet: number };
  cabang: { kunci: string; nama: string; trx: number; omzet: number }[];
  barang: { nama: string; qty: number; omzet: number }[];
  batalJumlah: number;
  batal: { id: string; noStruk: string | null; alasan: string | null }[];
};

type Mentah = Record<string, unknown>;

/** Tanggal filter dari URL: hanya YYYY-MM-DD yang benar-benar ada di kalender; selain itu dianggap tidak diisi. */
export function bacaTanggalFilter(raw: string | string[] | null | undefined): string {
  const t = String(Array.isArray(raw) ? raw[0] : raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return "";
  const d = new Date(`${t}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? "" : t;
}

const obj = (v: unknown, nama: string): Mentah => {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Mentah;
  throw new Error(`Hasil rekap penjualan tidak lengkap (${nama}).`);
};
const arr = (v: unknown, nama: string): Mentah[] => {
  if (Array.isArray(v)) return v.map((x) => obj(x, nama));
  throw new Error(`Hasil rekap penjualan tidak lengkap (${nama}).`);
};
const angka = (v: unknown, nama: string): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`Hasil rekap penjualan tidak lengkap (${nama}).`);
  return n;
};
const teks = (v: unknown, nama: string): string => {
  if (typeof v === "string") return v;
  throw new Error(`Hasil rekap penjualan tidak lengkap (${nama}).`);
};
const teksAtauNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Validasi ketat hasil fungsi: bagian yang hilang = galat (bukan angka nol diam-diam). */
export function bacaPenjualanRingkasan(data: unknown): PenjualanRingkasan {
  const d = obj(data, "hasil");
  const kartu = obj(d.kartu, "kartu");
  const saluran = (k: string) => { const o = obj(d[k], k); return { trx: angka(o.trx, `${k}.trx`), omzet: angka(o.omzet, `${k}.omzet`) }; };
  return {
    hariIni: teks(d.hari_ini, "hari_ini"),
    bulanMulai: teks(d.bulan_mulai, "bulan_mulai"),
    kartu: {
      posHariIni: angka(kartu.pos_hari_ini, "kartu.pos_hari_ini"), posBulanIni: angka(kartu.pos_bulan_ini, "kartu.pos_bulan_ini"),
      klinikHariIni: angka(kartu.klinik_hari_ini, "kartu.klinik_hari_ini"), klinikBulanIni: angka(kartu.klinik_bulan_ini, "kartu.klinik_bulan_ini"),
    },
    pos: saluran("pos"), online: saluran("online"), klinik: saluran("klinik"),
    cabang: arr(d.cabang, "cabang").map((c) => ({ kunci: teks(c.kunci, "cabang.kunci"), nama: teks(c.nama, "cabang.nama"), trx: angka(c.trx, "cabang.trx"), omzet: angka(c.omzet, "cabang.omzet") })),
    barang: arr(d.barang, "barang").map((b) => ({ nama: teks(b.nama, "barang.nama"), qty: angka(b.qty, "barang.qty"), omzet: angka(b.omzet, "barang.omzet") })),
    batalJumlah: angka(d.batal_jumlah, "batal_jumlah"),
    batal: arr(d.batal, "batal").map((b) => ({ id: teks(b.id, "batal.id"), noStruk: teksAtauNull(b.no_struk), alasan: teksAtauNull(b.void_reason) })),
  };
}
