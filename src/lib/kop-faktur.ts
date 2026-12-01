import type { IdentitasKop } from "@/lib/cabang-identitas-server";

export type KopFaktur = {
  /** Judul utama kop: nama perusahaan bila diisi di Pengaturan, kalau tidak nama cabang PENERBIT faktur. */
  nama: string;
  /** Nama cabang penerbit di bawah nama perusahaan; null bila judul utama sudah nama cabang (tidak diulang). */
  cabang: string | null;
  alamat: string | null;
  telepon: string | null;
  npwp: string | null;
};

const TEKS = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/**
 * Aturan kop faktur penjualan (satu tempat, dipakai halaman cetak dan layar):
 * - cabang = cabang PENERBIT faktur (sales_invoices.branch_id), bukan cabang yang sedang dipilih pengguna;
 * - alamat: alamat cabang bila diisi, kalau kosong memakai alamat perusahaan (Pengaturan > Perusahaan);
 * - telepon: telepon cabang saja (perusahaan tidak punya kolom telepon);
 * - NPWP: NPWP perusahaan bila diisi.
 * `namaCabang` sudah berupa teks final (printBranchHeading).
 */
export function susunKopFaktur(
  namaCabang: string,
  identitas: Pick<IdentitasKop, "alamat" | "telepon">,
  perusahaan: { nama_perusahaan?: string | null; alamat?: string | null; npwp?: string | null } | null | undefined,
): KopFaktur {
  const namaPerusahaan = TEKS(perusahaan?.nama_perusahaan);
  return {
    nama: namaPerusahaan ?? namaCabang,
    cabang: namaPerusahaan ? namaCabang : null,
    alamat: TEKS(identitas.alamat) ?? TEKS(perusahaan?.alamat),
    telepon: TEKS(identitas.telepon),
    npwp: TEKS(perusahaan?.npwp),
  };
}
