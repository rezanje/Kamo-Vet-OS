import type { SupabaseClient } from "@supabase/supabase-js";
import { pesanPetugas } from "@/lib/opname-petugas";

/**
 * SO sebagian = LAPORAN SAJA (keputusan Andri 4 Des 2026). Semua angka dan kewenangan ditentukan DATABASE (fungsi simpan/ubah/batalkan/baca_opname_laporan);
 * berkas ini hanya mem-parse jawabannya secara ketat dan menyediakan kalimat resmi. Jawaban yang bentuknya tidak dikenal DITOLAK (tidak ditebak).
 */
export const KODE_LAPORAN = { sudahAda: "OPNAME_LAPORAN_SUDAH_ADA", bukanSebagian: "OPNAME_LAPORAN_BUKAN_SEBAGIAN", hanyaOwner: "OPNAME_LAPORAN_HANYA_OWNER", alasan: "OPNAME_LAPORAN_ALASAN", batal: "OPNAME_LAPORAN_BATAL" } as const;

export const LABEL_SIMPAN_LAPORAN = "Simpan laporan";
export const KETERANGAN_LAPORAN = "SO sebagian = LAPORAN. Hitungan dan selisih dicatat sebagai laporan; stok, jurnal, dan modal TIDAK berubah, dan selisih tidak ditagihkan ke karyawan.";
export const PESAN_LAPORAN_UMUM = "Laporan SO belum dapat dipastikan. Muat ulang dan periksa daftar laporan sebelum mencoba lagi.";
export const PESAN_LAPORAN_BELUM_ADA = "Belum ada laporan untuk perintah ini.";

export type BarisLaporan = {
  item_id: string; kode: string; nama: string; satuan: string | null;
  qty_sistem: number; qty_fisik: number | null; selisih: number | null; stok_saat_simpan: number;
  terjual_sejak_kunci: number; masuk_sejak_kunci: number; dikunci_at: string | null; belum_dihitung: boolean; bendera: string[];
  /** Hanya ada untuk Owner, Finance, Admin dan Admin Umum (database yang membuangnya untuk peran lain). */
  hpp_satuan?: number | null; nilai_hpp?: number | null; hpp_sumber?: string | null; harga_jual?: number | null; nilai_jual?: number | null;
};
export type RingkasanQty = {
  jumlah_barang: number; jumlah_dihitung: number; jumlah_belum_dihitung: number; jumlah_minus: number; jumlah_plus: number; jumlah_sama: number;
  qty_minus: number; qty_plus: number; jumlah_bendera: number; jumlah_bergerak_sejak_kunci: number; jumlah_berubah: number | null;
};
export type RingkasanNilai = { hpp_minus: number; hpp_plus: number; hpp_neto: number; jual_minus: number; jual_plus: number; jual_neto: number; jumlah_hpp_kosong: number };
export type RevisiRingkas = { nomor: number; jenis: "simpan" | "edit"; tanggal: string; alasan: string | null; disimpan_oleh_nama: string | null; disimpan_at: string; ringkasan: RingkasanQty; ringkasan_nilai?: RingkasanNilai | null };
export type Laporan = {
  id: string; order_id: string; no_opname: string; no_bukti: string; tanggal: string; status: "aktif" | "batal"; revisi_terakhir: number; warehouse_id: string; gudang: string | null; cabang: string | null;
  dibuat_oleh_nama: string | null; dibuat_at: string; batal_at: string | null; batal_oleh_nama: string | null; batal_alasan: string | null;
};
export type LaporanLengkap = { nilai_terlihat: boolean; laporan: Laporan; revisi_daftar: RevisiRingkas[]; revisi: RevisiRingkas; baris: BarisLaporan[] };
export type LaporanDaftarBaris = {
  laporan_id: string; order_id: string; no_opname: string; no_bukti: string; tanggal: string; status: "aktif" | "batal"; revisi_terakhir: number; warehouse_id: string; gudang: string | null; cabang: string | null;
  disimpan_at: string; ringkasan: RingkasanQty; ringkasan_nilai?: RingkasanNilai | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const numN = (v: unknown) => v === null || v === undefined || num(v);
const str = (v: unknown) => typeof v === "string" && v.length > 0;
const strN = (v: unknown) => v === null || v === undefined || typeof v === "string";

export function ringkasanQtyOk(v: unknown): v is RingkasanQty {
  return isRec(v) && ["jumlah_barang", "jumlah_dihitung", "jumlah_belum_dihitung", "jumlah_minus", "jumlah_plus", "jumlah_sama", "qty_minus", "qty_plus", "jumlah_bendera", "jumlah_bergerak_sejak_kunci"].every((k) => num(v[k])) && numN(v.jumlah_berubah);
}
function ringkasanNilaiOk(v: unknown): v is RingkasanNilai {
  return isRec(v) && ["hpp_minus", "hpp_plus", "hpp_neto", "jual_minus", "jual_plus", "jual_neto", "jumlah_hpp_kosong"].every((k) => num(v[k]));
}
function revisiOk(v: unknown, nilai: boolean): v is RevisiRingkas {
  if (!isRec(v) || !num(v.nomor) || (v.jenis !== "simpan" && v.jenis !== "edit") || !str(v.tanggal) || !strN(v.alasan) || !strN(v.disimpan_oleh_nama) || !str(v.disimpan_at) || !ringkasanQtyOk(v.ringkasan)) return false;
  // Peran tanpa hak nilai TIDAK boleh menerima kolom nilai sama sekali: jawaban yang memuatnya ditolak (jangan tampilkan).
  if (!nilai && "ringkasan_nilai" in v) return false;
  return !nilai || ringkasanNilaiOk(v.ringkasan_nilai) || v.ringkasan_nilai === null;
}
function barisOk(v: unknown, nilai: boolean): v is BarisLaporan {
  if (!isRec(v) || !UUID.test(String(v.item_id)) || !str(v.kode) || !str(v.nama) || !strN(v.satuan) || !num(v.qty_sistem) || !numN(v.qty_fisik) || !numN(v.selisih) || !num(v.stok_saat_simpan)
    || !num(v.terjual_sejak_kunci) || !num(v.masuk_sejak_kunci) || !strN(v.dikunci_at) || typeof v.belum_dihitung !== "boolean" || !Array.isArray(v.bendera) || !v.bendera.every((b) => typeof b === "string")) return false;
  const kolomNilai = ["hpp_satuan", "nilai_hpp", "hpp_sumber", "harga_jual", "nilai_jual"];
  if (!nilai) return !kolomNilai.some((k) => k in v);
  return numN(v.hpp_satuan) && numN(v.nilai_hpp) && strN(v.hpp_sumber) && numN(v.harga_jual) && numN(v.nilai_jual);
}

/** Jawaban baca_opname_laporan -> LaporanLengkap, atau null bila bentuknya tidak dikenal / ada kolom nilai yang tidak seharusnya ada. */
export function parseLaporan(raw: unknown): LaporanLengkap | null {
  if (!isRec(raw) || typeof raw.nilai_terlihat !== "boolean" || !isRec(raw.laporan) || !Array.isArray(raw.revisi_daftar) || !Array.isArray(raw.baris)) return null;
  const nilai = raw.nilai_terlihat;
  const l = raw.laporan;
  if (!UUID.test(String(l.id)) || !UUID.test(String(l.order_id)) || !str(l.no_bukti) || !str(l.tanggal) || (l.status !== "aktif" && l.status !== "batal") || !num(l.revisi_terakhir) || !UUID.test(String(l.warehouse_id))
    || !strN(l.no_opname) || !strN(l.gudang) || !strN(l.cabang) || !strN(l.dibuat_oleh_nama) || !str(l.dibuat_at) || !strN(l.batal_at) || !strN(l.batal_oleh_nama) || !strN(l.batal_alasan)) return null;
  if (!raw.revisi_daftar.every((r) => revisiOk(r, nilai)) || !revisiOk(raw.revisi, nilai) || !raw.baris.every((b) => barisOk(b, nilai))) return null;
  return raw as unknown as LaporanLengkap;
}

export function parseDaftar(raw: unknown): { total: number; baris: LaporanDaftarBaris[] } | null {
  if (!isRec(raw) || !num(raw.total) || !Array.isArray(raw.baris)) return null;
  for (const r of raw.baris) {
    if (!isRec(r) || !UUID.test(String(r.laporan_id)) || !UUID.test(String(r.order_id)) || !str(r.no_bukti) || !str(r.tanggal) || (r.status !== "aktif" && r.status !== "batal") || !num(r.revisi_terakhir) || !ringkasanQtyOk(r.ringkasan)) return null;
  }
  return raw as unknown as { total: number; baris: LaporanDaftarBaris[] };
}

/** Jawaban simpan/ubah/batalkan -> ringkasan hasil, atau null bila bentuknya tidak dikenal. */
export function parseHasilAksi(raw: unknown): { laporan_id: string; no_bukti: string; revisi?: number; status: string; already_saved?: boolean; tidak_berubah?: boolean; sudah_batal?: boolean } | null {
  if (!isRec(raw) || !UUID.test(String(raw.laporan_id)) || !str(raw.no_bukti) || typeof raw.status !== "string") return null;
  return raw as never;
}

/** Pesan database -> kalimat tanpa kode (kode dikenal saja); selain itu null. */
export function pesanLaporan(message: string | null | undefined): string | null {
  const text = String(message ?? "");
  for (const kode of Object.values(KODE_LAPORAN)) if (text.startsWith(`${kode}:`)) return text.slice(kode.length + 1).trim();
  // Petugas SO (PR #662): simpan laporan menulis hitungan baru atas nama pemanggil; saat SO mewajibkan petugas database menolak dengan OPNAME_PETUGAS_WAJIB.
  return pesanPetugas(text);
}

/** Pesan untuk kegagalan RPC: hanya kode bisnis yang dikenal dan 42501/P0001 yang diteruskan; sisanya kalimat umum (tidak membocorkan detail). */
export function pesanGalatRpc(error: { code?: string | null; message?: string | null } | null | undefined): string {
  if (!error) return PESAN_LAPORAN_UMUM;
  if (error.code === "P0001" || error.code === "42501") return pesanLaporan(error.message) ?? (error.code === "42501" ? "Anda tidak punya hak untuk tindakan ini atau laporan tidak ditemukan." : (String(error.message ?? "").trim() || PESAN_LAPORAN_UMUM));
  return PESAN_LAPORAN_UMUM;
}

/** Baca laporan satu perintah. null = tidak ada / tidak boleh dilihat (tanpa membedakan). Throw hanya untuk jawaban rusak. */
export async function bacaLaporanOrder(db: Pick<SupabaseClient, "rpc">, orderId: string, revisi?: number): Promise<LaporanLengkap | null> {
  const { data, error } = await db.rpc("baca_opname_laporan", { p_laporan_id: null, p_order_id: orderId, p_revisi: revisi ?? null });
  if (error) {
    // 42501 = tidak ada / tidak boleh dilihat; PGRST202 / 42883 = fungsi belum terpasang di database (aplikasi lebih dulu dari migrasi): layar lama tetap tampil.
    if (error.code === "42501" || error.code === "PGRST202" || error.code === "42883") return null;
    throw new Error(PESAN_LAPORAN_UMUM);
  }
  const parsed = parseLaporan(data);
  if (!parsed) throw new Error(PESAN_LAPORAN_UMUM);
  return parsed;
}

export const rupiah = (n: number | null | undefined) => (n === null || n === undefined ? "—" : (n < 0 ? "−Rp " : "Rp ") + Math.abs(Math.round(n)).toLocaleString("id-ID"));
export const angka = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("id-ID", { maximumFractionDigits: 3 }));

export const LABEL_BENDERA: Record<string, string> = {
  belum_dihitung: "Belum dihitung",
  bergerak_sejak_kunci: "Stok bergerak sejak dikunci",
  hpp_kosong: "Modal tak ditemukan",
  tanpa_harga: "Barang tanpa harga",
  stok_kurang_dari_selisih: "Stok sekarang kurang dari selisih",
};

/** Apakah pengguna ini OWNER aktif? Hanya untuk MENAMPILKAN tombol ubah/batal; database (ubah/batalkan_opname_laporan) tetap yang memutuskan. Gagal baca = false. */
export async function penggunaOwner(db: Pick<SupabaseClient, "from">, userId: string): Promise<boolean> {
  try {
    const { data } = await db.from("profiles").select("role,is_active").eq("id", userId).maybeSingle();
    return !!data && (data as { role?: string; is_active?: boolean }).role === "OWNER" && (data as { is_active?: boolean }).is_active !== false;
  } catch { return false; }
}
