// Kolom "Kasir" (orang yang menginput transaksi) di Rincian Penjualan per Transaksi.
// Nama yang tersimpan di dokumen (cashier_name, dicatat saat transaksi) dipakai lebih dulu karena itu
// nama yang berlaku waktu itu; kalau kosong, dicari dari akun penginputnya. Tidak ada tebakan: kalau
// keduanya tidak ada (data lama, atau dokumen yang memang tidak mencatat penginput) hasilnya "-".
export const KASIR_KOSONG = "-";

export function namaKasir(
  nama: string | null | undefined,
  akunId: string | null | undefined,
  namaAkun: ReadonlyMap<string, string>,
): string {
  const tersimpan = typeof nama === "string" ? nama.trim() : "";
  if (tersimpan) return tersimpan;
  const akun = akunId ? namaAkun.get(akunId)?.trim() : "";
  return akun || KASIR_KOSONG;
}

/** Akun yang namanya perlu dicari: hanya dokumen tanpa nama tersimpan. */
export function akunTanpaNama(baris: { nama: string | null | undefined; akunId: string | null | undefined }[]): string[] {
  return baris.flatMap((b) => (typeof b.nama === "string" && b.nama.trim()) || !b.akunId ? [] : [b.akunId]);
}
