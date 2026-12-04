// Konfigurasi Insentif Dokter — kategori & persentase per dokter, dan nominal tetap per item (kategori A dan B).
//
// Sumber: Insentif_new.xlsx (Mba Anisa / Finance, 1 Des 2026). Dibentuk dari berkas itu apa adanya:
// nama dokter dan nama item TIDAK dirapikan di sini; pencocokan ke karyawan dan ke nama item penjualan
// dinormalisasi di src/lib/insentif-dokter.ts (huruf besar/kecil, titik, spasi ganda).
//
// Aturan (lihat insentif-dokter.ts):
//   - Kategori V, X, Y, Z : insentif = `persen` x omset (netto) dokter itu PER CABANG.
//   - Kategori A, B       : insentif = nominal tetap per item (kolom A atau B pada INSENTIF_ITEM_NOMINAL) x qty.
//                           `persen` pada dokter A/B hanya salinan dari berkas sumber dan tidak dipakai menghitung.
//
// Dua jenis pembaruan nama/nominal dari Mba Anisa:
//   1. TABEL ALIAS (INSENTIF_ALIAS_ITEM, di bawah): nama item di SISTEM (yang tercetak di invoice) -> nama item pada
//      DAFTAR insentif di atas. Pencocokan: alias dulu, lalu nama persis (setelah normalisasi). Nama yang sudah
//      beralias tidak lagi ditandai "mirip" dan tidak muncul di daftar item yang belum ada di daftar.
//   1b. TABEL ALIAS PER CABANG (INSENTIF_ALIAS_ITEM_CABANG, paling bawah): sama seperti alias, tetapi hanya untuk dokumen
//      satu cabang (id cabang + nama sistem). Urutan pencocokan: alias cabang -> alias umum -> nama persis.
//   2. Nominal tetap tambahan: cukup tambah baris di INSENTIF_ITEM_NOMINAL (lihat blok "Grooming" di ujung daftar).
//
// CARA MEMPERBARUI: ubah kategori/persen dokter atau nominal item di berkas ini (satu baris per dokter / item),
// jalankan `npx vitest run src/lib/__tests__/insentif-dokter` (tes memeriksa kategori sah, persen V/X/Y/Z > 0,
// nama item unik setelah normalisasi), lalu ajukan PR. Perubahan di sini butuh rilis aplikasi; belum ada layar
// pengaturannya di database.

export type KategoriInsentif = "A" | "B" | "V" | "X" | "Y" | "Z";

export type DokterInsentifConfig = { nama: string; kategori: KategoriInsentif; persen: number };
export type ItemNominalConfig = { item: string; A: number; B: number };
/** `sistem` = nama item di sistem/invoice; `daftar` = nama item pada INSENTIF_ITEM_NOMINAL (harus ada di sana). */
export type AliasItemConfig = { sistem: string; daftar: string };
/**
 * Alias KHUSUS satu cabang: sama dengan AliasItemConfig tetapi hanya berlaku untuk dokumen cabang `cabangId`
 * (branches.id; `cabang` hanya label untuk manusia/pesan, tidak dipakai mencocokkan).
 */
export type AliasItemCabangConfig = AliasItemConfig & { cabangId: string; cabang: string };

export const INSENTIF_DOKTER: readonly DokterInsentifConfig[] = [
  { nama: "DRH. ANLISIA RAHMAWATI", kategori: "B", persen: 0.3 },
  { nama: "DRH. SUCI KHARISMA", kategori: "X", persen: 0.105 },
  { nama: "DRH. ERVI JULIANI", kategori: "B", persen: 0.3 },
  { nama: "DRH. HANDITYA", kategori: "B", persen: 0.3 },
  { nama: "DRH. RAHMI MAULIDYA PUTRANTY", kategori: "A", persen: 0.2 },
  { nama: "DRH. NISA BILA SABRINA", kategori: "V", persen: 0.12 },
  { nama: "DRH. HEPPY FANI KRISMANINGRUM", kategori: "A", persen: 0.2 },
  { nama: "DRH. CORNELIA ISTYANI HAPSARI", kategori: "A", persen: 0.2 },
  { nama: "DRH. NURSETA RAIS MAHENDRA", kategori: "A", persen: 0.2 },
  { nama: "DRH. MOHAMMAD FARHAN FAUZAN", kategori: "A", persen: 0.2 },
  { nama: "DRH. DITA PRATAMA PUTRI", kategori: "A", persen: 0.2 },
  { nama: "DRH RAIS HAMIDY", kategori: "B", persen: 0.3 },
  { nama: "DRH. RIVAL AIMAR", kategori: "A", persen: 0.2 },
  { nama: "DRH. ZAKIY AL AZMI ZEIN", kategori: "A", persen: 0.2 },
  { nama: "DRH. NOVIA NUR ISKANDARI", kategori: "X", persen: 0.105 },
  { nama: "DRH MAHARANI NURUL NISA", kategori: "Z", persen: 0.07 },
  { nama: "DRH. RAINALDY AL AZIZ", kategori: "Z", persen: 0.07 },
  { nama: "DRH. ILHAM", kategori: "X", persen: 0.105 },
  { nama: "DRH LUTHFIYYAH INDAH PERTIWI", kategori: "Z", persen: 0.07 },
  { nama: "DRH MEGASAKTI ELNO OKTALIA", kategori: "Y", persen: 0.0875 },
  { nama: "DRH DIAN ASTUTI", kategori: "Z", persen: 0.07 },
  { nama: "DRH OLIVIA HAFIZAH FITRI", kategori: "Z", persen: 0.07 },
  { nama: "DRH MUKHAMMAD FAHMI SOBRI", kategori: "Y", persen: 0.0875 },
  { nama: "DRH DIAH SEKAR ARUM", kategori: "Y", persen: 0.0875 },
  { nama: "DRH RD SRI PRAMESTI HANDAYANI PRAPTA PRATIWI", kategori: "Z", persen: 0.07 },
  { nama: "DRH MARCELINA RENATA ANINDYASWARI", kategori: "Z", persen: 0.07 },
  { nama: "DRH DIAN MAULIA UTAMI", kategori: "Z", persen: 0.07 },
  // Mba Anisa 2 Des 2026: dokter ke-28, kategori Z (7% omset per cabang). Ejaan = employees.nama (id efd6af83-..., Aktif).
  { nama: "DRH ERINA BIDARI UTOMO", kategori: "Z", persen: 0.07 },
  // Mba Anisa 2 Des 2026: dokter ke-29, kategori Z. Ejaan = employees.nama (id e1e52780-..., Aktif, Panduraya). Karyawan BERBEDA dari
  // "DRH LUTHFIYYAH INDAH PERTIWI" (id 8f43ae65-..., Gerlong), yang tetap Z di atas.
  { nama: "DRH LUTHFIAH RUSYDA AINI", kategori: "Z", persen: 0.07 },
];

export const INSENTIF_ITEM_NOMINAL: readonly ItemNominalConfig[] = [
  { item: "Cabut Gigi", A: 12620.4, B: 18930.6 },
  { item: "Hematologi Hm5", A: 18000.0, B: 27000.0 },
  { item: "House call", A: 16000.0, B: 24000.0 },
  { item: "Infus IV", A: 13528.32, B: 20292.48 },
  { item: "Infus IV Emergency", A: 20234.08, B: 30351.12 },
  { item: "Infus SC", A: 2590.0, B: 3885.0 },
  { item: "Infus SC Emergency", A: 9952.0, B: 14928.0 },
  { item: "Injeksi Antibiotik", A: 4050.0, B: 6075.0 },
  { item: "Injeksi Antibiotik Emergency", A: 4860.0, B: 7290.0 },
  { item: "Injeksi Multivitamin", A: 4850.0, B: 7275.0 },
  { item: "Injeksi Multivitamin Emergency", A: 5820.0, B: 8730.0 },
  { item: "Injeksi Non antibiotik", A: 3450.0, B: 5175.0 },
  { item: "Injeksi Non antibiotik Emergency", A: 4140.0, B: 6210.0 },
  { item: "Injeksi Obat Bius 2kg", A: 2952.0, B: 4428.0 },
  { item: "Injeksi Obat Bius 3kg", A: 5820.0, B: 8730.0 },
  { item: "Injeksi Obat Bius 4-5kg", A: 5122.0, B: 7683.0 },
  { item: "Injeksi Obat Bius 6-8kg", A: 11990.0, B: 17985.0 },
  { item: "Injeksi Obat Bius emergency", A: 11990.0, B: 17985.0 },
  { item: "Jasa Konsultasi B", A: 8500.0, B: 12750.0 },
  { item: "Jasa Konsultasi D1 Cat Emergency", A: 18500.0, B: 27750.0 },
  { item: "Jasa Konsultasi D1 dan Surken Cat", A: 7500.0, B: 11250.0 },
  { item: "Jasa Konsultasi D1 dan Surken Dog", A: 14500.0, B: 21750.0 },
  { item: "Jasa Konsultasi D1 Dog Emergency", A: 28500.0, B: 42750.0 },
  { item: "Jasa konsultasi Exotic", A: 14500.0, B: 21750.0 },
  { item: "Jasa Konsultasi Lanjutan", A: 4500.0, B: 6750.0 },
  { item: "Kastrasi (dog) 0-5kg", A: 149587.44, B: 224381.16 },
  { item: "Kastrasi (dog) 10-15kg", A: 212599.2, B: 318898.8 },
  { item: "Kastrasi (dog) 15-30kg", A: 233586.4, B: 350379.6 },
  { item: "Kastrasi (dog) 5-10kg", A: 194959.2, B: 292438.8 },
  { item: "Kastrasi cat (bandung)", A: 61559.2, B: 92338.8 },
  { item: "Kastrasi cat (bogor)", A: 70551.8, B: 105827.7 },
  { item: "Kimia Darah 11", A: 19260.0, B: 28890.0 },
  { item: "Kimia Darah 11 X Hematologi", A: 36822.72, B: 55234.08 },
  { item: "Kimia Darah 14", A: 35460.0, B: 53190.0 },
  { item: "Kimia Darah 14 X Hematologi", A: 60222.72, B: 90334.08 },
  { item: "Kimia Darah 16", A: 51060.0, B: 76590.0 },
  { item: "Kimia Darah 16 X Hematologi", A: 83622.72, B: 125434.08 },
  { item: "Kimia Darah 22", A: 42660.0, B: 63990.0 },
  { item: "Kimia Darah 22 X Hematologi", A: 63822.72, B: 95734.08 },
  { item: "Kimia Darah Comprehensive Vs2", A: 30000.0, B: 45000.0 },
  { item: "Nebu", A: 8018.4, B: 12027.6 },
  { item: "Nebu Paket A", A: 13797.0, B: 20695.5 },
  { item: "Obat Penambah darah", A: 4485.6, B: 6728.4 },
  { item: "Obat Racik Kapsul", A: 2915.0, B: 4372.5 },
  { item: "Obat Racik Kapsul Antibiotic", A: 4845.0, B: 7267.5 },
  { item: "Obat Racik Kapsul Antibiotic 1", A: 5583.0, B: 8374.5 },
  { item: "Obat Racik Kapsul Antibiotic 2", A: 6913.0, B: 10369.5 },
  { item: "Obat Racik Kapsul Antidiare", A: 5377.0, B: 8065.5 },
  { item: "Obat Racik Kapsul Antidiare 1", A: 5633.0, B: 8449.5 },
  { item: "Obat Racik Kapsul Antidiare 2", A: 5751.0, B: 8626.5 },
  { item: "Obat Racik Kapsul Antimuntah", A: 5955.0, B: 8932.5 },
  { item: "Obat Racik Kapsul Antimuntah 1", A: 6395.0, B: 9592.5 },
  { item: "Obat Racik Kapsul Antimuntah 2", A: 6655.0, B: 9982.5 },
  { item: "Obat Racik Kapsul Antiradang", A: 2915.0, B: 4372.5 },
  { item: "Obat Racik Kapsul Antiradang 1", A: 3615.0, B: 5422.5 },
  { item: "Obat Racik Kapsul Antiradang 2", A: 4215.0, B: 6322.5 },
  { item: "Obat Racik Kapsul Flu", A: 3582.6, B: 5373.9 },
  { item: "Obat Racik Kapsul Flu 1", A: 4050.0, B: 6075.0 },
  { item: "Obat Racik Kapsul Flu 2", A: 5115.0, B: 7672.5 },
  { item: "Obat Racik Kapsul Jamur", A: 6375.0, B: 9562.5 },
  { item: "Obat Racik Kapsul Jamur 1", A: 6865.0, B: 10297.5 },
  { item: "Obat Racik Kapsul Jamur 2", A: 7315.0, B: 10972.5 },
  { item: "Obat Racik Kapsul Urin", A: 3555.0, B: 5332.5 },
  { item: "Obat Racik Kapsul Urin 1", A: 4665.0, B: 6997.5 },
  { item: "Obat Racik Kapsul Urin 2", A: 5167.0, B: 7750.5 },
  { item: "Obat Racik Kapsul Vitamin", A: 4722.0, B: 7083.0 },
  { item: "Obat Racik Kapsul Vitamin 1", A: 5313.0, B: 7969.5 },
  { item: "Obat Racik Kapsul Vitamin 2", A: 6454.0, B: 9681.0 },
  { item: "Obat Racik Probiotik", A: 3515.0, B: 5272.5 },
  { item: "Obat racik salep Jamur", A: 6929.8, B: 10394.7 },
  { item: "Obat racik salep luka", A: 3874.2, B: 5811.3 },
  { item: "Obat racik salep mata", A: 7572.6, B: 11358.9 },
  { item: "obat racik salep radang", A: 7325.4, B: 10988.1 },
  { item: "obat racik salep Sariawan", A: 8844.0, B: 13266.0 },
  { item: "Obat Racik Sirup Antibiotik", A: 6497.6, B: 9746.4 },
  { item: "Obat Racik Sirup Antibiotik Plus", A: 9285.0, B: 13927.5 },
  { item: "Obat Racik Sirup Antidiare", A: 6200.0, B: 9300.0 },
  { item: "Obat Racik Sirup Antimuntah", A: 5000.0, B: 7500.0 },
  { item: "Obat Racik Sirup Flu", A: 8280.0, B: 12420.0 },
  { item: "Obat Racik Sirup Pencahar", A: 4780.0, B: 7170.0 },
  { item: "Obat Racik Sirup Vitamin", A: 3450.0, B: 5175.0 },
  { item: "Obat tetes kutu 0.1", A: 4254.28, B: 6381.42 },
  { item: "Obat tetes kutu 0.2", A: 6254.28, B: 9381.42 },
  { item: "Obat tetes kutu 0.3", A: 8254.28, B: 12381.42 },
  { item: "Obat tetes kutu 0.4", A: 10254.28, B: 15381.42 },
  { item: "Obat tetes kutu 0.5", A: 12254.28, B: 18381.42 },
  { item: "Obat tetes kutu 0.6", A: 2928.56, B: 4392.84 },
  { item: "Obat tetes kutu 0.7", A: 4928.56, B: 7392.84 },
  { item: "Obat tetes kutu 0.8", A: 6928.56, B: 10392.84 },
  { item: "Obat tetes kutu 0.9", A: 8928.56, B: 13392.84 },
  { item: "Obat tetes kutu 1.0", A: 10928.56, B: 16392.84 },
  { item: "Obat tetes kutu 1.1", A: 10663.36, B: 15995.04 },
  { item: "Obat tetes kutu 1.2", A: 10398.16, B: 15597.24 },
  { item: "Obat tetes kutu 1.3", A: 10133.24, B: 15199.86 },
  { item: "Obat Tetes kutu 1.4", A: 9868.04, B: 14802.06 },
  { item: "Obat tetes kutu 1.5", A: 9602.84, B: 14404.26 },
  { item: "Obat tetes kutu 1.6", A: 9337.64, B: 14006.46 },
  { item: "Obat tetes kutu 1.7", A: 9072.44, B: 13608.66 },
  { item: "Obat tetes kutu 1.8", A: 8807.52, B: 13211.28 },
  { item: "Obat tetes kutu 1.9", A: 8542.32, B: 12813.48 },
  { item: "Obat tetes kutu 2.0", A: 8277.12, B: 12415.68 },
  { item: "Obat Tetes Mata", A: 2235.46, B: 3353.19 },
  { item: "Obat Tetes Telinga", A: 4152.0, B: 6228.0 },
  { item: "OH (cat) Bandung", A: 73141.6, B: 109712.4 },
  { item: "OH (cat) Bogor", A: 165710.48, B: 248565.72 },
  { item: "OH (cat) Pasca Operasi", A: 83777.04, B: 125665.56 },
  { item: "OH (dog) 0-5kg", A: 170244.8, B: 255367.2 },
  { item: "OH (dog) 10-15kg", A: 316096.0, B: 474144.0 },
  { item: "OH (dog) 15-30kg", A: 401827.2, B: 602740.8 },
  { item: "OH (dog) 5-10kg", A: 227604.0, B: 341406.0 },
  { item: "Operasi Besar", A: 260546.2, B: 390819.3 },
  { item: "Operasi Caesar", A: 297986.2, B: 446979.3 },
  { item: "Operasi Caesar + OH", A: 426199.0, B: 639298.5 },
  { item: "Operasi Cystotomi", A: 240546.2, B: 360819.3 },
  { item: "Operasi Fraktur Mandibula 1", A: 112816.2, B: 169224.3 },
  { item: "Operasi Fraktur Mandibula 2", A: 184562.0, B: 276843.0 },
  { item: "Operasi Fraktur Mandibula 3", A: 224056.2, B: 336084.3 },
  { item: "Operasi Hernia Abdominalis", A: 240546.2, B: 360819.3 },
  { item: "Operasi Mata (Entripion)", A: 251436.2, B: 377154.3 },
  { item: "Operasi mata (Enukeasi)", A: 117462.0, B: 176193.0 },
  { item: "Operasi Monorchid", A: 229442.2, B: 344163.3 },
  { item: "Operasi Orthopedi", A: 300000.0, B: 450000.0 },
  { item: "Operasi Othematom", A: 78442.0, B: 117663.0 },
  { item: "Operasi Pyometra", A: 235542.2, B: 353313.3 },
  { item: "Operasi Tumor Besar (>6 cm)", A: 324056.2, B: 486084.3 },
  { item: "Operasi Tumor Kecil (< 3 cm)", A: 102816.2, B: 154224.3 },
  { item: "Operasi Tumor Mamae Kucing (BB >5kg)", A: 436172.2, B: 654258.3 },
  { item: "Operasi Tumor Mamae Kucing (BB 2-5kg)", A: 337112.2, B: 505668.3 },
  { item: "Operasi Tumor sedang (3-6 cm)", A: 244562.0, B: 366843.0 },
  { item: "Paket Kimia Darah Comp n Hematologi Hm5", A: 23000.0, B: 34500.0 },
  { item: "Pasang Kateter", A: 43629.2, B: 65443.8 },
  { item: "Pasang Kateter Emergency", A: 56355.0, B: 84532.5 },
  { item: "Pemeriksaan Mikroskopis", A: 3403.6, B: 5105.4 },
  { item: "Pemeriksaan Mikroskopis Emergency", A: 9684.4, B: 14526.6 },
  { item: "Pemeriksaan Ophtalmoscope + Otoscope", A: 4800.0, B: 7200.0 },
  { item: "Pemeriksaan Ophtalmoscope + Otoscope E", A: 12000.0, B: 18000.0 },
  { item: "Promo Kastrasi Cat Bandung", A: 41559.2, B: 62338.8 },
  { item: "Promo Kastrasi Cat Bogor", A: 33091.8, B: 49637.7 },
  { item: "Promo OH (cat) Bandung", A: 61739.8, B: 92609.7 },
  { item: "Promo OH (cat) Bogor", A: 60550.0, B: 90825.0 },
  { item: "Promo Vaccine Eurican 4 (Bandung)", A: 10900.0, B: 16350.0 },
  { item: "Promo Vaccine Eurican 4 (bogor)", A: 10900.0, B: 16350.0 },
  { item: "Promo Vaccine Eurican 6 (Bandung)", A: 11700.0, B: 17550.0 },
  { item: "Promo Vaccine Eurican 6 (bogor)", A: 11700.0, B: 17550.0 },
  { item: "Promo Vaccine F3 (bandung)", A: 5173.4, B: 7760.1 },
  { item: "Promo Vaccine F3 (bogor)", A: 5173.4, B: 7760.1 },
  { item: "Promo Vaccine F4 (bandung)", A: 3973.4, B: 5960.1 },
  { item: "Promo Vaccine F4 (bogor)", A: 3973.4, B: 5960.1 },
  { item: "Promo Vaccine Rabies 10ds DF (bandung)", A: 7037.4, B: 10556.1 },
  { item: "Promo Vaccine Rabies 10ds DF (bogor)", A: 7037.4, B: 10556.1 },
  { item: "Promo Vaccine Rabies 10ds RB (bandung)", A: 7066.6, B: 10599.9 },
  { item: "Promo Vaccine Rabies 10ds RB (bogor)", A: 7066.6, B: 10599.9 },
  { item: "Promo Vaccine Rabies DF (bandung)", A: 1874.0, B: 2811.0 },
  { item: "Promo Vaccine Rabies DF (bogor)", A: 1874.0, B: 2811.0 },
  { item: "Promo Vaccine Rabies RB (bandung)", A: 1874.0, B: 2811.0 },
  { item: "Promo Vaccine Rabies RB (bogor)", A: 1874.0, B: 2811.0 },
  { item: "Promo Vaccine Tricat (bandung)", A: 16600.0, B: 24900.0 },
  { item: "Promo Vaccine Tricat (bogor)", A: 16600.0, B: 24900.0 },
  { item: "Rawat Inap Anjing 0-5 kg", A: 6665.8, B: 9998.7 },
  { item: "Rawat Inap Anjing Intensive 0-5Kg", A: 16808.0, B: 25212.0 },
  { item: "Rawat Inap Anjing 5-10 kg", A: 10808.0, B: 16212.0 },
  { item: "Rawat Inap Cat", A: 6665.72, B: 9998.58 },
  { item: "Rawat Inap Cat Intensive", A: 12606.0, B: 18909.0 },
  { item: "Scalling Gigi Cat", A: 86094.6, B: 129141.9 },
  { item: "Scalling Gigi Cat 50%", A: 26094.6, B: 39141.9 },
  { item: "Scalling Gigi Dog - 10kg", A: 90000.0, B: 135000.0 },
  { item: "Testkit Combo FPV, FCOB, GIA", A: 35332.0, B: 52998.0 },
  { item: "Testkit PCR FIP/Toxoplasma", A: 60196.0, B: 90294.0 },
  { item: "Tindakan Amputasi Kecil ekor", A: 102816.2, B: 154224.3 },
  { item: "Operasi Amputasi Kecil Kaki", A: 224056.2, B: 336084.3 },
  { item: "Tindakan FTM (mata)", A: 7857.7, B: 11786.55 },
  { item: "Tindakan FTM (mata) Emergency", A: 10215.01, B: 15322.52 },
  { item: "TIndakan Lahiran Normal ( per 1 anak)", A: 20000.0, B: 30000.0 },
  { item: "Tindakan Medis 1", A: 3928.85, B: 5893.28 },
  { item: "Tindakan Medis 1 Emergency", A: 5429.24, B: 8143.86 },
  { item: "Tindakan Medis 2", A: 5429.24, B: 8143.86 },
  { item: "Tindakan Medis 2 Emergency", A: 10858.48, B: 16287.72 },
  { item: "Tindakan Medis 3", A: 8143.86, B: 12215.79 },
  { item: "Tindakan Medis 3 Emergency", A: 16287.72, B: 24431.58 },
  { item: "Tindakan Medis 4", A: 10858.48, B: 16287.72 },
  { item: "Tindakan Medis 4 Emergency", A: 21716.96, B: 32575.44 },
  { item: "Tindakan Medis 5", A: 16287.72, B: 24431.58 },
  { item: "Tindakan Medis 5 Emergency", A: 27146.2, B: 40719.3 },
  { item: "Tindakan Prolaps Anus", A: 38436.2, B: 57654.3 },
  { item: "Tindakan Prolaps Emergency Anus", A: 50123.4, B: 75185.1 },
  { item: "Tindakan Prolaps Emergency Uteri", A: 331715.4, B: 497573.1 },
  { item: "Tindakan Prolaps Uteri", A: 303096.2, B: 454644.3 },
  { item: "Ulas Darah", A: 6651.0, B: 9976.5 },
  { item: "Ulas Darah Emergency", A: 12781.2, B: 19171.8 },
  // Tambahan Mba Anisa 1 Des 2026: "USG Cat insentifnya 13.000 per 1 pcs untuk kategori A", "kategori B tetap di 19.500". Hanya nama
  // persis "USG Cat"; "USG Cat Emergency" (26.000/39.000) dan "USG Dog"/"USG Dog Emergency" tidak berubah. Kategori V/X/Y/Z tetap persen.
  { item: "USG Cat", A: 13000.0, B: 19500.0 },
  { item: "USG Cat Emergency", A: 26000.0, B: 39000.0 },
  { item: "USG Dog", A: 26000.0, B: 39000.0 },
  { item: "USG Dog Emergency", A: 52000.0, B: 78000.0 },
  { item: "Vaccine Bardella", A: 26488.0, B: 39732.0 },
  { item: "Vaccine Eurican 4 (Bandung)", A: 20300.0, B: 30450.0 },
  { item: "Vaccine Eurican 4 (bogor)", A: 20300.0, B: 30450.0 },
  { item: "Vaccine Eurican 6 (Bandung)", A: 21500.0, B: 32250.0 },
  { item: "Vaccine Eurican 6 (bogor)", A: 21500.0, B: 32250.0 },
  { item: "Vaccine F3 (bandung)", A: 18073.4, B: 27110.1 },
  { item: "Vaccine F3 (bogor)", A: 18073.4, B: 27110.1 },
  { item: "Vaccine F4 (bandung)", A: 18073.4, B: 27110.1 },
  { item: "Vaccine F4 (bogor)", A: 18073.4, B: 27110.1 },
  { item: "Vaccine Rabies 10ds DF (bandung)", A: 19537.4, B: 29306.1 },
  { item: "Vaccine Rabies 10ds DF (bogor)", A: 19537.4, B: 29306.1 },
  { item: "Vaccine Rabies 10ds RB (bandung)", A: 19566.6, B: 29349.9 },
  { item: "Vaccine Rabies 10ds RB (bogor)", A: 19566.6, B: 29349.9 },
  { item: "Vaccine Rabies DF (bandung)", A: 14374.0, B: 21561.0 },
  { item: "Vaccine Rabies DF (bogor)", A: 14374.0, B: 21561.0 },
  { item: "Vaccine Rabies RB (bandung)", A: 14374.0, B: 21561.0 },
  { item: "Vaccine Rabies RB (bogor)", A: 14374.0, B: 21561.0 },
  { item: "Vaccine Tricat (bandung)", A: 19500.0, B: 29250.0 },
  { item: "Vaccine Tricat (bogor)", A: 19500.0, B: 29250.0 },
  { item: "Rawat Inap Anjing 10kg+", A: 16345.6, B: 24518.4 },
  { item: "Promo Kastrasi Bogor", A: 57091.8, B: 85637.7 },
  { item: "Promo Kastrasi Ras", A: 58618.2, B: 87927.3 },
  { item: "Promo Kastrasi Rescue", A: 48618.2, B: 72927.3 },
  { item: "Promo OH Rescue", A: 85023.6, B: 127535.4 },
  { item: "Eunthanasia", A: 216000.0, B: 324000.0 },
  { item: "Urinalisis Test", A: 5400.0, B: 8100.0 },
  { item: "Grooming", A: 5000.0, B: 5000.0 },
  { item: "Promo OH Dog 5-10kg (Bogor)", A: 71226.2, B: 106839.3 },
  { item: "Promo Kastrasi Dog <5kg", A: 30332.0, B: 45498.0 },
  { item: "Bundling Mikroskopis + Urinalisis", A: 9000.0, B: 13500.0 },
  { item: "Promo steril jantan doggy (6-10kg)", A: 136303.8, B: 204455.7 },
  { item: "Rawat Inap Exotic", A: 6665.72, B: 9998.58 },
  { item: "Teskit Aquris", A: 10000.0, B: 15000.0 },
  { item: "Anestesi Inhalasi", A: 10000.0, B: 15000.0 },
  { item: "Paket Kimia Darah Lengkap Bandung", A: 20000.0, B: 30000.0 },
  { item: "Hematologi Hm5 CMGG / GRDA", A: 28283.8, B: 42425.7 },
  { item: "Kimia Darah Comprehensive Vs2 CMGG / GRDA", A: 41800.6, B: 62700.9 },
  { item: "Kimia Darah Lengkap CMGG / GRDA", A: 45084.4, B: 67626.6 },
  { item: "Hematologi HM 5 - Kolega", A: 10283.8, B: 15425.7 },
  { item: "Kimia Darah Comprehensive Vs2 - Kolega", A: 11800.6, B: 17700.9 },
  { item: "Kimia Darah Lengkap - Kolega", A: 22084.4, B: 33126.6 },
  { item: "Vaccine FELV", A: 15000.0, B: 22500.0 },
  { item: "Vaccine Pentacat", A: 20000.0, B: 30000.0 },
  { item: "vcheck FPV Ab", A: 15000.0, B: 22500.0 },
  { item: "Vcheck FSAA", A: 20000.0, B: 30000.0 },
  { item: "Vcheck SDMA", A: 32000.0, B: 48000.0 },
  { item: "Vcheck FPL", A: 27250.0, B: 40875.0 },
  { item: "Pemeriksaan Gula Darah", A: 3750.0, B: 5625.0 },
  { item: "Promo Vaccine Pentacat", A: 12250.0, B: 18375.0 },
  { item: "Wellness - Parasit Care <4kg", A: 24804.2, B: 37206.3 },
  { item: "Promo Kastrasi Dog 10-20kg (bogor)", A: 72599.2, B: 108898.8 },
  // Grooming — permintaan Mba Anisa (1 Des 2026, lalu tambahan "Grooming Kering"): Rp 5.000 per 1 tindakan (x qty) untuk
  // kategori A DAN B; kategori V/X/Y/Z tetap persen omset (baris ini tidak dipakai mereka). HANYA nama di bawah; varian
  // lain (mis. "Grooming Kucing Lengkap") BELUM diminta, jadi
  // sengaja tidak dimasukkan.
  { item: "Grooming VET Lengkap + CU", A: 5000.0, B: 5000.0 },
  // "Grooming Anjing" di sistem dijual sebagai empat nama ukuran/kondisi (tidak ada item bernama persis "Grooming Anjing"):
  { item: "Grooming Anjing Sehat <10kg", A: 5000.0, B: 5000.0 },
  { item: "Grooming Anjing Sehat >10kg", A: 5000.0, B: 5000.0 },
  { item: "Grooming Anjing Kutu Jamur <10kg", A: 5000.0, B: 5000.0 },
  { item: "Grooming Anjing Kutu Jamur >10kg", A: 5000.0, B: 5000.0 },
  // Tambahan Mba Anisa: nama di sistem persis "Grooming Kering" (bukan alias; nominalnya sama dengan Grooming lain):
  { item: "Grooming Kering", A: 5000.0, B: 5000.0 },
  // Tambahan Mba Anisa (batch kelima, "grooming dog insentifnya samakan 5000"): satu-satunya nama "Grooming Dog ..." yang
  // dijual Nov 2026 adalah "Grooming Dog Large Kutu Jamur" (persis, bukan alias). "Grooming Kucing Lengkap" tidak
  // mengandung "Dog" dan tetap tidak ikut.
  { item: "Grooming Dog Large Kutu Jamur", A: 5000.0, B: 5000.0 },
  // Tambahan Mba Anisa (batch kedelapan, "Grooming VET Lengkap + CU Surken sama insentifnya 5000"): nama di sistem persis
  // "Grooming VET Lengkap + CU Surken" (dijual Nov 2026; item lain dari "Grooming VET Lengkap + CU", bukan alias).
  // "Grooming Kucing Lengkap" tetap belum diminta.
  { item: "Grooming VET Lengkap + CU Surken", A: 5000.0, B: 5000.0 },
  // Tambahan Mba Anisa 2 Des 2026: nominal tetap per qty "Wellness - Vaksin Pertama" A 13.952 / B 20.928 (nama persis di sistem Nov 2026,
  // bukan alias; belum ada di daftar sebelumnya). "Wellness - Parasit Care <4kg" (baris lain) dan varian lain (mis. "Vaksin Kedua") tidak ikut.
  { item: "Wellness - Vaksin Pertama", A: 13952.0, B: 20928.0 },
  // Tambahan Mba Anisa 2 Des 2026: nominal tetap per qty "Hematologi Surken" A 13.283 / B 20.928 (nama persis di sistem Nov 2026,
  // belum ada di daftar; bukan alias). Angka PERSIS seperti ditulis Mba Anisa: A/B bukan rasio 1,5 seperti item lain
  // (13.283 x 1,5 = 19.924,5; mungkin typo untuk 13.952), menunggu konfirmasi; tidak diubah sendiri.
  { item: "Hematologi Surken", A: 13283.0, B: 20928.0 },
];

// ── Tabel alias: nama item SISTEM -> nama item pada daftar di atas ────────────────────────────────────────────────
// Arah SELALU sistem -> daftar (arah ditentukan dari data penjualan/Item Nov 2026, bukan dari urutan tulisan Mba
// Anisa). Normalisasi (huruf besar/kecil, spasi ganda) berlaku di kedua sisi; tanda baca TIDAK diabaikan.
// Tambah pemetaan baru = tambah satu baris di sini (tes memastikan `daftar` ada di INSENTIF_ITEM_NOMINAL dan
// `sistem` tidak ganda). Satu nama sistem hanya boleh punya satu tujuan.
export const INSENTIF_ALIAS_ITEM: readonly AliasItemConfig[] = [
  // Mba Anisa 1 Des 2026, daftar 9 butir (butir 1 = nominal Grooming di atas):
  { sistem: "Injeksi Multi Vitamin", daftar: "Injeksi Multivitamin" },
  { sistem: "Vaksinasi F4", daftar: "Vaccine F4 (bogor)" },
  { sistem: "Vaksinasi Rabies 10Ds DF", daftar: "Vaccine Rabies 10ds DF (bogor)" },
  { sistem: "Promo Kastrasi Cat (Bogor)", daftar: "Promo Kastrasi Cat Bogor" },
  { sistem: "Kimia Darah - Kolega", daftar: "Kimia Darah Comprehensive Vs2 - Kolega" },
  { sistem: "Hematologi - Kolega", daftar: "Hematologi HM 5 - Kolega" },
  { sistem: "Promo Vaccine Pentacat (1-HCPCh + FeLV)", daftar: "Promo Vaccine Pentacat" },
  { sistem: "Promo Vaccine Tricat Bandung", daftar: "Promo Vaccine Tricat (bandung)" },
  // Obat tetes kutu: di sistem namanya "Obat Tetes Kutu Teal <ukuran>", di daftar "Obat tetes kutu <ukuran>"
  // (konfirmasi Mba Anisa). Satu baris per ukuran (bukan pola) supaya tidak mengenai item lain.
  { sistem: "Obat Tetes Kutu Teal 0.1", daftar: "Obat tetes kutu 0.1" },
  { sistem: "Obat Tetes Kutu Teal 0.2", daftar: "Obat tetes kutu 0.2" },
  { sistem: "Obat Tetes Kutu Teal 0.3", daftar: "Obat tetes kutu 0.3" },
  { sistem: "Obat Tetes Kutu Teal 0.4", daftar: "Obat tetes kutu 0.4" },
  { sistem: "Obat Tetes Kutu Teal 0.5", daftar: "Obat tetes kutu 0.5" },
  { sistem: "Obat Tetes Kutu Teal 0.6", daftar: "Obat tetes kutu 0.6" },
  { sistem: "Obat Tetes Kutu Teal 0.7", daftar: "Obat tetes kutu 0.7" },
  { sistem: "Obat Tetes Kutu Teal 0.8", daftar: "Obat tetes kutu 0.8" },
  { sistem: "Obat Tetes Kutu Teal 0.9", daftar: "Obat tetes kutu 0.9" },
  { sistem: "Obat Tetes Kutu Teal 1.0", daftar: "Obat tetes kutu 1.0" },
  { sistem: "Obat Tetes Kutu Teal 1.1", daftar: "Obat tetes kutu 1.1" },
  { sistem: "Obat Tetes Kutu Teal 1.2", daftar: "Obat tetes kutu 1.2" },
  { sistem: "Obat Tetes Kutu Teal 1.3", daftar: "Obat tetes kutu 1.3" },
  { sistem: "Obat Tetes Kutu Teal 1.4", daftar: "Obat tetes kutu 1.4" },
  { sistem: "Obat Tetes Kutu Teal 1.5", daftar: "Obat tetes kutu 1.5" },
  { sistem: "Obat Tetes Kutu Teal 1.6", daftar: "Obat tetes kutu 1.6" },
  { sistem: "Obat Tetes Kutu Teal 1.7", daftar: "Obat tetes kutu 1.7" },
  { sistem: "Obat Tetes Kutu Teal 1.8", daftar: "Obat tetes kutu 1.8" },
  { sistem: "Obat Tetes Kutu Teal 1.9", daftar: "Obat tetes kutu 1.9" },
  { sistem: "Obat Tetes Kutu Teal 2.0", daftar: "Obat tetes kutu 2.0" },
  // Mba Anisa 1 Des 2026, batch kedua ("tambah ini yaa", butir 3 = nominal Grooming Kering di atas). Kiri = nama di
  // sistem, kanan = nama di daftar; arah dan keberadaan tiap nama diperiksa pada katalog item dan penjualan Nov 2026.
  // Hanya nama persis (bukan pola): "Obat Racik Penambah Darah" dijual sebagai baris obat biasa, jadi baris racikan
  // lain ("Obat Racik Kapsul ...", "Obat Racik Sirup ...") tidak ikut terkena.
  { sistem: "Obat Racik Penambah Darah", daftar: "Obat Penambah darah" },
  { sistem: "Promo Vaccine F4", daftar: "Promo Vaccine F4 (bogor)" },
  { sistem: "Promo Vaccine Rabies 10ds DF", daftar: "Promo Vaccine Rabies 10ds DF (bogor)" },
  { sistem: "Promo Vaccine DHPPI", daftar: "Promo Vaccine Eurican 4 (bogor)" },
  { sistem: "Vaccine DHPPI", daftar: "Vaccine Eurican 4 (bogor)" },
  { sistem: "Promo Vaccine Eurican 6", daftar: "Promo Vaccine Eurican 6 (bogor)" },
  { sistem: "Vaccine Eurican 6", daftar: "Vaccine Eurican 6 (bogor)" },
  { sistem: "Tetes Mata", daftar: "Obat Tetes Mata" },
  { sistem: "Teskit FIV FeLV", daftar: "Teskit Aquris" },
  // Mba Anisa 1 Des 2026, batch ketiga (5 butir). Arah dan ejaan diperiksa pada katalog item dan penjualan Nov 2026:
  // kiri = nama persis di sistem, kanan = nama persis di daftar (perhatikan \"FELV\" vs \"feLV\", \"10Kg +\" vs \"10kg+\").
  // \"Rawat Inap Anjing 10Kg + 10\" tidak ada di sistem; nama yang benar-benar dijual \"Rawat Inap Anjing 10Kg +\".
  // \"Rawat Inap Anjing Intensive 10+\" adalah item lain dan tidak ikut.
  { sistem: "Vaksinasi feLV", daftar: "Vaccine FELV" },
  { sistem: "Injeksi Multi Vitamin Emergency", daftar: "Injeksi Multivitamin Emergency" },
  { sistem: "Rawat Inap Anjing 10Kg +", daftar: "Rawat Inap Anjing 10kg+" },
  { sistem: "Promo Vaccine Tricat Bogor", daftar: "Promo Vaccine Tricat (bogor)" },
  { sistem: "Promo Oh Cat (Bogor)", daftar: "Promo OH (cat) Bogor" },
  // Mba Anisa 1 Des 2026, batch keempat (semua cabang): "Vaksinasi DHPPI = Vaccine Eurican 4 (bogor)". Nama sistem persis
  // "Vaksinasi DHPPI" (dijual Nov 2026); "Vaksinasi DHPPI+L4" dan "Vaksinasi Eurican 4" adalah item lain dan tidak ikut.
  { sistem: "Vaksinasi DHPPI", daftar: "Vaccine Eurican 4 (bogor)" },
  // Mba Anisa 1 Des 2026, batch kelima (semua cabang). Kiri = nama persis di sistem (Nov 2026), kanan = nama persis di daftar:
  //  - "Teskit Combo FPV, FCOV, GIA" (sistem) -> "Testkit Combo FPV, FCOB, GIA" (daftar; ejaan daftar "Testkit" dan "FCOB").
  //  - Racikan kapsul (dijual tanpa item_id, nama baris = nama racikan): Antigiardia / 1 / 2 -> Antibiotic / 1 / 2
  //    (koreksi Mba Anisa: butir 4 = "antibiotic 1"). Hanya tiga nama ini; racikan lain tidak ikut.
  //  - "Pemerikasan Mikroskopis" (sistem, salah eja) -> "Pemeriksaan Mikroskopis"; varian "... Emergency" belum diminta.
  { sistem: "Teskit Combo FPV, FCOV, GIA", daftar: "Testkit Combo FPV, FCOB, GIA" },
  { sistem: "Obat Racik Kapsul Antigiardia", daftar: "Obat Racik Kapsul Antibiotic" },
  { sistem: "Obat Racik Kapsul Antigiardia 1", daftar: "Obat Racik Kapsul Antibiotic 1" },
  { sistem: "Obat Racik Kapsul Antigiardia 2", daftar: "Obat Racik Kapsul Antibiotic 2" },
  { sistem: "Pemerikasan Mikroskopis", daftar: "Pemeriksaan Mikroskopis" },
  // Mba Anisa 1 Des 2026, batch keenam (semua cabang). Kiri = nama persis di sistem (Nov 2026), kanan = nama persis di daftar:
  //  - "Vaccine DHPPI+L4" -> "Vaccine Eurican 6 (bogor)"; "Promo Vaccine DHPPI+L4" -> "Promo Vaccine Eurican 6 (bogor)".
  //  - "Vaccine Tetracat" -> "Vaccine F4 (bogor)": sesuai perintah, walau Tetracat dan F4 dua nama produk berbeda.
  //  - "Vaccine F4" (nama polos di sistem; daftar hanya punya F4 (bandung)/(bogor)) -> "Vaccine F4 (bogor)".
  //  - "Tindakan Lahiran Normal (Per 1 Anak)" -> "TIndakan Lahiran Normal ( per 1 anak)" (ejaan daftar persis: spasi dalam kurung).
  //  - "Vaccine Rabies 10Ds DF" -> "Vaccine Rabies 10ds DF (bogor)".
  { sistem: "Vaccine DHPPI+L4", daftar: "Vaccine Eurican 6 (bogor)" },
  { sistem: "Promo Vaccine DHPPI+L4", daftar: "Promo Vaccine Eurican 6 (bogor)" },
  { sistem: "Vaccine Tetracat", daftar: "Vaccine F4 (bogor)" },
  { sistem: "Vaccine F4", daftar: "Vaccine F4 (bogor)" },
  { sistem: "Tindakan Lahiran Normal (Per 1 Anak)", daftar: "TIndakan Lahiran Normal ( per 1 anak)" },
  { sistem: "Vaccine Rabies 10Ds DF", daftar: "Vaccine Rabies 10ds DF (bogor)" },
  // Mba Anisa 1 Des 2026, batch ketujuh (semua cabang). Kiri = nama persis di sistem (Nov 2026), kanan = nama persis di daftar:
  //  - "Vaccine F3" -> "Vaccine F3 (bogor)" (daftar punya F3 (bandung)/(bogor); sesuai perintah dipilih bogor).
  //  - "Vaksinasi DHPPI+L4" (Jasa, dijual sebagai baris sendiri) -> "Vaccine Eurican 6 (bogor)"; nama sistem lain ("Vaccine DHPPI+L4",
  //    "Vaccine Eurican 6") sudah punya alias sendiri ke entri daftar yang sama, jadi beberapa nama sistem boleh berbagi satu entri daftar.
  //  - "Teskit FIP" -> "Teskit Aquris": entri daftar yang sama dengan "Teskit FIV FeLV" (A 10.000 / B 15.000); tiap baris terjual tetap
  //    dihitung sekali. Catatan: Teskit FIP dan Teskit FIV FeLV dua tes berbeda, dipetakan sesuai perintah.
  { sistem: "Vaccine F3", daftar: "Vaccine F3 (bogor)" },
  { sistem: "Vaksinasi DHPPI+L4", daftar: "Vaccine Eurican 6 (bogor)" },
  { sistem: "Teskit FIP", daftar: "Teskit Aquris" },
  // Mba Anisa 1 Des 2026, batch kedelapan (semua cabang). Kiri = nama persis di sistem (Jasa yang dijual di klinik, Nov 2026),
  // kanan = nama persis di daftar; sesuai perintah dipilih (bogor) walau daftar juga punya entri (bandung):
  //  - "Vaksinasi F3" -> "Vaccine F3 (bogor)"; "Vaksinasi Tricat" -> "Vaccine Tricat (bogor)"; "Vaksinasi Eurican 6" -> "Vaccine Eurican 6 (bogor)".
  //  - Nama sistem lain ("Vaccine F3", "Vaccine Eurican 6", "Vaccine DHPPI+L4", "Vaksinasi DHPPI+L4") sudah punya alias sendiri ke entri
  //    daftar yang sama; tiap baris terjual dihitung sekali. "Promo Vaccine F3" belum diminta ("Vaccine Tricat" polos: lihat batch kedua belas, entri (bandung)).
  { sistem: "Vaksinasi F3", daftar: "Vaccine F3 (bogor)" },
  { sistem: "Vaksinasi Tricat", daftar: "Vaccine Tricat (bogor)" },
  { sistem: "Vaksinasi Eurican 6", daftar: "Vaccine Eurican 6 (bogor)" },
  // Mba Anisa 2 Des 2026, batch kesembilan (semua cabang). Kiri = nama persis di sistem, kanan = nama persis di daftar:
  //  - "Pemerikasan Mikroskopis Emergency" (sistem, salah eja "Pemerikasan") -> "Pemeriksaan Mikroskopis Emergency" (A 9.684,4 / B 14.526,6).
  //    Ejaan benar "Pemeriksaan Mikroskopis Emergency" sudah cocok persis dengan daftar tanpa alias, jadi tidak ada kunci ganda.
  //  - "Teskit FPV" -> "Teskit Aquris": entri daftar yang sama dengan "Teskit FIV FeLV" dan "Teskit FIP" (A 10.000 / B 15.000);
  //    tiap baris terjual tetap dihitung sekali. "Teskit CPV" belum diminta.
  { sistem: "Pemerikasan Mikroskopis Emergency", daftar: "Pemeriksaan Mikroskopis Emergency" },
  { sistem: "Teskit FPV", daftar: "Teskit Aquris" },
  // Mba Anisa 2 Des 2026, batch kesepuluh (semua cabang). Kiri = nama persis di sistem, kanan = nama persis di daftar:
  //  - "Promo Oh Cat (BDG)" -> "Promo OH (cat) Bandung" (A 61.739,8 / B 92.609,7). Alias per cabang untuk "Hematologi Bandung": lihat tabel di bawah.
  { sistem: "Promo Oh Cat (BDG)", daftar: "Promo OH (cat) Bandung" },
  // Mba Anisa 2 Des 2026, batch kesebelas (semua cabang): "Promo Kastrasi  (BDG)" (di sistem ditulis dengan DUA spasi;
  // normalisasi merapatkannya) -> "Promo Kastrasi Cat Bandung" (A 41.559,2 / B 62.338,8). Nama sistem ini satu-satunya
  // varian "Promo Kastrasi ... (BDG)" di data Nov 2026. "Promo Kastrasi Cat (Bogor)" tetap ke entri Bogor.
  { sistem: "Promo Kastrasi (BDG)", daftar: "Promo Kastrasi Cat Bandung" },
  // Mba Anisa 2 Des 2026, batch kedua belas (semua cabang; ejaan daftar persis, "(Bandung)" dengan B besar pada Eurican 4, "(bandung)" kecil pada Tricat):
  //  - "Vaccine Eurican 4" -> "Vaccine Eurican 4 (Bandung)" (A 20.300 / B 30.450). Tidak bentrok dengan "Vaccine DHPPI" / "Vaksinasi DHPPI" -> "Vaccine Eurican 4 (bogor)" (nama sistem berbeda).
  //  - "Vaccine Tricat" -> "Vaccine Tricat (bandung)" (A 19.500 / B 29.250). "Vaksinasi Tricat" tetap ke entri (bogor).
  //  - "Aquris Teskit CPV" -> "Teskit Aquris" (A 10.000 / B 15.000): entri yang sama dengan Teskit FIV FeLV / FIP / FPV; tiap baris terjual dihitung sekali. "Teskit CPV" (tanpa Aquris) belum diminta.
  { sistem: "Vaccine Eurican 4", daftar: "Vaccine Eurican 4 (Bandung)" },
  { sistem: "Vaccine Tricat", daftar: "Vaccine Tricat (bandung)" },
  { sistem: "Aquris Teskit CPV", daftar: "Teskit Aquris" },
  // Mba Anisa 2 Des 2026, batch ketiga belas (semua cabang; ejaan daftar persis, "(bogor)" kecil):
  //  - "promo vaccine f3" (nama di sistem; huruf kecil dirapatkan normalisasi) -> "Promo Vaccine F3 (bogor)" (A 5.173,4 / B 7.760,1).
  //  - "Vaksinasi Rabies DF" -> "Vaccine Rabies DF (bogor)" (A 14.374 / B 21.561). Nama sistem berbeda dari "Vaksinasi Rabies 10Ds DF"
  //    (-> "Vaccine Rabies 10ds DF (bogor)", batch pertama); daftar punya kedua entri terpisah, jadi tidak bentrok.
  { sistem: "Promo Vaccine F3", daftar: "Promo Vaccine F3 (bogor)" },
  { sistem: "Vaksinasi Rabies DF", daftar: "Vaccine Rabies DF (bogor)" },
  // Mba Anisa 2 Des 2026, batch keempat belas (semua cabang; ejaan daftar persis):
  //  - "Kimia Darah Lengkap" -> "Paket Kimia Darah Comp n Hematologi Hm5" (A 23.000 / B 34.500). Alias PER CABANG Cimanggu
  //    ("Kimia Darah Lengkap" -> "Kimia Darah Lengkap CMGG / GRDA", tabel bawah) tetap MENANG di Cimanggu; alias global ini hanya untuk cabang lain.
  //    Baris isi paket netto Rp 0 tetap tidak dapat insentif (aturan nilai nol).
  //  - "Scaling Gigi Cat" -> "Scalling Gigi Cat" (dua L di daftar; A 86.094,6 / B 129.141,9). "Scalling Gigi Cat 50%" tidak ikut.
  { sistem: "Kimia Darah Lengkap", daftar: "Paket Kimia Darah Comp n Hematologi Hm5" },
  { sistem: "Scaling Gigi Cat", daftar: "Scalling Gigi Cat" },
  // Mba Anisa 2 Des 2026, batch kelima belas (semua cabang): "Promo Vaccine Pentacat (1-HCPCh + FeLV) F4" (item master kode 100904F4; ejaan persis) ->
  // "Promo Vaccine Pentacat" (A 12.250 / B 18.375). Alias lama tanpa akhiran F4 ("... FeLV)") tetap ke entri yang sama, tidak diubah.
  { sistem: "Promo Vaccine Pentacat (1-HCPCh + FeLV) F4", daftar: "Promo Vaccine Pentacat" },
  // Mba Anisa 4 Des 2026, batch keenam belas (semua cabang): "Rawat Inap Anjing 0-5Kg" (nama persis di sistem) -> "Rawat Inap Anjing 0-5 kg"
  // (A 6.665,8 / B 9.998,7; ejaan daftar dengan spasi sebelum "kg"). Butir kedua (dikonfirmasi Mba Anisa "ya sama"): "Rawat Inap Anjing 5-10Kg"
  // -> "Rawat Inap Anjing 5-10 kg" (A 10.808 / B 16.212). Hanya dua nama persis ini; "Rawat Inap Anjing Intensive 0-5Kg" sudah sama persis
  // dengan daftar (tanpa alias) dan varian lain (mis. "10Kg +") sudah punya entri sendiri atau belum diminta.
  { sistem: "Rawat Inap Anjing 0-5Kg", daftar: "Rawat Inap Anjing 0-5 kg" },
  { sistem: "Rawat Inap Anjing 5-10Kg", daftar: "Rawat Inap Anjing 5-10 kg" },
];

// ── Tabel alias PER CABANG: (id cabang + nama item SISTEM) -> nama item pada daftar ───────────────────────────────
// Dipakai bila satu cabang memakai baris daftar yang BERBEDA dari cabang lain untuk nama item sistem yang sama.
// Hanya dokumen cabang bersangkutan yang terpengaruh; cabang lain tetap memakai alias umum / nama persis. Dicek
// PALING DULU (mendahului INSENTIF_ALIAS_ITEM dan nama persis). Tambah cabang/pemetaan = tambah baris di sini
// (tes memastikan `daftar` ada di INSENTIF_ITEM_NOMINAL dan (cabangId, sistem) tidak ganda). Cabang lain TIDAK
// ikut sampai diminta: jangan menyalin baris ke cabang lain tanpa permintaan Mba Anisa.
const CABANG_KLINIK_CIMANGGU = "3c9fa638-c99d-4bb7-925b-e28b6bdb4564"; // "Kamo Pets Clinic Cimanggu"
// Mba Anisa 2 Des 2026: "Hematologi Bandung" (nama di sistem) memakai baris daftar menurut cabang klinik. Id cabang dari tabel branches.
const CABANG_KLINIK_GARUDA = "82ce32e6-cea7-4237-92cf-3fd30a21e299"; // "Kamo Pets Clinic Garuda"
const CABANG_KLINIK_GERLONG = "28172b64-82a0-43d9-bd2c-719ff7abeb6b"; // "Kamo Pets Clinic Gerlong"
const CABANG_KLINIK_TKI = "1f8d0ea4-b9c2-4ce2-bab4-87bb7167d5b9"; // "Kamo Pets Clinic TKI"
const CABANG_KLINIK_PEJUANG = "407e6b33-77ee-481b-9b54-116edaa6c915"; // "Hpy Pets Clinic Pejuang" (Pelajar Pejuang)
const CABANG_KLINIK_CIAWI = "78d6e24f-b23c-4356-a425-16060a343db6"; // "Kamo Pets Clinic Ciawi"
const CABANG_KLINIK_CIOMAS = "983098d6-4904-47ab-8f63-6f2b869d1034"; // "Kamo Pets Clinic Ciomas"
const CABANG_KLINIK_SURKEN = "2f037bdb-853a-4338-afe9-0e5b11a36a44"; // "Kamo Pets Clinic Surken" (Surya Kencana)
const CABANG_KLINIK_PANDURAYA = "ac213708-16c4-4a4a-baee-613147e10fbd"; // "Kamo Pets Clinic Panduraya"
export const INSENTIF_ALIAS_ITEM_CABANG: readonly AliasItemCabangConfig[] = [
  // Mba Anisa 1 Des 2026: "khusus untuk klinik cabang Cimanggu, transaksi ini pakai insentif yang ini" (kiri = nama
  // di sistem, kanan = baris daftar dengan akhiran "CMGG / GRDA"). Granada (yang juga memakai daftar CMGG / GRDA) belum diminta.
  { cabangId: CABANG_KLINIK_CIMANGGU, cabang: "Kamo Pets Clinic Cimanggu", sistem: "Hematologi Hm5", daftar: "Hematologi Hm5 CMGG / GRDA" },
  { cabangId: CABANG_KLINIK_CIMANGGU, cabang: "Kamo Pets Clinic Cimanggu", sistem: "Kimia Darah Comprehensive Vs2", daftar: "Kimia Darah Comprehensive Vs2 CMGG / GRDA" },
  { cabangId: CABANG_KLINIK_CIMANGGU, cabang: "Kamo Pets Clinic Cimanggu", sistem: "Kimia Darah Lengkap", daftar: "Kimia Darah Lengkap CMGG / GRDA" },
  // Mba Anisa 2 Des 2026: "Hematologi Bandung" (nama di sistem) -> baris daftar "Hematologi Hm5" (A 18.000 / B 27.000) untuk Garuda, Gerlong,
  // TKI, Pelajar Pejuang (Hpy Pets Clinic Pejuang), Ciawi, Ciomas, Surya Kencana (Surken) dan Panduraya; khusus Cimanggu -> "Hematologi Hm5 CMGG / GRDA".
  // Cabang lain (mis. Granada) TIDAK ikut sampai diminta.
  { cabangId: CABANG_KLINIK_CIMANGGU, cabang: "Kamo Pets Clinic Cimanggu", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5 CMGG / GRDA" },
  { cabangId: CABANG_KLINIK_GARUDA, cabang: "Kamo Pets Clinic Garuda", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_GERLONG, cabang: "Kamo Pets Clinic Gerlong", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_TKI, cabang: "Kamo Pets Clinic TKI", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_PEJUANG, cabang: "Hpy Pets Clinic Pejuang", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_CIAWI, cabang: "Kamo Pets Clinic Ciawi", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_CIOMAS, cabang: "Kamo Pets Clinic Ciomas", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_SURKEN, cabang: "Kamo Pets Clinic Surken", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
  { cabangId: CABANG_KLINIK_PANDURAYA, cabang: "Kamo Pets Clinic Panduraya", sistem: "Hematologi Bandung", daftar: "Hematologi Hm5" },
];
