// Teks konfirmasi sebelum SO benar-benar disimpan. Dipisah dari tampilan supaya mudah diuji.
// SO global memposting stok dan jurnal (tidak bisa dibatalkan dari layar ini); SO sebagian hanya menyimpan laporan (stok/jurnal tidak berubah).

export type RingkasanSimpan = {
  /** barang yang ikut dikirim (terkunci + terisi) */
  dihitung: number;
  /** selisih kurang / lebih; null = layar tidak menampilkan stok sistem (layar lama), server yang menghitung */
  kurang: number | null;
  lebih: number | null;
};

export type TeksKonfirmasi = { judul: string; peringatan: string; ringkasan: string; labelYa: string; labelBatal: string };

export function teksKonfirmasiSimpan(laporan: boolean, r: RingkasanSimpan): TeksKonfirmasi {
  const hitung = `${r.dihitung} barang dihitung`;
  const selisih = r.kurang === null || r.lebih === null
    ? `${hitung}. Selisih terhadap stok sistem dihitung sistem saat disimpan.`
    : `${hitung}, ${r.kurang} selisih kurang, ${r.lebih} lebih.`;
  return laporan
    ? {
        judul: "Simpan laporan SO?",
        peringatan: "Stok dan jurnal tidak berubah. Setelah disimpan, hanya Owner yang dapat mengubah atau membatalkan laporan.",
        ringkasan: selisih, labelYa: "Ya, simpan laporan", labelBatal: "Batal",
      }
    : {
        judul: "Simpan hasil SO?",
        peringatan: "Stok dan jurnal akan berubah. Barang yang tidak dihitung tidak diubah.",
        ringkasan: selisih, labelYa: "Ya, simpan", labelBatal: "Batal",
      };
}
