// Iuran BPJS satu bulan. Tarif, batas upah, dan UMP seluruhnya dari pengaturan (berubah tiap tahun).
import { KOMPONEN_BPJS, type ArahBulat, type BasisBpjs, type ConfigBpjs, type KunciBpjs } from "./config";

export type PesertaBpjs = { kesehatan: boolean; ketenagakerjaan: boolean; pensiun: boolean; /** Kosong = domisili kantor / basis Default. */ provinsi: string | null; basisLain: string | null };
export type HasilBpjs = { iuran: Record<KunciBpjs, number>; basis: { kesehatan: number; ketenagakerjaan: number; pensiun: number };
  karyawan: number; kesehatanPerusahaan: number; ketenagakerjaanPerusahaan: number; /** Premi yang menambah bruto PPh 21: Kesehatan, JKK, JKM dari perusahaan. */ premiKenaPajak: number };

export function bulatkan(n: number, arah: ArahBulat, satuan = 1): number {
  if (arah === "tidak") return Math.round(n * 100) / 100;
  // Buang galat pecahan biner sebelum membulatkan ke atas/bawah.
  const x = Math.round((n / satuan) * 1e6) / 1e6;
  return (arah === "atas" ? Math.ceil(x) : arah === "bawah" ? Math.floor(x) : Math.round(x)) * satuan;
}

export function hitungBpjs(c: ConfigBpjs, gajiPokok: number, tunjanganTetap: number, p: PesertaBpjs): HasilBpjs {
  const ump = (c.ump.find((u) => u.provinsi === p.provinsi) ?? c.ump.find((u) => u.provinsi === c.domisili))?.total ?? 0;
  const lain = (c.basisLain.find((b) => b.id === p.basisLain) ?? c.basisLain[0])?.total ?? 0;
  // Upah di bawah UMP dihitung dari UMP; basis "lainnya" dipakai persis seperti yang diketik.
  const dasar = (b: BasisBpjs) => {
    if (b === "ump") return ump;
    if (b === "lain") return lain;
    const upah = gajiPokok + (b === "gaji_pokok_tetap" ? tunjanganTetap : 0);
    return upah > 0 ? Math.max(upah, ump) : 0;
  };
  const tk = dasar(c.basisKetenagakerjaan);
  const basis = { kesehatan: Math.min(dasar(c.basisKesehatan), c.batasKesehatan), ketenagakerjaan: tk, pensiun: Math.min(tk, c.batasPensiun) };
  const iuran = Object.fromEntries(KOMPONEN_BPJS.map((k) => {
    const kes = k.startsWith("kes_"), jp = k.startsWith("jp_");
    const ikut = kes ? c.kesehatan && p.kesehatan : c.ketenagakerjaan && p.ketenagakerjaan && (!jp || p.pensiun);
    const nilai = kes ? basis.kesehatan : jp ? basis.pensiun : basis.ketenagakerjaan;
    return [k, ikut ? bulatkan((nilai * c.persen[k]) / 100, c.bulat[k]) : 0];
  })) as Record<KunciBpjs, number>;
  return { iuran, basis, karyawan: iuran.kes_karyawan + iuran.jht_karyawan + iuran.jp_karyawan, kesehatanPerusahaan: iuran.kes_perusahaan,
    ketenagakerjaanPerusahaan: iuran.jht_perusahaan + iuran.jp_perusahaan + iuran.jkk + iuran.jkm, premiKenaPajak: iuran.kes_perusahaan + iuran.jkk + iuran.jkm };
}
