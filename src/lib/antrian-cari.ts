import { bersihkanKueriPelanggan, filterCariPelanggan } from "@/lib/pelanggan-cari";

/**
 * Pencarian pasien di Antrian Pasien (Andri 28 Nov 2026: "tolong tambahan juga menu pencarian pasien antrian").
 *
 * Satu kata kunci dicocokkan ke: nama hewan, nama pemilik, nomor HP pemilik (0812.. = +62 812.. = 62812..,
 * tanda baca diabaikan), nomor antrian (mis. CMGG-A001), nomor rekam medis lama (hasil impor) dan
 * No. ID pasien (PET-yymmdd-XXXX yang tampil di detail antrian).
 *
 * Pencocokan dilakukan di database dalam SATU bacaan kunjungan yang sama (tanpa putaran tambahan):
 * pemilik dan hewan di-embed dengan alias khusus pencarian lalu disaring `or` PostgREST
 * (`cari_pemilik.not.is.null` = pemiliknya cocok). Saringan tanggal/cabang/status layar tetap berlaku.
 */
export const MIN_CARI_ANTRIAN = 2;
/** Batas hasil saat mencari di semua tanggal (terbaru dulu). */
export const BATAS_CARI_SEMUA_TANGGAL = 100;
export const ALIAS_PEMILIK = "cari_pemilik";
export const ALIAS_HEWAN = "cari_hewan";
/** Kolom tambahan untuk pencarian; hanya ikut di-select saat ada kata kunci. */
export const KOLOM_CARI_ANTRIAN = `${ALIAS_PEMILIK}:customers(id), ${ALIAS_HEWAN}:pets(id)`;

export type FilterCariAntrian = {
  /** Kata kunci yang sudah dibersihkan (untuk ditampilkan). */
  kueri: string;
  /** `or` untuk embed pemilik (nama / HP). */
  pemilik: string;
  /** `or` untuk embed hewan (nama / No. ID pasien). */
  hewan: string;
  /** `or` tingkat kunjungan. */
  kunjungan: string;
};

/**
 * No. ID pasien PET-<yymmdd tanggal daftar hewan (UTC)>-<4 karakter awal id hewan>, lihat
 * src/app/(app)/klinik/antrian/[id]/page.tsx. Dikembalikan sebagai saringan rentang id + tanggal.
 */
export function filterKodePasien(raw: string): string | null {
  const m = /^PET-?(\d{2})(\d{2})(\d{2})-?([0-9a-f]{4})$/i.exec(String(raw ?? "").trim());
  if (!m) return null;
  const [, yy, mm, dd, hex] = m;
  const awal = new Date(Date.UTC(2000 + Number(yy), Number(mm) - 1, Number(dd)));
  if (awal.getUTCMonth() !== Number(mm) - 1 || awal.getUTCDate() !== Number(dd)) return null;
  const akhir = new Date(awal.getTime() + 86_400_000);
  const h = hex.toLowerCase();
  return `and(id.gte.${h}0000-0000-0000-0000-000000000000,id.lte.${h}ffff-ffff-ffff-ffff-ffffffffffff,`
    + `created_at.gte.${awal.toISOString()},created_at.lt.${akhir.toISOString()})`;
}

/** null = kata kunci kosong/terlalu pendek: tampilkan daftar seperti biasa. */
export function filterCariAntrian(raw: string | null | undefined): FilterCariAntrian | null {
  const kueri = bersihkanKueriPelanggan(String(raw ?? ""));
  if (kueri.length < MIN_CARI_ANTRIAN) return null;
  const pemilik = filterCariPelanggan(String(raw ?? ""));
  if (!pemilik) return null;
  const pola = `"*${kueri}*"`;
  const kode = filterKodePasien(kueri);
  return {
    kueri,
    pemilik,
    hewan: [`name.ilike.${pola}`, ...(kode ? [kode] : [])].join(","),
    kunjungan: [
      `${ALIAS_PEMILIK}.not.is.null`,
      `${ALIAS_HEWAN}.not.is.null`,
      `queue_number.ilike.${pola}`,
      `legacy_record_no.ilike.${pola}`,
    ].join(","),
  };
}

type QueryCari<Q> = {
  or(filters: string, options?: { referencedTable?: string }): Q;
};

/** Terapkan saringan pencarian ke bacaan `visits` yang select-nya memuat KOLOM_CARI_ANTRIAN. */
export function terapkanCariAntrian<Q extends QueryCari<Q>>(query: Q, f: FilterCariAntrian): Q {
  return query
    .or(f.pemilik, { referencedTable: ALIAS_PEMILIK })
    .or(f.hewan, { referencedTable: ALIAS_HEWAN })
    .or(f.kunjungan);
}
