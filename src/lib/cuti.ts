// Paket cuti Kamo (migrasi 20261226100000_cuti_jatah_lampiran.sql, arsip docs/2026-12-10-aturan-cuti-absen-kamo.md).
// Murni — form karyawan, layar HR, penggajian, laporan absensi, dan tesnya memakai aturan yang sama.

import { rentangTanggal } from "./tanggal";

export const BUCKET_LAMPIRAN_CUTI = "cuti-lampiran";
export const MAKS_FOTO_CUTI_BYTE = 5 * 1024 * 1024; // sama dengan batas bucket
export const MAKS_FOTO_CUTI = 6;

export const JENIS_CUTI = ["Cuti", "Izin", "Sakit", "Cuti Khusus"] as const;
export type JenisCuti = (typeof JENIS_CUTI)[number];

export const LABEL_JENIS_CUTI: Record<string, string> = {
  Cuti: "Cuti tahunan",
  Izin: "Izin",
  Sakit: "Sakit",
  "Cuti Khusus": "Cuti khusus",
  Lembur: "Lembur (lama)",
};

export const KETERANGAN_JENIS_CUTI: Record<JenisCuti, string> = {
  Cuti: "Memotong jatah cuti tahunan, gaji tidak dipotong.",
  Izin: "Memakai sisa jatah cuti bila ada. Kalau jatah tidak ada/habis, dihitung Alfa dan gaji dipotong.",
  Sakit: "Wajib foto surat sakit dan foto obat. Tidak memotong jatah, gaji tidak dipotong.",
  "Cuti Khusus": "Menikah, kedukaan, melahirkan, dll. Tidak memotong jatah, gaji tidak dipotong.",
};

export const KATEGORI_CUTI_KHUSUS = [
  "Menikah", "Kedukaan", "Baptis anak", "Khitanan anak", "Menikahkan anak", "Melahirkan", "Istri melahirkan", "Lainnya",
] as const;

export type JenisFotoCuti = "surat" | "obat" | "lain";

// <employee_id>/<surat|obat|lain>-<uuid>.jpg — pola yang diperiksa policy bucket & fungsi database.
export function pathLampiranCuti(employeeId: string, jenis: JenisFotoCuti, id: string): string {
  return `${employeeId}/${jenis}-${id}.jpg`;
}

export function jenisFotoDariPath(path: string): JenisFotoCuti {
  const nama = path.split("/")[1] ?? "";
  return nama.startsWith("surat-") ? "surat" : nama.startsWith("obat-") ? "obat" : "lain";
}

export const LABEL_FOTO_CUTI: Record<JenisFotoCuti, string> = { surat: "Surat sakit", obat: "Obat", lain: "Foto" };

type GalatDb = { message?: string | null; code?: string | null } | null | undefined;

const PESAN_SEDANG_DIPERBARUI = "Menu cuti sedang diperbarui, coba lagi beberapa menit lagi.";

// Fungsi/kolom/bucket belum ada = aplikasi sudah rilis tapi migrasi cuti belum terpasang.
export function cutiBelumTerpasang(e: GalatDb): boolean {
  const code = String(e?.code ?? "");
  const msg = String(e?.message ?? "");
  return ["PGRST202", "PGRST205", "PGRST204", "42883", "42P01", "42703"].includes(code)
    || /could not find the function|does not exist|bucket not found|schema cache/i.test(msg);
}

// Pesan fungsi database berbentuk "CUTI_KODE: kalimat untuk pengguna." — kalimatnya yang ditampilkan.
export function pesanCuti(e: GalatDb, cadangan = "Pengajuan gagal disimpan, coba lagi."): string {
  if (cutiBelumTerpasang(e)) return PESAN_SEDANG_DIPERBARUI;
  const m = /\bCUTI_[A-Z_]+:\s*([^\n]+)/.exec(String(e?.message ?? ""));
  if (!m) return cadangan;
  const kalimat = m[1].trim();
  return kalimat.charAt(0).toUpperCase() + kalimat.slice(1);
}

export function pesanUnggahFotoCuti(e: GalatDb): string {
  if (cutiBelumTerpasang(e)) return PESAN_SEDANG_DIPERBARUI;
  const msg = String(e?.message ?? "");
  if (/size|too large|exceeded/i.test(msg)) return "Foto terlalu besar. Pilih foto lain.";
  if (/mime|type/i.test(msg)) return "Format foto tidak didukung. Pilih foto lain.";
  return "Foto gagal terunggah. Cek sinyal lalu coba lagi.";
}

export type CutiDisetujui = {
  employee_id: string;
  jenis: string;
  tanggal_mulai: string;
  tanggal_selesai: string | null;
  tanggal_alfa?: string[] | null;
};

// Tanggal yang dimaafkan dari Alfa oleh satu pengajuan yang SUDAH disetujui.
// Lembur bukan izin tidak masuk; tanggal_alfa = izin tanpa jatah cukup → tetap Alfa (potong gaji).
export function tanggalTertutupCuti(c: CutiDisetujui): string[] {
  if (c.jenis === "Lembur") return [];
  const alfa = new Set(c.tanggal_alfa ?? []);
  return rentangTanggal(c.tanggal_mulai, c.tanggal_selesai ?? c.tanggal_mulai).filter((t) => !alfa.has(t));
}

export type SaldoCuti = {
  employee_id: string;
  jatah_tahunan: number;
  tgl_masuk: string | null;
  berlaku_mulai: string | null;
  hak: number;
  terpakai: number;
  menunggu: number;
  sisa: number;
};

// Kalimat ringkas saldo untuk karyawan & HR.
export function ringkasSaldoCuti(s: SaldoCuti | null | undefined, tahun: number): string {
  if (!s || s.jatah_tahunan <= 0) return "Belum punya jatah cuti tahunan. Untuk tidak masuk, ajukan Izin.";
  if (!s.tgl_masuk) return "Tanggal masuk kerja belum diisi HR, jatah cuti belum bisa dihitung.";
  if (s.hak <= 0 && s.berlaku_mulai && Number(s.berlaku_mulai.slice(0, 4)) > tahun) {
    return `Jatah cuti mulai berlaku ${tanggalIndo(s.berlaku_mulai)} (genap 1 tahun kerja).`;
  }
  return `Sisa cuti ${tahun}: ${s.sisa} hari dari ${s.hak} hari`
    + (s.menunggu > 0 ? ` · ${s.menunggu} hari masih menunggu persetujuan` : "") + ".";
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
export function tanggalIndo(tgl: string): string {
  const [y, m, d] = tgl.split("-");
  return `${Number(d)} ${BULAN[Number(m) - 1] ?? m} ${y}`;
}
