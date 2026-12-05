/**
 * PR B (Andri 4 Des 2026, "GO SISTEM SO TERBARU SO ACC SEMUA"): panel SELISIH LANGSUNG stok opname.
 *
 * Satu tempat untuk: bentuk jawaban fungsi baca `opname_selisih_langsung(p_order_id)` (migrasi 20261224500000_so_selisih_langsung.sql),
 * pembacaan ketat (bentuk salah = null; layar menampilkan pesan gagal, tidak menebak), penyaringan minus/plus/sama/belum dihitung/bendera,
 * total untuk tampilan terfilter, dan baris Excel. Penegak hak sebenarnya ada di database: hanya OWNER/FINANCE yang menerima data
 * (peran lain 42501 -> panel tidak tampil); layar hitung petugas tidak memuat berkas ini.
 *
 * Aturan angka (sama dengan fungsi database):
 * - nilai baris bertanda: negatif = kurang, positif = lebih; total minus_* besaran positif; neto_* bertanda (negatif = kurang).
 * - nilai HPP = PERKIRAAN dari lapisan stok saat ini (aturan penilaian posting); angka final = kuitansi saat SO diposting.
 * - "Belum dihitung" tidak pernah dianggap nol dan tidak masuk total minus/plus; nilainya hanya "potensi".
 */
import { amankanSel } from "./laporan-kategori-penjualan";

export type BarisSelisih = {
  item_id: string; kode: string; nama: string; satuan: string; belum_dihitung: boolean; arah: "kurang" | "lebih" | "sama" | null;
  qty_sistem_saat_kunci: number | null; qty_hitung: number | null; selisih_qty: number | null; stok_sekarang: number;
  bergerak_sejak_kunci: number | null; terjual_sejak_kunci: number | null; masuk_sejak_kunci: number | null; keluar_lain_sejak_kunci: number | null;
  kunci_pertama_at: string | null; hpp_satuan_estimasi: number | null; hpp_sumber: string | null; nilai_hpp_estimasi: number | null;
  harga_jual: number; nilai_jual: number | null; potensi_nilai_hpp: number | null; potensi_nilai_jual: number | null;
  flag_hpp_kosong: boolean; flag_perlu_ulang: boolean; flag_di_luar_lingkup: boolean; flag_barang_tidak_valid: boolean;
  /** saldo stok != jumlah lapisan / biaya lapisan minus pada barang yang dihitung: posting menolak (jawaban lama tanpa kunci ini = false) */
  flag_saldo_tak_konsisten: boolean;
};

export type RingkasanSelisih = {
  cakupan: "sebagian" | "global"; status: string; order_id: string; no_opname: string; tanggal_mulai: string | null; gudang_id: string; gudang: string; cabang_id: string;
  metode_biaya: string | null; dihitung_pada: string; perkiraan: boolean; catatan: string;
  /** OWNER | FINANCE | PETUGAS (gerbang database); petugas melihat angka di layar hitung langsung, bukan di panel ini. Kosong pada server lama. */
  peran_lihat?: string | null;
  jumlah_dihitung: number; jumlah_kurang: number; jumlah_lebih: number; jumlah_sama: number; jumlah_belum_dihitung: number; jumlah_belum_dihitung_stok_nol: number;
  minus_qty: number; minus_hpp: number; minus_jual: number; plus_qty: number; plus_hpp: number; plus_jual: number; neto_qty: number; neto_hpp: number; neto_jual: number;
  terjual_sejak_kunci_qty: number; masuk_sejak_kunci_qty: number; keluar_lain_sejak_kunci_qty: number; jumlah_bergerak_sejak_kunci: number;
  belum_dihitung_qty: number; belum_dihitung_potensi_hpp: number; belum_dihitung_potensi_jual: number;
  jumlah_hpp_kosong_kurang: number; jumlah_hpp_kosong_lebih: number; jumlah_hpp_kosong_belum_dihitung: number; jumlah_perlu_ulang: number;
  jumlah_di_luar_lingkup: number; jumlah_barang_tidak_valid: number; jumlah_saldo_tak_konsisten: number; posting_akan_ditolak: boolean; alasan_posting_ditolak: string[];
  /** Pemberitahuan TAK-memblokir (mis. '2 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti'); server lama tanpa kunci ini = []. */
  peringatan_posting: string[];
};

export type HasilSelisih = { versi: 1; ringkasan: RingkasanSelisih; baris: BarisSelisih[] };

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const NUM_RINGKASAN = ["jumlah_dihitung", "jumlah_kurang", "jumlah_lebih", "jumlah_sama", "jumlah_belum_dihitung", "jumlah_belum_dihitung_stok_nol", "minus_qty", "minus_hpp", "minus_jual",
  "plus_qty", "plus_hpp", "plus_jual", "neto_qty", "neto_hpp", "neto_jual", "terjual_sejak_kunci_qty", "masuk_sejak_kunci_qty", "keluar_lain_sejak_kunci_qty", "jumlah_bergerak_sejak_kunci",
  "belum_dihitung_qty", "belum_dihitung_potensi_hpp", "belum_dihitung_potensi_jual", "jumlah_hpp_kosong_kurang", "jumlah_hpp_kosong_lebih", "jumlah_hpp_kosong_belum_dihitung",
  "jumlah_perlu_ulang", "jumlah_di_luar_lingkup", "jumlah_barang_tidak_valid"] as const;
const FLAGS = ["flag_hpp_kosong", "flag_perlu_ulang", "flag_di_luar_lingkup", "flag_barang_tidak_valid"] as const;
const NUM_NULLABLE = ["qty_sistem_saat_kunci", "qty_hitung", "selisih_qty", "bergerak_sejak_kunci", "terjual_sejak_kunci", "masuk_sejak_kunci", "keluar_lain_sejak_kunci",
  "hpp_satuan_estimasi", "nilai_hpp_estimasi", "nilai_jual", "potensi_nilai_hpp", "potensi_nilai_jual"] as const;
const str = (v: unknown) => (typeof v === "string" ? v : null);

function bacaBaris(raw: unknown): BarisSelisih | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.item_id !== "string" || typeof r.kode !== "string" || typeof r.nama !== "string" || typeof r.satuan !== "string" || typeof r.belum_dihitung !== "boolean") return null;
  if (FLAGS.some((k) => typeof r[k] !== "boolean")) return null;
  const stok = num(r.stok_sekarang), harga = num(r.harga_jual);
  if (stok === null || harga === null) return null;
  const n = Object.fromEntries(NUM_NULLABLE.map((k) => [k, r[k] === null || r[k] === undefined ? null : num(r[k])])) as Record<(typeof NUM_NULLABLE)[number], number | null>;
  if (NUM_NULLABLE.some((k) => r[k] !== null && r[k] !== undefined && n[k] === null)) return null;
  const arah = r.arah === "kurang" || r.arah === "lebih" || r.arah === "sama" ? r.arah : null;
  if (!r.belum_dihitung) {
    // baris dihitung wajib membawa selisih, arah dan nilai (database selalu mengisi); selain itu = jawaban tidak sah
    if (n.selisih_qty === null || n.qty_hitung === null || n.qty_sistem_saat_kunci === null || n.nilai_hpp_estimasi === null || n.nilai_jual === null || arah === null) return null;
  } else if (n.selisih_qty !== null || n.nilai_hpp_estimasi !== null || n.nilai_jual !== null) return null; // belum dihitung tidak boleh membawa selisih/nilai
  return {
    item_id: r.item_id, kode: r.kode, nama: r.nama, satuan: r.satuan, belum_dihitung: r.belum_dihitung, arah, ...n, stok_sekarang: stok, harga_jual: harga,
    kunci_pertama_at: str(r.kunci_pertama_at), hpp_sumber: str(r.hpp_sumber),
    flag_hpp_kosong: r.flag_hpp_kosong as boolean, flag_perlu_ulang: r.flag_perlu_ulang as boolean, flag_di_luar_lingkup: r.flag_di_luar_lingkup as boolean, flag_barang_tidak_valid: r.flag_barang_tidak_valid as boolean,
    flag_saldo_tak_konsisten: r.flag_saldo_tak_konsisten === true,
  };
}

/** Validasi bentuk jawaban RPC; null = tidak sah (layar menampilkan pesan gagal, tidak menebak). */
export function bacaSelisihLangsung(raw: unknown): HasilSelisih | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.versi !== 1 || !r.ringkasan || typeof r.ringkasan !== "object" || !Array.isArray(r.baris)) return null;
  const g = r.ringkasan as Record<string, unknown>;
  if ((g.cakupan !== "sebagian" && g.cakupan !== "global") || typeof g.status !== "string" || typeof g.order_id !== "string" || typeof g.no_opname !== "string"
    || typeof g.gudang_id !== "string" || typeof g.gudang !== "string" || typeof g.cabang_id !== "string" || typeof g.dihitung_pada !== "string"
    || typeof g.perkiraan !== "boolean" || typeof g.catatan !== "string" || typeof g.posting_akan_ditolak !== "boolean") return null;
  if (!Array.isArray(g.alasan_posting_ditolak) || g.alasan_posting_ditolak.some((x) => typeof x !== "string")) return null;
  // SO-KURANG-TANPA-HPP: kunci baru; hilang (server lama) = tidak ada pemberitahuan, bentuk salah = jawaban tidak sah
  if (g.peringatan_posting !== undefined && (!Array.isArray(g.peringatan_posting) || g.peringatan_posting.some((x) => typeof x !== "string"))) return null;
  const peringatan = (g.peringatan_posting ?? []) as string[];
  const nums = Object.fromEntries(NUM_RINGKASAN.map((k) => [k, num(g[k])])) as Record<(typeof NUM_RINGKASAN)[number], number | null>;
  if (NUM_RINGKASAN.some((k) => nums[k] === null)) return null;
  const baris: BarisSelisih[] = [];
  for (const b of r.baris) { const x = bacaBaris(b); if (!x) return null; baris.push(x); }
  return {
    versi: 1,
    ringkasan: { ...(nums as Record<(typeof NUM_RINGKASAN)[number], number>), jumlah_saldo_tak_konsisten: num(g.jumlah_saldo_tak_konsisten) ?? 0, cakupan: g.cakupan, status: g.status, order_id: g.order_id, no_opname: g.no_opname, tanggal_mulai: str(g.tanggal_mulai), gudang_id: g.gudang_id,
      gudang: g.gudang, cabang_id: g.cabang_id, metode_biaya: str(g.metode_biaya), dihitung_pada: g.dihitung_pada, perkiraan: g.perkiraan, catatan: g.catatan, peran_lihat: str(g.peran_lihat),
      posting_akan_ditolak: g.posting_akan_ditolak, alasan_posting_ditolak: g.alasan_posting_ditolak as string[], peringatan_posting: peringatan },
    baris,
  };
}

// ── penyaringan ──────────────────────────────────────────────────────────────────────────────
export type ArahFilter = "semua" | "minus" | "plus" | "sama" | "belum" | "bendera" | "bergerak";
export const ARAH_FILTER: { nilai: ArahFilter; label: string }[] = [
  { nilai: "semua", label: "Semua yang sudah dihitung" }, { nilai: "minus", label: "Minus saja" }, { nilai: "plus", label: "Plus saja" }, { nilai: "sama", label: "Sama" },
  { nilai: "belum", label: "Belum dihitung" }, { nilai: "bendera", label: "Bermasalah (bendera)" }, { nilai: "bergerak", label: "Bergerak sejak kunci" },
];
export type FilterSelisih = { arah: ArahFilter; cari: string };

export function filterDariQuery(q: { arah?: string | null; cari?: string | null }): FilterSelisih {
  const arah = ARAH_FILTER.find((a) => a.nilai === q.arah)?.nilai ?? "semua";
  return { arah, cari: (q.cari ?? "").trim().slice(0, 80) };
}

export const punyaBendera = (b: BarisSelisih) => b.flag_hpp_kosong || b.flag_perlu_ulang || b.flag_di_luar_lingkup || b.flag_barang_tidak_valid || b.flag_saldo_tak_konsisten;

export function saringBaris(rows: BarisSelisih[], f: FilterSelisih): BarisSelisih[] {
  const kata = f.cari.trim().toLowerCase();
  return rows.filter((b) => {
    if (f.arah === "belum" ? !b.belum_dihitung : b.belum_dihitung) return false; // belum dihitung hanya muncul di filternya sendiri: tidak pernah dianggap nol
    if (f.arah === "minus" && !(b.selisih_qty !== null && b.selisih_qty < 0)) return false;
    if (f.arah === "plus" && !(b.selisih_qty !== null && b.selisih_qty > 0)) return false;
    if (f.arah === "sama" && b.selisih_qty !== 0) return false;
    if (f.arah === "bendera" && !punyaBendera(b)) return false;
    if (f.arah === "bergerak" && !(b.bergerak_sejak_kunci !== null && b.bergerak_sejak_kunci !== 0)) return false;
    return !kata || b.kode.toLowerCase().includes(kata) || b.nama.toLowerCase().includes(kata);
  });
}

export const barisBelumDihitung = (rows: BarisSelisih[]) => rows.filter((b) => b.belum_dihitung);

export type UrutanSelisih = "nilai" | "kode";
export function urutkanBaris(rows: BarisSelisih[], urut: UrutanSelisih): BarisSelisih[] {
  const kode = (a: BarisSelisih, b: BarisSelisih) => (a.kode < b.kode ? -1 : a.kode > b.kode ? 1 : 0);
  return [...rows].sort(urut === "kode" ? kode : (a, b) => Math.abs(b.nilai_hpp_estimasi ?? b.potensi_nilai_hpp ?? 0) - Math.abs(a.nilai_hpp_estimasi ?? a.potensi_nilai_hpp ?? 0) || kode(a, b));
}

export type RingkasFilter = { jumlah: number; minusQty: number; minusHpp: number; minusJual: number; plusQty: number; plusHpp: number; plusJual: number; netoHpp: number; netoJual: number };
/** Total untuk baris yang sedang tampil (sesudah filter). Baris belum dihitung tidak punya selisih dan tidak ikut. */
export function ringkasFilter(rows: BarisSelisih[]): RingkasFilter {
  const t = { jumlah: 0, minusQty: 0, minusHpp: 0, minusJual: 0, plusQty: 0, plusHpp: 0, plusJual: 0, netoHpp: 0, netoJual: 0 };
  const dua = (n: number) => Math.round(n * 100) / 100;
  for (const b of rows) {
    t.jumlah++;
    if (b.selisih_qty === null || b.nilai_hpp_estimasi === null || b.nilai_jual === null) continue;
    if (b.selisih_qty < 0) { t.minusQty += -b.selisih_qty; t.minusHpp += -b.nilai_hpp_estimasi; t.minusJual += -b.nilai_jual; }
    else if (b.selisih_qty > 0) { t.plusQty += b.selisih_qty; t.plusHpp += b.nilai_hpp_estimasi; t.plusJual += b.nilai_jual; }
  }
  return { ...t, minusHpp: dua(t.minusHpp), minusJual: dua(t.minusJual), plusHpp: dua(t.plusHpp), plusJual: dua(t.plusJual), netoHpp: dua(t.plusHpp - t.minusHpp), netoJual: dua(t.plusJual - t.minusJual) };
}

// ── tampilan ─────────────────────────────────────────────────────────────────────────────────
export function rupiahSelisih(n: number | null): string {
  if (n === null) return "—";
  const dua = Math.round(Math.abs(n) * 100) / 100;
  const [bulat, desimal] = dua.toFixed(2).split(".");
  const teks = bulat.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (desimal === "00" ? "" : "," + desimal);
  return `${n < 0 && dua !== 0 ? "−" : ""}Rp ${teks}`;
}
export const qtyTeks = (n: number | null) => (n === null ? "—" : n.toLocaleString("id-ID", { maximumFractionDigits: 4 }));
export function selisihQty(n: number | null): string {
  if (n === null) return "—";
  if (n === 0) return "0";
  return `${n < 0 ? "−" : "+"}${qtyTeks(Math.abs(n))}`;
}
/** Teks tetap untuk barang kurang tanpa harga modal (sama dengan sumber_nilai_modal di laporan harga dan kalimat di pesan posting). */
export const TEKS_TANPA_HARGA_KURANG = "Tanpa harga modal (HPP 0) - lolos sementara";
/** Baris SUDAH dihitung, selisih kurang, HPP 0: posting lolos dengan nilai Rp 0 (stok tetap berkurang) dan barangnya dicatat untuk Finance. */
export const barisKurangTanpaHarga = (rows: BarisSelisih[]): BarisSelisih[] => rows.filter((b) => !b.belum_dihitung && b.arah === "kurang" && b.flag_hpp_kosong);
/** Satu-satunya masalah baris ini = kurang tanpa harga modal (tidak memblokir): ditampilkan AMBER, bukan merah. */
export const hanyaKurangTanpaHarga = (b: BarisSelisih): boolean => !b.belum_dihitung && b.arah === "kurang" && b.flag_hpp_kosong && !b.flag_perlu_ulang && !b.flag_di_luar_lingkup && !b.flag_barang_tidak_valid && !b.flag_saldo_tak_konsisten;
export const alasanBendera = (b: BarisSelisih): string[] => [
  ...(b.flag_hpp_kosong ? [b.arah === "kurang" ? "Tanpa harga modal: lolos dengan nilai Rp 0 (isi HPP nanti)" : b.arah === "lebih" ? "Lebih tanpa harga" : "Stok tanpa harga"] : []),
  ...(b.flag_perlu_ulang ? ["Hitungan bertentangan dengan transaksi sesudah kunci (perlu diulang)"] : []),
  ...(b.flag_di_luar_lingkup ? ["Di luar daftar barang SO sebagian"] : []),
  ...(b.flag_barang_tidak_valid ? ["Barang nonaktif / bukan persediaan"] : []),
  ...(b.flag_saldo_tak_konsisten ? ["Saldo stok tidak sama dengan jumlah lapisan (posting akan ditolak)"] : []),
];

// ── Excel / CSV ──────────────────────────────────────────────────────────────────────────────
export const KOLOM_EXCEL = ["Kode", "Barang", "Satuan", "Status", "Sistem saat kunci pertama", "Hitungan", "Selisih qty", "Stok sekarang", "Bergerak sejak kunci", "Terjual sejak kunci", "Masuk sejak kunci",
  "Keluar lain sejak kunci", "HPP satuan (perkiraan)", "Nilai HPP (perkiraan)", "Sumber HPP", "Harga jual cabang", "Nilai harga jual", "Potensi nilai HPP (belum dihitung)",
  "Potensi nilai jual (belum dihitung)", "Peringatan"] as const;
export const KOLOM_EXCEL_ANGKA = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18];

type Sel = string | number;
const angkaAtauKosong = (n: number | null): Sel => (n === null ? "" : n);
export function barisExcel(b: BarisSelisih): Sel[] {
  return [b.kode, b.nama, b.satuan, b.belum_dihitung ? "Belum dihitung" : b.arah === "kurang" ? "Minus" : b.arah === "lebih" ? "Plus" : "Sama",
    angkaAtauKosong(b.qty_sistem_saat_kunci), angkaAtauKosong(b.qty_hitung), angkaAtauKosong(b.selisih_qty), b.stok_sekarang, angkaAtauKosong(b.bergerak_sejak_kunci), angkaAtauKosong(b.terjual_sejak_kunci),
    angkaAtauKosong(b.masuk_sejak_kunci), angkaAtauKosong(b.keluar_lain_sejak_kunci), angkaAtauKosong(b.hpp_satuan_estimasi), angkaAtauKosong(b.nilai_hpp_estimasi), b.hpp_sumber ?? "",
    b.harga_jual, angkaAtauKosong(b.nilai_jual), angkaAtauKosong(b.potensi_nilai_hpp), angkaAtauKosong(b.potensi_nilai_jual), alasanBendera(b).join("; ")]
    .map((v) => amankanSel(v));
}

/** Halaman dan unduhan panel di bawah modul Laporan (sub-menu hasil-opname): Finance tidak punya modul POS, jadi tempatnya harus di Laporan. Owner membukanya di sini juga. */
export const SELISIH_PATH = "/laporan/hasil-opname/selisih";
