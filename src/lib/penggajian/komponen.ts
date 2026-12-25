// Nilai komponen bertipe Manual / Output / Kehadiran.
import { menitPulangCepat, menitTelatShift } from "../absensi-shift";
import { hitungFormula, periksaFormula, VARIABEL_KEHADIRAN } from "./formula";
import { hariMinggu } from "./tanggal";

export const TIPE_KOMPONEN = ["tetap", "manual", "output_tetap", "output_berjenjang", "output", "kehadiran"] as const;
export type TipeKomponen = (typeof TIPE_KOMPONEN)[number];
export const LABEL_TIPE: Record<TipeKomponen, string> = {
  tetap: "Tetap", manual: "Manual", output_tetap: "Berdasarkan Output Tetap", output_berjenjang: "Berdasarkan Output Berjenjang", output: "Berdasarkan Output", kehadiran: "Berdasarkan Kehadiran",
};
export const KETERANGAN_TIPE: Record<TipeKomponen, string> = {
  tetap: "Nominal sama setiap periode, otomatis masuk slip.",
  manual: "Nominal diketik di slip setiap periode.",
  output_tetap: "Tarif per output × jumlah output. Tarif sama untuk semua karyawan.",
  output_berjenjang: "Tarif per output mengikuti jenjang jumlah output.",
  output: "Tarif per output × jumlah output. Tarif boleh berbeda per karyawan.",
  kehadiran: "Nominal × jumlah kehadiran yang memenuhi syarat.",
};
export const berbasisOutput = (t: TipeKomponen) => t === "output_tetap" || t === "output_berjenjang" || t === "output";

export type AturanKehadiran = { statusHari: "kerja" | "libur" | "semua"; hari: number[]; fullShift: boolean; per: "shift" | "hari"; batas: number | null; lokasi: string[]; formula: string };
export type AturanBerjenjang = { jenjang: { sampai: number | null; tarif: number }[] };
export type AturanKomponen = Partial<AturanKehadiran & AturanBerjenjang>;

export function parseAturanKomponen(tipe: TipeKomponen, nilai: unknown): AturanKomponen {
  const o = (nilai && typeof nilai === "object" ? nilai : {}) as Record<string, unknown>;
  if (tipe === "output_berjenjang") {
    const j = Array.isArray(o.jenjang) ? o.jenjang as Record<string, unknown>[] : [];
    const jenjang = j.map((x) => ({ sampai: x.sampai === null ? null : Number(x.sampai), tarif: Number(x.tarif) }));
    if (!jenjang.length || jenjang.length > 20) throw new Error("Tambah minimal satu jenjang output");
    if (jenjang.some((x) => !Number.isFinite(x.tarif) || x.tarif < 0)) throw new Error("Tarif jenjang tidak valid");
    if (jenjang.at(-1)!.sampai !== null) throw new Error('Jenjang terakhir harus "seterusnya"');
    let batas = 0;
    for (const x of jenjang.slice(0, -1)) { if (x.sampai === null || !(x.sampai > batas)) throw new Error("Batas jenjang harus naik"); batas = x.sampai; }
    return { jenjang };
  }
  if (tipe !== "kehadiran") return {};
  const hari = [...new Set((Array.isArray(o.hari) ? o.hari : []).map(Number))].filter((h) => Number.isInteger(h) && h >= 0 && h <= 6).sort();
  if (!hari.length) throw new Error("Pilih minimal satu hari berlaku");
  const batas = o.batas === null || o.batas === undefined ? null : Number(o.batas);
  if (batas !== null && (!Number.isInteger(batas) || batas < 1 || batas > 31)) throw new Error("Batas kehadiran harus 1 sampai 31");
  const formula = String(o.formula ?? "").trim();
  if (formula) { const g = periksaFormula(formula, VARIABEL_KEHADIRAN); if (g) throw new Error(g); }
  if (!["kerja", "libur", "semua"].includes(String(o.statusHari))) throw new Error("Status hari belum dipilih");
  return { statusHari: o.statusHari as AturanKehadiran["statusHari"], hari, fullShift: o.fullShift === true, per: o.per === "shift" ? "shift" : "hari", batas,
    lokasi: (Array.isArray(o.lokasi) ? o.lokasi : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)), formula };
}

/** Berjenjang: satu tarif untuk seluruh output, dipilih dari jenjang tempat jumlahnya jatuh. */
export function tarifJenjang(jenjang: AturanBerjenjang["jenjang"], jumlah: number): number {
  return (jenjang.find((j) => j.sampai === null || jumlah <= j.sampai) ?? jenjang.at(-1))?.tarif ?? 0;
}

export type HariHadir = { tanggal: string; jamMasuk: string | null; jamPulang: string | null; branchId: string | null; shiftMasuk: string | null; shiftPulang: string | null; libur: boolean | undefined };
export function hitungKehadiran(a: AturanKomponen, absen: HariHadir[], ctx: { nominal: number; gajiPokok: number; hariKerja: number; /** Jumlah hadir yang diketik HR di slip. */ diketik?: number | null }): { jumlah: number; nilai: number } {
  const cocok = absen.filter((h) => {
    if (!h.jamMasuk) return false;
    if (a.statusHari === "kerja" && h.libur === true) return false;
    if (a.statusHari === "libur" && h.libur !== true) return false;
    if (a.hari && !a.hari.includes(hariMinggu(h.tanggal))) return false;
    if (a.lokasi?.length && !(h.branchId && a.lokasi.includes(h.branchId))) return false;
    // Full shift: masuk tidak telat, pulang tercatat dan tidak lebih cepat dari jam shift.
    if (a.fullShift && (!h.jamPulang || !h.shiftMasuk || menitTelatShift(h.shiftMasuk, h.jamMasuk) > 0 || menitPulangCepat(h.shiftMasuk, h.shiftPulang, h.jamPulang) > 0)) return false;
    return true;
  }).length;
  // Absensi ERP satu baris per karyawan per tanggal, jadi hitungan per shift = per hari.
  const jumlah = ctx.diketik ?? (a.batas ? Math.min(cocok, a.batas) : cocok);
  const nilai = a.formula ? hitungFormula(a.formula, { HADIR: jumlah, NOMINAL: ctx.nominal, HARI_KERJA: ctx.hariKerja, GAJI_POKOK: ctx.gajiPokok }) : jumlah * ctx.nominal;
  return { jumlah, nilai: Math.max(0, Math.round(nilai)) };
}
