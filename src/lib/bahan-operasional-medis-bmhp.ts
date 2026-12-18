// SEKSI TERPISAH (mengubah alur klinik yang ada; perlu izin Reza): pemilih BMHP menyembunyikan barang yang database akan menolak.
// Daftar id dari fungsi database bahan_ops_medis_bmhp_diblokir(): KOSONG selama fitur Bahan Operasional Medis belum diaktifkan,
// jadi sebelum Owner mengaktifkan, BMHP persis seperti semula. Gagal baca (migrasi belum terpasang, galat jaringan) = daftar kosong:
// pemilih tidak menyembunyikan apa pun dan database tetap menolak komponen BMHP baru yang terlarang (trigger k03).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadBmhpDiblokir(client: any): Promise<string[]> {
  try {
    const res = await client.rpc("bahan_ops_medis_bmhp_diblokir");
    if (!res || res.error || !Array.isArray(res.data)) return [];
    return (res.data as unknown[]).filter((id): id is string => typeof id === "string");
  } catch { return []; }
}

/** Barang untuk pemilih BMHP: yang terblokir (hanya Bahan Operasional, fitur aktif) tidak ditawarkan. Penjualan obat tidak memakai ini. */
export function tanpaBmhpTerblokir<T extends { bmhp_diblokir?: boolean }>(items: readonly T[]): T[] {
  return items.filter(item => !item.bmhp_diblokir);
}
