// Bentuk mentah hasil fungsi database marketing_dashboard_* untuk uji (kunci sama dengan migrasi 20261222350000).
export const CAB = "11111111-1111-4111-8111-111111111111";

export const pelangganMentah = (u: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null, tidur_hari: 90, acuan: "2026-12-01", lihat_omzet: true,
  aktif: 100, baru: 30, lama: 70, repeat: 25, trx: 140, omzet: 14_000_000, tidur: 12, tidur_bucket: { "60": 40, "90": 12, "180": 0 },
  periode_lalu: { dari: "2026-10-01", sampai: "2026-10-31", aktif: 80, kembali: 20 },
  tren_mingguan: false,
  tren: [{ t: "2026-11-01", aktif: 5, baru: 2, trx: 6, omzet: 600_000 }, { t: "2026-11-02", aktif: 8, baru: 3, trx: 9, omzet: 900_000 }, { t: "2026-11-03", aktif: 0, baru: 0, trx: 0, omzet: 0 }],
  detail_jenis: null, detail_total: 0, detail: [],
  ...u,
});

const blokPromo = (n: number, dipakai: number, omzet: number | null, nama: string) => ({
  jumlah: n, dipakai, omzet, diskon: omzet === null ? null : 50_000, rata: omzet === null || dipakai === 0 ? null : omzet / dipakai,
  baris: n === 0 ? [] : [{ kunci: nama, nama, tipe: "Persen 10%", status: "aktif", dipakai, baris_kena: dipakai + 1, omzet, diskon: omzet === null ? null : 50_000, rata: omzet === null || dipakai === 0 ? null : omzet / dipakai }],
});
export const promoMentah = (u: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null, lihat_omzet: true, dokumen: 500, omzet_dokumen: 50_000_000, aktif_tanpa_pakai: { promo: 2, voucher: 1 },
  blok: { promo: blokPromo(1, 10, 1_000_000, "Diskon Natal"), voucher: blokPromo(1, 5, 500_000, "VCR-AKHIR"), kampanye: blokPromo(0, 0, 0, "-") },
  ...u,
});

const barisTerlaris = (nama: string, qty: number, omzet: number | null, layanan = false) => ({ kunci: nama, nama, qty, trx: qty, layanan, omzet });
const bagianTerlaris = (omzet: number | null) => ({
  qty: 30, omzet, jumlah_barang: 2,
  per_qty: [barisTerlaris("Whiskas 1kg", 20, omzet === null ? null : 800_000), barisTerlaris("Grooming kucing", 10, omzet === null ? null : 1_500_000, true)],
  per_omzet: omzet === null ? [] : [barisTerlaris("Grooming kucing", 10, 1_500_000, true), barisTerlaris("Whiskas 1kg", 20, 800_000)],
});
export const terlarisMentah = (u: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null, bagian: "semua", lihat_omzet: true, biaya_lain: { baris: 3, omzet: 45_000 },
  bagian_hasil: { semua: bagianTerlaris(2_300_000), Petshop: bagianTerlaris(800_000), Klinik: bagianTerlaris(1_500_000) },
  ...u,
});

export const metrikMentah = (kunci: string, u: Record<string, unknown> = {}) => ({
  kunci, label: kunci, unik: 10, kontak: 12, menjawab: 6, tertarik: 3, nanti: 2, tidak_berminat: 1, tidak_diangkat: 3, nomor_salah: 1, diingatkan: 4, selesai_manual: 1,
  matang: 8, belum_matang: 2, matang_menjawab: 5, matang_diingatkan: 3, matang_belum_diingatkan: 5, kembali: 4, kembali_belum_matang: 1, kembali_menjawab: 3, kembali_tidak_menjawab: 1,
  kembali_diingatkan: 2, kembali_belum_diingatkan: 2, booking: 0, booking_datang: 0, omzet: 1_000_000,
  jenis_transaksi: { vaksin: { pelanggan: 1, omzet: 400_000 }, grooming: { pelanggan: 1, omzet: 200_000 }, berobat: { pelanggan: 1, omzet: 300_000 }, produk: { pelanggan: 1, omzet: 100_000 } },
  ...u,
});
export const hasilMentah = (u: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null, hari: 14, hari_ini: "2026-12-01", lihat_omzet: true, kontak_tercatat_semua_waktu: 12, booking_tabel: 0,
  kontak: {
    total: metrikMentah("total"), per_jenis: [metrikMentah("lama_tidak_balik", { label: "lama_tidak_balik" }), metrikMentah("grooming", { unik: 2, matang: 0, kembali: 0, menjawab: 0, matang_menjawab: 0 })],
    per_cabang: [metrikMentah("c1", { label: "Kamo Ciawi" })], per_staf: [metrikMentah("s1", { label: "Siti" })],
    pembanding_lama: { populasi: 200, matang: true, kembali: 20, omzet: 900_000 },
  },
  klinik: {
    total: metrikMentah("total", { unik: 50, diingatkan: 30, matang: 40, kembali: 10, kembali_diingatkan: 8, matang_diingatkan: 25, kembali_belum_diingatkan: 2, matang_belum_diingatkan: 15, omzet: 5_000_000 }),
    per_jenis: [metrikMentah("Kontrol", { label: "Kontrol" })], per_cabang: [metrikMentah("c1", { label: "Kamo Ciawi" })], jadwal: 55,
  },
  detail_kontak: [], detail_klinik: [],
  ...u,
});

export const hasilKosong = () => hasilMentah({
  kontak_tercatat_semua_waktu: 0,
  kontak: {
    total: metrikMentah("total", { unik: 0, kontak: 0, menjawab: 0, tertarik: 0, nanti: 0, tidak_berminat: 0, tidak_diangkat: 0, nomor_salah: 0, matang: 0, belum_matang: 0, matang_menjawab: 0, kembali: 0, kembali_belum_matang: 0,
      kembali_menjawab: 0, kembali_tidak_menjawab: 0, omzet: 0, jenis_transaksi: {} }),
    per_jenis: [], per_cabang: [], per_staf: [], pembanding_lama: { populasi: 0, matang: true, kembali: 0, omzet: 0 },
  },
});
