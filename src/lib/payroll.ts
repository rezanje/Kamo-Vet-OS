// Hitungan slip gaji (migrasi 0090) — murni, dites di __tests__/payroll.test.ts.
//
// Semua angka berasal dari data yang sudah ada: jadwal shift, absensi, cuti disetujui,
// lembur disetujui, komponen gaji, cicilan kasbon, dan reimburse disetujui.

import { potonganTelat, menitTelat, type AturanGaji } from "./payroll-aturan";
import { cicilanSemuaKasbon, cicilanTertutupGaji, type KasbonBerjalan } from "./kasbon";

export type HariJadwal = {
  tanggal: string;
  isLibur: boolean;
  jamMasuk: string | null;      // jam shift yang dijadwalkan
};

export type HariAbsen = {
  tanggal: string;
  jamMasuk: string | null;
};

export type KomponenDipakai = { tipe: "tunjangan" | "potongan"; nominal: number };

export type InputGaji = {
  gajiPokok: number;
  jadwal: HariJadwal[];
  absen: HariAbsen[];
  tanggalCuti: string[];        // cuti/izin/sakit yang SUDAH disetujui
  jamLembur: number;            // total jam lembur yang sudah disetujui
  komponen: KomponenDipakai[];
  reimburse: number;            // reimburse disetujui yang dibayar periode ini
  komisi: number;               // komisi penjualan periode ini (migrasi 0091)
  // Bisa lebih dari satu: kasbon yang diajukan sendiri + utang selisih kas dari
  // tutup shift. Dulu tipenya tunggal, jadi utang kedua tidak pernah dipotong.
  kasbon: KasbonBerjalan[];
  penyesuaian: number;          // koreksi manual pemilik (boleh negatif)
  aturan: AturanGaji;
  /** Hari terjadwal yang bayarannya per shift: tidak masuk = shift itu tidak dibayar, jadi tidak kena potongan bolos lagi. */
  tanggalPerShift?: string[];
  /** Tanggal saat dihitung: hari ini dan sesudahnya belum bisa dinilai tidak hadir. Kosong = semua hari dinilai. */
  hariIni?: string;
  /** Potongan per hari tidak hadir bila prorata (tidak dibulatkan). Kosong = nominal tetap di Aturan gaji. */
  tarifBolos?: number;
  /** Upah lembur dari tab Lembur (rupiah). Kosong = jam × tarif per jam di Aturan gaji (perilaku lama). */
  upahLembur?: number;
};

export type RincianGaji = {
  gajiPokok: number;
  tunjangan: number;
  upahLembur: number;
  reimburse: number;
  komisi: number;
  potonganTetap: number;
  potonganTelat: number;
  potonganBolos: number;
  cicilanKasbon: number;
  /** Rincian per kasbon — pengesahan gaji butuh tahu cicilan mana untuk utang mana. */
  cicilanPerKasbon: { id?: string; jumlah: number }[];
  penyesuaian: number;
  total: number;
  hariKerja: number;
  hariHadir: number;
  hariBolos: number;
  /** Bagian dari hariBolos yang tidak dipotong karena shift-nya memang dibayar per kehadiran. */
  hariBolosPerShift: number;
  /** Hari kerja terjadwal yang belum lewat dan belum ada absennya. */
  hariBelumLewat: number;
  menitTelat: number;
  jamLembur: number;
};

export function hitungGaji(i: InputGaji): RincianGaji {
  const absenPer = new Map(i.absen.map((a) => [a.tanggal, a]));
  const cuti = new Set(i.tanggalCuti);
  const perShift = new Set(i.tanggalPerShift);

  // Hari kerja = hari yang DIJADWALKAN masuk. Hari libur terjadwal tidak dihitung
  // sama sekali, jadi tidak mungkin jadi bolos.
  const hariKerja = i.jadwal.filter((h) => !h.isLibur);

  let menitTelatTotal = 0;
  let potTelat = 0;
  let hadir = 0;
  let bolos = 0;
  let bolosPerShift = 0;
  let belumLewat = 0;

  for (const h of hariKerja) {
    const a = absenPer.get(h.tanggal);
    if (a?.jamMasuk) {
      hadir += 1;
      const telat = menitTelat(h.jamMasuk, a.jamMasuk);
      menitTelatTotal += telat;
      // Potongan dihitung PER HARI supaya batas atas harian berlaku benar —
      // menjumlahkan menit sebulan lalu memotong sekali akan salah besar.
      potTelat += potonganTelat(telat, i.aturan);
      continue;
    }
    // Tidak absen: bolos, kecuali hari itu memang cuti/izin yang sudah disetujui.
    if (cuti.has(h.tanggal)) continue;
    if (i.hariIni && h.tanggal >= i.hariIni) { belumLewat += 1; continue; }
    bolos += 1;
    if (perShift.has(h.tanggal)) bolosPerShift += 1;
  }

  const tunjangan = i.komponen.filter((k) => k.tipe === "tunjangan").reduce((a, k) => a + Number(k.nominal), 0);
  const potonganTetap = i.komponen.filter((k) => k.tipe === "potongan").reduce((a, k) => a + Number(k.nominal), 0);

  const upahLembur = i.upahLembur ?? Math.round(Number(i.jamLembur) * i.aturan.lembur_per_jam);
  // Prorata tidak pernah memotong lebih dari gaji pokok yang dibayar periode ini.
  const potBolos = i.tarifBolos === undefined
    ? Math.round((bolos - bolosPerShift) * i.aturan.bolos_per_hari)
    : Math.min(Math.round((bolos - bolosPerShift) * i.tarifBolos), Math.round(Number(i.gajiPokok)));
  const komisi = Math.round(Number(i.komisi) || 0);

  // Gaji sebelum cicilan = batas atas yang bisa dipotong untuk utang.
  const sebelumCicilan =
    Number(i.gajiPokok) + tunjangan + upahLembur + Number(i.reimburse) + komisi + Number(i.penyesuaian)
    - potonganTetap - potTelat - potBolos;

  // Yang dilaporkan adalah cicilan yang BENAR-BENAR tertutup gaji. Kalau utangnya
  // lebih besar dari gaji bersih, sisanya tetap jadi utang — bukan dianggap lunas.
  const cicilanPerKasbon = cicilanTertutupGaji(cicilanSemuaKasbon(i.kasbon ?? []), sebelumCicilan);
  const cicilan = cicilanPerKasbon.reduce((a, c) => a + c.jumlah, 0);

  const total = sebelumCicilan - cicilan;

  return {
    gajiPokok: Number(i.gajiPokok),
    tunjangan,
    upahLembur,
    reimburse: Number(i.reimburse),
    komisi,
    potonganTetap,
    potonganTelat: potTelat,
    potonganBolos: potBolos,
    cicilanKasbon: cicilan,
    cicilanPerKasbon,
    penyesuaian: Number(i.penyesuaian),
    // Gaji bersih tidak boleh negatif: potongan yang melebihi gaji ditahan, bukan
    // ditagihkan diam-diam lewat slip.
    total: Math.max(0, Math.round(total)),
    hariKerja: hariKerja.length,
    hariHadir: hadir,
    hariBolos: bolos,
    hariBolosPerShift: bolosPerShift,
    hariBelumLewat: belumLewat,
    menitTelat: menitTelatTotal,
    jamLembur: Number(i.jamLembur),
  };
}

export const AKUN_BEBAN_GAJI = "710001";

// Baris jurnal penggajian satu periode (semua karyawan digabung).
//   Dr Beban Gaji  = gaji bersih + cicilan kasbon yang dipotong
//   Cr Piutang Karyawan = cicilan kasbon, per akun asalnya (utang karyawan berkurang, bukan beban baru)
//   Cr Kas/Bank    = gaji bersih yang benar-benar keluar
// Bruto diturunkan dari netto + cicilan supaya jurnal SELALU seimbang, termasuk saat
// gaji bersih sempat dibatasi nol.
export function jurnalPenggajian(
  kasCode: string,
  netto: number,
  /** Cicilan kasbon per akun piutang asalnya (lihat cicilanPerAkun). */
  cicilanKasbon: { akun: string; jumlah: number }[],
  /** Uang yang ditahan/ditanggung perusahaan: `beban` kosong = potongan karyawan (bagian dari beban gaji). */
  iuran: { akunUtang: string; jumlah: number; beban?: string }[] = [],
  akunBeban: string = AKUN_BEBAN_GAJI,
): { code: string; debit: number; credit: number }[] {
  const bersih = Math.round(Number(netto) || 0);
  const piutang = cicilanKasbon.map((c) => ({ akun: c.akun, jumlah: Math.round(Number(c.jumlah) || 0) })).filter((c) => c.jumlah > 0);
  const cicilan = piutang.reduce((a, c) => a + c.jumlah, 0);
  // Potongan PPh 21/BPJS karyawan tetap beban gaji, tetapi uangnya terutang ke negara/BPJS, bukan keluar ke karyawan.
  // Iuran yang ditanggung perusahaan punya akun bebannya sendiri. Akun yang sama digabung jadi satu baris.
  const debit = new Map([[akunBeban, bersih + cicilan]]);
  const utang = new Map<string, number>();
  for (const x of iuran) {
    const n = Math.round(Number(x.jumlah) || 0);
    if (n <= 0) continue;
    const beban = x.beban ?? akunBeban;
    debit.set(beban, (debit.get(beban) ?? 0) + n);
    utang.set(x.akunUtang, (utang.get(x.akunUtang) ?? 0) + n);
  }
  const lines = [...debit].map(([code, jumlah]) => ({ code, debit: jumlah, credit: 0 }));
  for (const c of piutang) lines.push({ code: c.akun, debit: 0, credit: c.jumlah });
  for (const [code, jumlah] of utang) lines.push({ code, debit: 0, credit: jumlah });
  lines.push({ code: kasCode, debit: 0, credit: bersih });
  return lines;
}

/** Pecah slip: sebagian uang keluar dari rekening kas (tunai), sisanya tetap dari rekening transfer. */
export function pecahKas<T extends { code: string; debit: number; credit: number }>(lines: T[], kasCode: string, tunaiCode: string, tunai: number): { code: string; debit: number; credit: number }[] {
  const n = Math.round(Number(tunai) || 0);
  if (n <= 0 || tunaiCode === kasCode) return lines;
  const i = lines.findLastIndex((l) => l.code === kasCode && l.credit >= n);
  if (i < 0) throw new Error("Bagian tunai melebihi gaji yang dibayarkan");
  return [...lines.slice(0, i), { ...lines[i], credit: lines[i].credit - n }, ...lines.slice(i + 1), { code: tunaiCode, debit: 0, credit: n }];
}
