// Simulasi pesangon. Tabel bulan upah: PP 35/2021 Pasal 40 (UP, UPMK) dan Pasal 16 (kompensasi PKWT).
// Pengali alasan PHK TIDAK ditebak: diisi pengguna, karena UU 27/2026 mengubah sebagian pengali.
import type { ConfigPesangon } from "./config";
import { bulanPenuh } from "./tanggal";

export const bulanUp = (tahun: number) => Math.min(9, Math.floor(tahun) + 1);
export const bulanUpmk = (tahun: number) => tahun < 3 ? 0 : tahun >= 24 ? 10 : Math.floor(tahun / 3) + 1;

export function hitungPesangon(i: { config: ConfigPesangon; masuk: string; berhenti: string; upah: number; pengaliUp: number; pengaliUpmk: number; sisaCuti: number; hariKerjaSebulan: number; hakLain: number; pkwt: boolean }) {
  const bulan = i.berhenti < i.masuk ? 0 : bulanPenuh(i.masuk, i.berhenti);
  const tahun = bulan / 12;
  const up = !i.pkwt && i.config.up ? Math.round(bulanUp(tahun) * i.pengaliUp * i.upah) : 0;
  const upmk = !i.pkwt && i.config.upmk ? Math.round(bulanUpmk(tahun) * i.pengaliUpmk * i.upah) : 0;
  const uph = i.config.uph ? Math.round((i.sisaCuti * i.upah) / i.hariKerjaSebulan + i.hakLain) : 0;
  const pkwt = i.pkwt && i.config.pkwt && bulan >= 1 ? Math.round((bulan / 12) * i.upah) : 0;
  return { bulan, up, upmk, uph, pkwt, total: up + upmk + uph + pkwt };
}
