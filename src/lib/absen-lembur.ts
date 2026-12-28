// Lembur lewat absen: masuk lembur → pulang lembur + catatan (migrasi 20261231100000).
// Murni — kartu di /me, layar persetujuan, dan tesnya memakai aturan yang sama.
import type { JenisAbsen } from "./absensi-mandiri";

export const BATAS_LEMBUR_MS = 16 * 3600_000;   // sama dengan private.lembur_lupa_pulang()

// Nama lin-/lout- membedakan foto lembur dari foto absen biasa di bucket yang sama.
export function pathFotoLembur(employeeId: string, tanggal: string, jenis: JenisAbsen, id: string): string {
  return `${employeeId}/${tanggal}/${jenis === "masuk" ? "lin" : "lout"}-${id}.jpg`;
}

export type LemburSaya = {
  id: string; tanggal: string; jam: number | null; status: string; alasan: string | null;
  waktu_mulai: string | null; waktu_selesai: string | null; catatan_penyetuju: string | null;
};

// Lewat 16 jam, atau sudah absen masuk biasa lagi setelah mulai lembur = lupa absen pulang lembur (HR yang mengisi jamnya).
export function lemburLupaPulang(waktuMulai: string, sekarangMs: number, masukBiasaTerakhir?: string | null): boolean {
  const mulai = new Date(waktuMulai).getTime();
  return sekarangMs > mulai + BATAS_LEMBUR_MS
    || (!!masukBiasaTerakhir && new Date(masukBiasaTerakhir).getTime() > mulai);
}

export function durasiLembur(jam: number | string | null): string {
  if (jam === null) return "—";
  const menit = Math.round(Number(jam) * 60);
  const j = Math.floor(menit / 60);
  const m = menit % 60;
  return [j > 0 ? `${j} jam` : "", m > 0 || j === 0 ? `${m} menit` : ""].filter(Boolean).join(" ");
}

export function jamWib(waktu: string | null): string | null {
  return waktu ? new Date(new Date(waktu).getTime() + 7 * 3600_000).toISOString().slice(11, 16) : null;
}

export type HasilLembur = { jenis: JenisAbsen; jam: string; menit: number | null; cabang: string | null };

export function pesanSuksesLembur(h: HasilLembur): string {
  const awal = `Absen ${h.jenis} lembur jam ${h.jam} tercatat${h.cabang ? ` di ${h.cabang}` : ""}.`;
  return h.jenis === "masuk"
    ? `${awal} Jangan lupa absen pulang lembur kalau sudah selesai.`
    : `${awal} Lembur ${durasiLembur((h.menit ?? 0) / 60)}, menunggu persetujuan.`;
}
