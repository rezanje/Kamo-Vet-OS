// Hak lihat laporan HPP mengikuti PENGATURAN PERAN (Akses Grup), bukan daftar peran yang ditulis di kode.
//
// Permintaan Andri (23 Des 2026): "aksesnya tetap harus sesuai dengan ROLE. kalau kita set role tersebut bisa buka akses berarti memang bisa lihat".
//
// Mengapa BUKAN cukup "modul Laporan + sub-menu Nilai persediaan": peran ADMIN/DOCTOR/ADMIN_UMUM sudah lolos `bolehBukaPath` untuk
// /laporan/nilai-persediaan (ADMIN sudah mencentangnya, DOCTOR/ADMIN_UMUM bawaannya semua modul). Hanya daftar peran di kode yang
// menutupnya. Kalau daftar itu dibuang begitu saja, nilai persediaan (HPP) langsung terbuka untuk puluhan akun saat deploy.
// Karena itu dipakai SAKLAR EKSPLISIT, izin khusus Akses Grup yang bawaannya MATI untuk semua peran selain OWNER dan FINANCE
// (pola yang sama dengan okr.lihat / kasir.jual_bawah_modal): `laporan.lihat_nilai_persediaan`.
//
// Hak akhir = (OWNER/FINANCE: aturan lama persis) ATAU (izin khusus dicentang Owner DAN modul/sub-menu laporan peran itu mengizinkan jalurnya).
//
// Yang SENGAJA tidak dilonggarkan (database memang menolak selain OWNER/FINANCE, melonggarkannya = ubah gerbang HPP, butuh ACC terpisah):
// HPP & Margin Racikan (report_compound_ingredients), Hasil Stok Opname (read_opname_price_report/recap), Closing HPP, nilai historis.
import type { SupabaseClient } from "@supabase/supabase-js";

export const AKSI_LIHAT_NILAI_PERSEDIAAN = "laporan.lihat_nilai_persediaan";
export const FUNGSI_LIHAT_NILAI_PERSEDIAAN = "hpp_nilai_persediaan_allowed";
export const JALUR_NILAI_PERSEDIAAN = "/laporan/nilai-persediaan";

/** Peran yang selalu boleh sejak dulu (perilaku lama, tidak berubah). */
export const PERAN_HPP_BAWAAN: readonly string[] = ["OWNER", "FINANCE"];

/** Jalur laporan HPP → izin Akses Grup yang membukanya untuk peran lain. Jalur yang tidak terdaftar = hanya OWNER/FINANCE. */
export const AKSI_HPP_PER_JALUR: Readonly<Record<string, string>> = {
  [JALUR_NILAI_PERSEDIAAN]: AKSI_LIHAT_NILAI_PERSEDIAAN,
};

/**
 * Apakah `role` boleh melihat laporan HPP di `path` menurut pengaturan peran?
 * Gagal tertutup: galat apa pun, fungsi database belum ada (aplikasi dirilis lebih dulu), atau jawaban selain `true` = TIDAK.
 * Tidak pernah melempar. Pemanggil tetap wajib memeriksa akun aktif dan `bolehBukaPath` (batas modul/sub-menu peran).
 */
export async function bolehLihatHppDiJalur(client: Pick<SupabaseClient, "rpc">, role: string, path: string): Promise<boolean> {
  if (PERAN_HPP_BAWAAN.includes(role)) return true;
  if (!Object.prototype.hasOwnProperty.call(AKSI_HPP_PER_JALUR, path)) return false;
  try {
    const { data, error } = await client.rpc(FUNGSI_LIHAT_NILAI_PERSEDIAAN);
    return !error && data === true;
  } catch {
    return false;
  }
}
