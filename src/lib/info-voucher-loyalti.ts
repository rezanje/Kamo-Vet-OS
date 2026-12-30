// Teks kolom pembayaran untuk voucher grooming gratis (LYLV-): baris grooming MANA yang dipotong dan berapa. Hanya menerangkan angka yang sudah dihitung layar;
// tidak menghitung potongan. Nama layanan hanya ditulis bila database menyebut barisnya (tidak ditebak dari isi keranjang).
import type { PraLoyalti } from "./use-loyalti-layar";

export const CATATAN_LYL_SATU_GROOMING = "Hanya memotong 1 grooming; obat dan layanan lain tetap dibayar.";
export const CATATAN_LYL_BELUM_DIHITUNG = "Kode grooming gratis: potongannya (satu grooming termurah milik pemilik ini) dihitung saat disimpan; total di layar belum memotongnya.";
export const CATATAN_LYL_TANPA_BARIS = "Voucher grooming gratis belum bisa dipakai: perlu 1 baris grooming yang ikut program, tanpa promo atau diskon lain.";
/** Bayar serombongan: layar tidak memegang baris per hewan, jadi layanan dan jumlahnya tidak disebut. */
export const CATATAN_LYL_ROMBONGAN = "Voucher grooming gratis: hanya memotong 1 grooming termurah (tanpa promo atau diskon lain) dari semua hewan; obat dan layanan lain tetap dibayar. Potongannya dihitung saat disimpan; total di layar belum memotongnya.";

export type InfoVoucherLoyalti =
  | { status: "memotong"; judul: string; potongan: number; catatan: string }
  | { status: "tanpa_baris" | "belum_dihitung"; catatan: string };

/** `potongan` = potongan voucher yang benar-benar dipakai layar; `namaLayanan` = nama baris yang disebut database (null bila tidak disebut). */
export function infoVoucherLoyalti(a: { pra: PraLoyalti | null; potongan: number; namaLayanan: string | null | undefined }): InfoVoucherLoyalti {
  if (a.potongan > 0) {
    const nama = a.namaLayanan?.trim();
    return { status: "memotong", judul: `Voucher grooming gratis${nama ? ` \u00b7 ${nama}` : ""}`, potongan: a.potongan, catatan: CATATAN_LYL_SATU_GROOMING };
  }
  // "Tidak ada baris layak" hanya dikatakan bila database memang sudah menjawab begitu; menunggu / gagal membaca bukan alasan penolakan.
  if (a.pra?.terjawab && a.pra.baris === null) return { status: "tanpa_baris", catatan: CATATAN_LYL_TANPA_BARIS };
  return { status: "belum_dihitung", catatan: CATATAN_LYL_BELUM_DIHITUNG };
}
