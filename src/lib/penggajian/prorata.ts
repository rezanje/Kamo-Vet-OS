// Pro rata gaji pokok: masuk/berhenti di tengah periode dan kenaikan gaji di tengah periode.
import { masukCakupan, type ConfigProrata, type OrangCakupan, type ProfilProrata } from "./config";
import { deretHari, hariMinggu } from "./tanggal";

export type HasilProrata = { nilai: number; penuh: number; hariDibayar: number; hariPembagi: number; berubah: boolean; keterangan: string | null };

export const profilProrata = (c: ConfigProrata, k: OrangCakupan): ProfilProrata => c.profil.find((p) => masukCakupan(p.cakupan, k)) ?? c.profil.at(-1)!;

/** Hari yang benar-benar masih/ sudah bekerja di periode ini. */
export function hariBekerja(c: Pick<ProfilProrata, "tanggalBerhentiDihitung">, awal: string, akhir: string, masuk: string | null, berhenti: string | null): (t: string) => boolean {
  return (t) => t >= awal && t <= akhir && (!masuk || t >= masuk) && (!berhenti || t < berhenti || (c.tanggalBerhentiDihitung && t === berhenti));
}

// Tanggal tanpa jadwal memakai pola minggu kerja, supaya pembaginya tetap wajar walau jadwalnya belum lengkap.
const hariLibur = (libur: ReadonlyMap<string, boolean>, mingguKerja: 5 | 6) => (t: string) =>
  libur.get(t) ?? (mingguKerja === 5 ? [0, 6].includes(hariMinggu(t)) : hariMinggu(t) === 0);

/**
 * Potongan per hari tidak hadir = gaji pokok yang dibayar periode ini ÷ hari kerja selama masih bekerja di periode ini.
 * Gaji yang sudah dipro rata karena masuk/berhenti dibagi hari di rentang yang sama, jadi tidak terpotong dua kali.
 */
export function tarifBolosProrata(i: {
  gajiPokok: number; awal: string; akhir: string; bekerja: (t: string) => boolean; libur: ReadonlyMap<string, boolean>; mingguKerja: 5 | 6;
}): { tarif: number; hariKerja: number } {
  const off = hariLibur(i.libur, i.mingguKerja);
  const hariKerja = deretHari(i.awal, i.akhir).filter((t) => i.bekerja(t) && !off(t)).length;
  return { tarif: hariKerja > 0 ? Math.max(0, i.gajiPokok) / hariKerja : 0, hariKerja };
}

export function hitungProrata(i: {
  config: ProfilProrata; gajiPokok: number; awal: string; akhir: string; masuk: string | null; berhenti: string | null;
  perubahan: { berlaku: string; gajiLama: number }[]; libur: ReadonlyMap<string, boolean>;
}): HasilProrata {
  const { config: c, gajiPokok, awal, akhir } = i;
  const bekerja = hariBekerja(c, awal, akhir, i.masuk, i.berhenti);
  const off = hariLibur(i.libur, c.mingguKerja);
  const dihitung = (t: string) => (c.basis === "hari_kalender" && !c.kurangiDayOff) || !off(t);
  const semua = deretHari(awal, akhir);
  const dibayar = semua.filter((t) => bekerja(t) && dihitung(t));
  const seluruhnya = semua.every(bekerja);

  const ubah = [...i.perubahan].filter((p) => p.berlaku > awal && p.berlaku <= akhir).sort((a, b) => a.berlaku.localeCompare(b.berlaku));
  const gajiTanggal = (t: string) => ubah.find((p) => t < p.berlaku)?.gajiLama ?? gajiPokok;
  const promosi = c.promosi === "proporsional" && ubah.length > 0 && dibayar.length > 0;
  const rata = promosi ? dibayar.reduce((s, t) => s + gajiTanggal(t), 0) / dibayar.length : gajiPokok;

  const pembagi = c.basis === "manual" ? c.hariManual : semua.filter(dihitung).length;
  const potong = !seluruhnya && c.masukKeluar === "proporsional";
  const faktor = !potong ? (semua.some(bekerja) ? 1 : 0) : pembagi > 0 ? Math.min(1, dibayar.length / pembagi) : 0;
  const nilai = Math.round(rata * faktor);
  const alasan = [potong && `${dibayar.length}/${pembagi} hari`, promosi && "gaji berubah di tengah periode"].filter(Boolean);
  return { nilai: promosi || faktor !== 1 ? nilai : gajiPokok, penuh: gajiPokok, hariDibayar: dibayar.length, hariPembagi: pembagi,
    berubah: promosi || faktor !== 1, keterangan: alasan.length ? `Pro rata ${alasan.join(", ")}` : null };
}
