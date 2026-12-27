// THR & tunjangan cuti. Dasar: Permenaker 6/2016 (masa kerja ≥12 bulan = 1 bulan upah; 1–12 bulan = masa kerja/12).
import { masukCakupan, type ConfigCuti, type ConfigThr, type OrangCakupan } from "./config";
import { bulanPenuh, jumlahHari, selisihBulan } from "./tanggal";

export type HasilThr = { nilai: number; keterangan: string };
const upah = (basis: string, gp: number, tetap: number) => gp + (basis === "gaji_pokok_tetap" ? tetap : 0);
const n2 = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });

export function hitungThr(i: { config: ConfigThr; karyawan: OrangCakupan; masuk: string | null; tanggal: string; gajiPokok: number; tunjanganTetap: number }): HasilThr {
  if (!i.masuk) return { nilai: 0, keterangan: "Tanggal masuk karyawan belum diisi" };
  if (i.masuk > i.tanggal) return { nilai: 0, keterangan: "Belum masuk kerja" };
  const p = i.config.profil.find((x) => masukCakupan(x.cakupan, i.karyawan))!;
  const bulan = bulanPenuh(i.masuk, i.tanggal);
  if (bulan < i.config.minBulan) return { nilai: 0, keterangan: `Masa kerja ${bulan} bulan, minimal ${i.config.minBulan} bulan` };
  const dasar = upah(p.basis, i.gajiPokok, i.tunjanganTetap);
  if (bulan >= 12) {
    const t = p.progresif ? p.tingkat.filter((x) => bulan >= x.minTahun * 12).at(-1) : undefined;
    const pengali = t?.pengali ?? p.pengali;
    return { nilai: Math.round(dasar * pengali), keterangan: `${p.nama}: ${n2(pengali)} × upah${t ? ` (masa kerja ≥ ${n2(t.minTahun)} tahun)` : ""}` };
  }
  const [bagi, per] = p.prorata === "hari" ? [Math.min(365, jumlahHari(i.masuk, i.tanggal)), 365] : [Math.min(12, selisihBulan(i.masuk, i.tanggal)), 12];
  return { nilai: Math.round((dasar * p.pengali * bagi) / per), keterangan: `${p.nama}: pro rata ${bagi}/${per} × ${n2(p.pengali)} × upah` };
}

export function hitungTunjanganCuti(i: { config: ConfigCuti; masuk: string | null; tanggal: string; gajiPokok: number; tunjanganTetap: number }): HasilThr {
  if (!i.config.aktif) return { nilai: 0, keterangan: "Tunjangan cuti belum diaktifkan" };
  if (!i.masuk) return { nilai: 0, keterangan: "Tanggal masuk karyawan belum diisi" };
  const bulan = i.masuk > i.tanggal ? 0 : bulanPenuh(i.masuk, i.tanggal);
  if (bulan < i.config.minBulan) return { nilai: 0, keterangan: `Masa kerja ${bulan} bulan, minimal ${i.config.minBulan} bulan` };
  return { nilai: Math.round(upah(i.config.basis, i.gajiPokok, i.tunjanganTetap) * i.config.pengali), keterangan: `${n2(i.config.pengali)} × upah` };
}
