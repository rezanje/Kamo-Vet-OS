// Insentif Dokter -> slip gaji (permintaan Reza/Aldi, 19 Des 2026) — logika murni, dites di
// __tests__/insentif-dokter-gaji.test.ts.
//
// Angka insentif per dokter diambil APA ADANYA dari hitungan laporan Insentif Dokter (hitungInsentifDokter) untuk
// rentang satu periode gaji (tanggal 1 s/d akhir bulan), semua cabang. Tidak ada rumus kedua: slip = laporan.
// Di slip, insentif masuk sebagai satu baris komponen tunjangan "Insentif dokter" sehingga ikut menambah total gaji
// dan jurnal beban gaji, tanpa kolom database baru.

import { labelPersen, type HasilInsentif, type KategoriInsentif } from "./insentif-dokter";

/** Penanda `source` baris komponen slip yang berasal dari insentif dokter. */
export const SUMBER_INSENTIF_DOKTER = "insentif_dokter";

export type InsentifGaji = {
  employeeId: string;
  nama: string;
  kategori: KategoriInsentif;
  persen: number;
  /** V/X/Y/Z: jumlah omset semua cabang (dasar persen). A/B: null (nominal per item). */
  omset: number | null;
  total: number;
};

export function ringkasInsentifUntukGaji(hasil: HasilInsentif): Map<string, InsentifGaji> {
  const per = new Map<string, InsentifGaji>();
  for (const b of hasil.dokter) {
    const persenKategori = b.kategori !== "A" && b.kategori !== "B";
    per.set(b.employeeId, {
      employeeId: b.employeeId,
      nama: b.nama,
      kategori: b.kategori,
      persen: b.persen,
      omset: persenKategori ? b.perCabang.reduce((j, c) => j + c.omset, 0) : null,
      total: b.total,
    });
  }
  return per;
}

export function namaKomponenInsentif(i: InsentifGaji): string {
  return i.omset === null
    ? `Insentif dokter (kategori ${i.kategori} · nominal per item)`
    : `Insentif dokter (kategori ${i.kategori} · ${labelPersen(i.persen)} omset)`;
}

/** Baris komponen slip untuk satu dokter; null bila insentifnya nol (tidak perlu baris kosong di slip). */
export function komponenInsentifDokter(i: InsentifGaji | undefined) {
  if (!i || i.total === 0) return null;
  return {
    name: namaKomponenInsentif(i),
    type: "tunjangan" as const,
    basis: null,
    ratePercent: null,
    amount: i.total,
    source: SUMBER_INSENTIF_DOKTER,
    scope: null,
  };
}

/** Dokter yang punya insentif periode ini tetapi tidak ikut penggajian (bukan karyawan Aktif) — supaya tidak hilang diam-diam. */
export function insentifTanpaSlip(per: ReadonlyMap<string, InsentifGaji>, idDigaji: ReadonlySet<string>): InsentifGaji[] {
  return [...per.values()]
    .filter((i) => i.total !== 0 && !idDigaji.has(i.employeeId))
    .sort((a, b) => a.nama.localeCompare(b.nama, "id-ID"));
}

/** Jumlah insentif dokter dari rincian komponen slip yang tersimpan. */
export function jumlahInsentifDariRincian(rincian: readonly { source: string | null; amount: number }[] | null | undefined): number {
  return (rincian ?? []).filter((c) => c.source === SUMBER_INSENTIF_DOKTER).reduce((j, c) => j + Number(c.amount), 0);
}
