// Upah lembur per pengajuan yang disetujui. Tangga jam "Pemerintah" = PP 35/2021 Pasal 31.
import { masukCakupan, type AturanLembur, type ConfigLembur, type OrangCakupan, type TipeLembur } from "./config";
import { hitungFormula } from "./formula";
import { hariMinggu } from "./tanggal";

type Tangga = { jam: number | null; pengali: number }[];
export const TANGGA_PEMERINTAH: Record<Exclude<TipeLembur, "custom">, { label: string; tangga: Tangga; maksJam: number | null }> = {
  pemerintah_1: { label: "Hari kerja (jam pertama 1,5×, berikutnya 2×)", tangga: [{ jam: 1, pengali: 1.5 }, { jam: null, pengali: 2 }], maksJam: 4 },
  pemerintah_2: { label: "Hari libur, 5 hari kerja/minggu (8 jam 2×, jam ke-9 3×, berikutnya 4×)", tangga: [{ jam: 8, pengali: 2 }, { jam: 1, pengali: 3 }, { jam: null, pengali: 4 }], maksJam: 12 },
  pemerintah_3: { label: "Hari libur, 6 hari kerja/minggu (7 jam 2×, jam ke-8 3×, berikutnya 4×)", tangga: [{ jam: 7, pengali: 2 }, { jam: 1, pengali: 3 }, { jam: null, pengali: 4 }], maksJam: 11 },
  pemerintah_4: { label: "Libur resmi di hari kerja terpendek (5 jam 2×, jam ke-6 3×, berikutnya 4×)", tangga: [{ jam: 5, pengali: 2 }, { jam: 1, pengali: 3 }, { jam: null, pengali: 4 }], maksJam: 9 },
};

export type PengajuanLembur = { tanggal: string; jam: number };
export type RincianLembur = { tanggal: string; jam: number; diakui: number; aturan: string | null; upahSejam: number; upah: number; catatan?: string };

export function upahSejam(a: AturanLembur, gajiPokok: number, tunjanganTetap: number): number {
  if (a.basis === "nominal" || a.basis === "nominal_harian") return a.nominal;
  if (a.basis === "gp_173") return gajiPokok / 173;
  if (a.basis === "gp_tetap_173") return (gajiPokok + tunjanganTetap) / 173;
  return Math.max(0, hitungFormula(a.formula, { GAJI_POKOK: gajiPokok, TUNJANGAN_TETAP: tunjanganTetap }));
}

export function jamDiakui(jam: number, c: ConfigLembur, minAturan: number): number {
  const menit = Math.round(jam * 60);
  if (menit < Math.max(c.minMenit, minAturan)) return 0;
  const r = c.pengakuan.find((t) => menit >= t.dariMenit && menit <= t.sampaiMenit);
  return r ? r.diakuiMenit / 60 : jam;
}

function upahTangga(jam: number, sejam: number, a: AturanLembur): number {
  if (a.basis === "nominal_harian") return jam > 0 ? a.nominal : 0;
  if (a.tipe !== "custom") {
    let sisa = jam, total = 0;
    for (const t of TANGGA_PEMERINTAH[a.tipe].tangga) {
      const pakai = t.jam === null ? sisa : Math.min(sisa, t.jam);
      total += pakai * t.pengali * sejam; sisa -= pakai;
    }
    return total;
  }
  // Custom: durasi interval (bila diisi) membuang sisa yang belum genap. Rate rupiah berlaku per N jam, proporsional.
  const i = (a.intervalMenit ?? 0) / 60;
  let sisa = i ? Math.floor(jam / i + 1e-9) * i : jam, total = 0;
  for (const t of a.tingkat) {
    const pakai = t.jam === null ? sisa : Math.min(sisa, t.jam);
    total += t.jenis === "pengali" ? pakai * t.nilai * sejam : (pakai / a.perJam) * t.nilai;
    sisa -= pakai;
  }
  return total;
}

export function hitungLembur(i: {
  config: ConfigLembur; karyawan: OrangCakupan; gajiPokok: number; tunjanganTetap: number; pengajuan: PengajuanLembur[];
  /** tanggal → libur?; tanggal tanpa jadwal dianggap hari kerja dan diberi catatan. */
  libur: ReadonlyMap<string, boolean>;
}): { total: number; jam: number; rincian: RincianLembur[]; tanpaAturan: string[] } {
  // Durasi minimum, pengakuan, dan tangga jam berlaku per HARI: pengajuan di tanggal yang sama digabung.
  const perHari = new Map<string, number>();
  for (const p of i.pengajuan) perHari.set(p.tanggal, (perHari.get(p.tanggal) ?? 0) + p.jam);
  const rincian = [...perHari].map(([tanggal, jam]) => ({ tanggal, jam })).sort((a, b) => a.tanggal.localeCompare(b.tanggal)).map((p): RincianLembur => {
    const libur = i.libur.get(p.tanggal);
    const a = i.config.aturan.find((x) => x.hari.includes(hariMinggu(p.tanggal))
      && (x.jenisHari === "semua" || (x.jenisHari === "libur") === (libur === true)) && masukCakupan(x.cakupan, i.karyawan));
    if (!a) return { ...p, diakui: 0, aturan: null, upahSejam: 0, upah: 0, catatan: "Tidak ada pengaturan lembur yang cocok" };
    const sejam = upahSejam(a, i.gajiPokok, i.tunjanganTetap);
    const diakui = jamDiakui(p.jam, i.config, a.minMenit);
    const maks = a.tipe === "custom" ? null : TANGGA_PEMERINTAH[a.tipe].maksJam;
    const catatan = diakui === 0 ? "Di bawah durasi minimum"
      : maks !== null && diakui > maks ? `Melebihi ${maks} jam yang diatur PP 35/2021`
        : libur === undefined ? "Tidak ada jadwal di tanggal ini, dianggap hari kerja" : undefined;
    return { ...p, diakui, aturan: a.nama, upahSejam: Math.round(sejam), upah: Math.round(upahTangga(diakui, sejam, a)), ...(catatan ? { catatan } : {}) };
  });
  return { rincian, total: rincian.reduce((s, r) => s + r.upah, 0), jam: rincian.reduce((s, r) => s + r.diakui, 0),
    tanpaAturan: rincian.filter((r) => r.aturan === null).map((r) => r.tanggal) };
}
