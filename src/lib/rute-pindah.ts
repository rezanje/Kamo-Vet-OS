// Rute yang URL-nya DIPINDAH tanpa mengubah siapa yang boleh membukanya (murni; dites di __tests__/rute-pindah.test.ts).
//
// Grooming Loyalti (permintaan Andri, 7 Des 2026: "yang berkaitan dengan loyalti pindahkan ke CRM, bukan di pengaturan"):
// halaman pengaturan dan laporannya kini tinggal di bawah /crm, tetapi HAK BUKANYA tetap hak sub-menu lama
// (pengaturan.grooming-loyalti dan laporan.grooming-loyalti; id itu tersimpan di database, jadi tidak diganti nama).
// Maka satu aturan saja: jalur baru dinilai PERSIS seperti jalur lamanya, untuk setiap peran dan setiap aturan Akses Grup.
// Tanpa ini awalan "/crm" akan memberi halaman itu ke peran yang punya modul CRM (dan menutupnya bagi Finance).
//
// Urutan penting: awalan yang lebih panjang lebih dulu.
import { jalurBaku } from "./admin-online";

export const RUTE_PINDAH: readonly { baru: string; lama: string }[] = [
  // Segmen Grooming (8 Des 2026): halaman baru, hak buka = hak LAPORAN (Finance ikut, Pengaturan tidak). Alamat lama tidak pernah ada (tanpa 308).
  // Pipeline Follow-up Pelanggan (9 Des 2026): hak buka = hak halaman Follow up pelanggan (crm.follow-up-pelanggan, bawaan mati selain Owner; diberikan lewat Akses Grup).
  // Hak sebenarnya (peran, petugas terdaftar, cabang, menu dinyalakan) diputuskan fungsi database followup_*; ini hanya pintu halaman.
  // Bahan Operasional Medis (17 Des 2026): hak buka = hak rekam medis klinik (modul Klinik). Hak sebenarnya (peran di setelan, cabang, Owner untuk batal/pengaturan) diputuskan fungsi database bahan_ops_medis_*.
  { baru: "/klinik/bahan-operasional", lama: "/klinik/rekam-medis" },
  // Laporan Bahan Operasional Medis (20 Des 2026): halaman laporan baru tanpa sub-menu katalog sendiri (tanpa migrasi); hak buka = hak laporan Penjualan di Bawah Modal (Owner/Admin/Admin Umum/Finance bawaan), seperti Rincian BMHP. Hak membaca data tetap diputuskan RLS bahan_ops_medis_*.
  { baru: "/laporan/bahan-operasional-medis", lama: "/laporan/jual-bawah-modal" },
  { baru: "/crm/pipeline-follow-up", lama: "/crm/follow-up" },
  { baru: "/crm/grooming-loyalti/segmen", lama: "/laporan/grooming-loyalti/segmen" },
  { baru: "/crm/grooming-loyalti/laporan", lama: "/laporan/grooming-loyalti" },
  { baru: "/crm/grooming-loyalti", lama: "/pengaturan/grooming-loyalti" },
];

const cocok = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

/**
 * - `null`: bukan rute pindahan (dinilai seperti biasa).
 * - `string`: padanan jalur LAMA (sisa path, query, dan hash ikut terbawa) yang menentukan hak buka.
 * - `false`: nama lain dari rute pindahan (huruf besar/kecil, %-encoding, garis miring ganda): gagal tertutup,
 *   supaya penulisan aneh tidak pernah jatuh ke aturan modul CRM.
 */
export function jalurHakLama(path: string): string | false | null {
  const murni = path.split(/[?#]/)[0] ?? "";
  const baku = jalurBaku(path);
  const terdekat = (p: string | null) => (p === null ? undefined : RUTE_PINDAH.find(({ baru }) => cocok(p, baru)));
  const harfiah = terdekat(murni), anonim = terdekat(baku);
  // Nama lain yang menjangkau rute pindahan, atau rute yang LEBIH spesifik daripada yang tertulis (mis. /crm/grooming-loyalti/%6Caporan): tutup.
  if (anonim && (!harfiah || anonim.baru.length > harfiah.baru.length)) return false;
  return harfiah ? harfiah.lama + path.slice(harfiah.baru.length) : null;
}
