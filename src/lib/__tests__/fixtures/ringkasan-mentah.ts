// Bentuk mentah hasil fungsi database dashboard_ringkasan_transaksi (v2: akun tampungan + pecahan Petshop/Klinik), dipakai bersama oleh uji kartu/loader.
// Angka dibuat saling cocok: omzet = berpemilik + tampungan + tanpa pemilik, total = Petshop + Klinik, unik gabungan = unik Petshop + unik Klinik - keduanya.
export const nol = { trx: 0, omzet: 0 };
export const KANAL_NOL = { POS: nol, Online: nol, Klinik: nol, Grosir: nol };

export const cakupanKosong = (ubah: Record<string, unknown> = {}) => ({
  trx: 0, omzet: 0, trx_berpemilik: 0, omzet_berpemilik: 0, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0,
  pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0, top: [] as unknown[], ...ubah,
});

export const KOSONG = {
  kanal: KANAL_NOL, ...cakupanKosong(), pelanggan_keduanya: 0, kunjungan_klinik: 0, kunjungan_hewan: 0,
  bagian: { Petshop: cakupanKosong(), Klinik: cakupanKosong() },
};

export const mentah = (ubah: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null,
  kanal: { POS: { trx: 8, omzet: 900000 }, Online: { trx: 2, omzet: 200000 }, Klinik: { trx: 8, omzet: 1_200_000 }, Grosir: nol },
  trx: 18, omzet: 2_300_000,
  trx_berpemilik: 12, omzet_berpemilik: 1_800_000,
  trx_tampungan: 2, omzet_tampungan: 300000,
  trx_tanpa_pemilik: 4, omzet_tanpa_pemilik: 200000,
  pelanggan_unik: 6, pelanggan_baru: 2, pelanggan_lama: 4, pelanggan_keduanya: 1,
  kunjungan_klinik: 4, kunjungan_hewan: 8,
  top: [{ customer_id: "c1", nama: "Ibu Ani", trx: 5, omzet: 900000 }, { customer_id: "c2", nama: "Pak Budi", trx: 3, omzet: 450000 }],
  bagian: {
    Petshop: cakupanKosong({
      trx: 10, omzet: 1_100_000, trx_berpemilik: 6, omzet_berpemilik: 700000, trx_tampungan: 2, omzet_tampungan: 300000, trx_tanpa_pemilik: 2, omzet_tanpa_pemilik: 100000,
      pelanggan_unik: 4, pelanggan_baru: 1, pelanggan_lama: 3,
      top: [{ customer_id: "c2", nama: "Pak Budi", trx: 3, omzet: 450000 }],
    }),
    Klinik: cakupanKosong({
      trx: 8, omzet: 1_200_000, trx_berpemilik: 6, omzet_berpemilik: 1_100_000, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 2, omzet_tanpa_pemilik: 100000,
      pelanggan_unik: 3, pelanggan_baru: 1, pelanggan_lama: 2,
      top: [{ customer_id: "c1", nama: "Ibu Ani", trx: 5, omzet: 900000 }],
    }),
  },
  ...ubah,
});
