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
  kehadiran: "Dibayar dari absensi: per hari hadir, per shift, atau sekali bila hadir penuh.",
};
export const berbasisOutput = (t: TipeKomponen) => t === "output_tetap" || t === "output_berjenjang" || t === "output";

/** hadir = nominal × hari hadir; shift = nominal tetap tiap shift; penuh = nominal sekali bila hadir penuh tanpa telat. */
export const CARA_HADIR = ["hadir", "shift", "penuh"] as const;
export type CaraHadir = (typeof CARA_HADIR)[number];
export type TarifShift = { id: string; nominal: number };
export type AturanKehadiran = { cara: CaraHadir; shift: TarifShift[]; statusHari: "kerja" | "libur" | "semua"; hari: number[]; fullShift: boolean; per: "shift" | "hari"; batas: number | null; lokasi: string[]; formula: string };
const UUID = /^[0-9a-f-]{36}$/i;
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
  const cara = CARA_HADIR.find((c) => c === (o.cara ?? "hadir"));
  if (!cara) throw new Error("Cara hitung kehadiran belum dipilih");
  const lokasi = (Array.isArray(o.lokasi) ? o.lokasi : []).map(String).filter((x) => UUID.test(x));
  // Syarat yang tidak dipakai cara ini dikosongkan, supaya tidak ada aturan tersembunyi yang tersimpan.
  const kosong = { statusHari: "semua" as const, hari: [0, 1, 2, 3, 4, 5, 6], fullShift: false, per: "hari" as const, batas: null, formula: "" };
  if (cara === "penuh") return { ...kosong, cara, shift: [], lokasi: [] };
  if (cara === "shift") {
    const shift = (Array.isArray(o.shift) ? o.shift as Record<string, unknown>[] : []).map((x) => ({ id: String(x?.id ?? ""), nominal: Number(x?.nominal ?? NaN) }));
    if (!shift.length || shift.length > 50) throw new Error("Tambah minimal satu shift");
    if (shift.some((x) => !UUID.test(x.id))) throw new Error("Ada baris yang shift-nya belum dipilih");
    if (new Set(shift.map((x) => x.id)).size !== shift.length) throw new Error("Shift yang sama tidak boleh diisi dua kali");
    if (shift.some((x) => !Number.isFinite(x.nominal) || x.nominal <= 0 || x.nominal > 1e12)) throw new Error("Nominal tiap shift harus lebih dari 0");
    return { ...kosong, cara, shift, lokasi };
  }
  const hari = [...new Set((Array.isArray(o.hari) ? o.hari : []).map(Number))].filter((h) => Number.isInteger(h) && h >= 0 && h <= 6).sort();
  if (!hari.length) throw new Error("Pilih minimal satu hari berlaku");
  const batas = o.batas === null || o.batas === undefined ? null : Number(o.batas);
  if (batas !== null && (!Number.isInteger(batas) || batas < 1 || batas > 31)) throw new Error("Batas kehadiran harus 1 sampai 31");
  const formula = String(o.formula ?? "").trim();
  if (formula) { const g = periksaFormula(formula, VARIABEL_KEHADIRAN); if (g) throw new Error(g); }
  if (!["kerja", "libur", "semua"].includes(String(o.statusHari))) throw new Error("Status hari belum dipilih");
  return { cara, shift: [], statusHari: o.statusHari as AturanKehadiran["statusHari"], hari, fullShift: o.fullShift === true, per: o.per === "shift" ? "shift" : "hari", batas,
    lokasi, formula };
}

/** Berjenjang: satu tarif untuk seluruh output, dipilih dari jenjang tempat jumlahnya jatuh. */
export function tarifJenjang(jenjang: AturanBerjenjang["jenjang"], jumlah: number): number {
  return (jenjang.find((j) => j.sampai === null || jumlah <= j.sampai) ?? jenjang.at(-1))?.tarif ?? 0;
}

export type HariHadir = { shiftId?: string | null; shiftNama?: string | null; tanggal: string; jamMasuk: string | null; jamPulang: string | null; branchId: string | null; shiftMasuk: string | null; shiftPulang: string | null; libur: boolean | undefined };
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

const n0 = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });

/** Nominal mengikuti shift TERJADWAL dan cukup absen masuk. Shift di luar daftar atau cabang lain = tidak dibayar. */
export function hitungPerShift(a: AturanKomponen, absen: HariHadir[]): { nilai: number; keterangan: string; tanpaTarif: string[] } {
  const tarif = new Map((a.shift ?? []).map((s) => [s.id, s.nominal])), per = new Map<string, { nama: string; jumlah: number; nominal: number }>(), tanpaTarif: string[] = [];
  for (const h of absen) {
    if (!h.jamMasuk) continue;
    const nominal = h.shiftId && (!a.lokasi?.length || (h.branchId && a.lokasi.includes(h.branchId))) ? tarif.get(h.shiftId) : undefined;
    if (nominal === undefined) { tanpaTarif.push(h.tanggal); continue; }
    const p = per.get(h.shiftId!) ?? { nama: h.shiftNama ?? "Shift", jumlah: 0, nominal };
    p.jumlah++; per.set(h.shiftId!, p);
  }
  const isi = (a.shift ?? []).flatMap((x) => per.get(x.id) ?? []);
  return { nilai: Math.round(isi.reduce((s, p) => s + p.jumlah * p.nominal, 0)), tanpaTarif,
    keterangan: isi.map((p) => `${p.nama}: ${p.jumlah} × Rp ${n0(p.nominal)}`).join(" + ") || "Tidak ada shift yang cocok" };
}

/** Dibayar sekali bila SEMUA hari kerja terjadwal ada absen masuk dan tidak ada yang telat. Cuti/izin/sakit = tidak hadir. */
export function hitungHadirPenuh(jadwal: { tanggal: string; isLibur: boolean; jamMasuk: string | null }[], absen: HariHadir[], ctx: { nominal: number; telatMulai: number; utuh: boolean; /** Hari ini dan sesudahnya belum dinilai kecuali sudah ada absennya. */ hariIni?: string }): { nilai: number; keterangan: string } {
  const masuk = new Map(absen.filter((h) => h.jamMasuk).map((h) => [h.tanggal, h.jamMasuk])), semua = jadwal.filter((h) => !h.isLibur), kerja = semua.filter((h) => !ctx.hariIni || h.tanggal < ctx.hariIni || masuk.has(h.tanggal)), nanti = semua.length - kerja.length;
  if (!kerja.length && nanti) return { nilai: 0, keterangan: "Belum dihitung: hari kerjanya belum lewat" };
  if (!kerja.length) return { nilai: 0, keterangan: "Tidak dibayar: jadwal belum diisi" };
  const absent = kerja.filter((h) => !masuk.has(h.tanggal)).length, telat = kerja.filter((h) => menitTelatShift(h.jamMasuk, masuk.get(h.tanggal)) >= Math.max(1, ctx.telatMulai)).length;
  const sebab = [!ctx.utuh && "tidak bekerja sebulan penuh", absent > 0 && `${absent} hari tidak hadir`, telat > 0 && `${telat} hari telat`].filter(Boolean);
  return sebab.length ? { nilai: 0, keterangan: `Tidak dibayar: ${sebab.join(", ")}` } : { nilai: Math.round(ctx.nominal), keterangan: `Hadir penuh ${kerja.length} hari, tanpa telat${nanti ? ` (${nanti} hari belum lewat)` : ""}` };
}
