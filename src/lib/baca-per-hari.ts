/**
 * Baca dokumen per potongan tanggal (WIB), bukan satu rentang panjang berhalaman.
 * Tiap halaman dari rentang sebulan menghitung ulang SEMUA baris dan melewati baris halaman sebelumnya, semuanya dengan
 * pemeriksaan cabang per baris: Des 2026 (±15 ribu struk) = ±31 halaman yang masing-masing bisa melewati batas 8 detik.
 * Per hari (maks. ±620 struk) tiap baris hanya diperiksa beberapa kali dan satu query tetap kecil, berapa pun panjang rentangnya.
 */
import { petaBerbatas } from "./konkuren-batas";
import { rentangHari } from "./laporan-struk-kasir";

/** Sampai sebanyak ini potongannya per hari; rentang lebih panjang memakai potongan lebih lebar, bukan ribuan query. */
const MAKS_POTONGAN = 62;
const BERSAMAAN = 4;

export function potonganTanggal(dari: string, sampai: string): { dari: string; sampai: string }[] {
  const hari = Math.round((Date.parse(`${sampai}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / 86_400_000) + 1;
  return rentangHari(dari, sampai, Math.max(1, Math.ceil(hari / MAKS_POTONGAN)));
}

/**
 * Hasil berurutan dari potongan TERBARU ke terlama. `baca` wajib mengembalikan potongannya lengkap atau melempar;
 * satu potongan gagal = seluruh bacaan gagal, tidak pernah hasil sebagian. `lewatBatas` dipanggil (harus melempar)
 * begitu jumlah baris melebihi `maksBaris`.
 */
export async function bacaPerTanggal<T extends { id: string }>(
  dari: string, sampai: string,
  baca: (potongan: { dari: string; sampai: string }) => Promise<T[]>,
  batas?: { maksBaris: number; lewatBatas: () => never },
): Promise<T[]> {
  let jumlah = 0;
  const hasil = await petaBerbatas(potonganTanggal(dari, sampai).reverse(), BERSAMAAN, async (potongan) => {
    const rows = await baca(potongan);
    jumlah += rows.length;
    if (batas && jumlah > batas.maksBaris) batas.lewatBatas();
    return rows;
  });
  const semua = hasil.flat();
  if (new Set(semua.map((row) => row.id)).size !== semua.length) throw new Error("Data berubah saat dibaca: dokumen terbaca dua kali. Muat ulang.");
  return semua;
}
