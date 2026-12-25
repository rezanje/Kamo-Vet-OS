// Slip tidak tetap (THR, bonus, tunjangan cuti): isi satu slip = daftar baris yang bisa diubah HR.
import type { KomponenEfektif } from "../payslip-template";
import { bulatkan } from "./bpjs";
import { pembulatanUntuk, type ConfigPembulatan } from "./config";
import { berbasisOutput, tarifJenjang, type AturanBerjenjang, type AturanKomponen, type TipeKomponen } from "./komponen";

export type BarisRun = {
  id: string; nama: string; tipe: "tunjangan" | "potongan"; nominal: number; kenaPajak: boolean;
  /** auto = THR/tunjangan cuti dari pengaturan; komponen = isi slip; manual = ditambah HR; pembulatan = sistem. */
  asal: "auto" | "komponen" | "manual" | "pembulatan"; tipeKomponen?: TipeKomponen;
  otomatis?: number; pengali?: number; tarif?: number; jenjang?: AturanBerjenjang["jenjang"]; keterangan?: string; catatan?: string | null; diubah?: boolean;
};

export function barisKomponenRun(e: KomponenEfektif): BarisRun {
  const c = e.master, tipe = (c.tipe_komponen ?? "tetap") as TipeKomponen;
  if (tipe === "kehadiran" || c.calculation_basis === "net_turnover") throw new Error(`Komponen "${c.nama}" memakai kehadiran/omzet bulanan, jadi hanya bisa dipakai di slip tetap`);
  const output = berbasisOutput(tipe);
  const jenjang = tipe === "output_berjenjang" ? (c.aturan as AturanKomponen)?.jenjang ?? [] : undefined;
  return {
    id: `komp:${e.componentId}`, nama: c.nama, tipe: c.tipe as BarisRun["tipe"], asal: "komponen", tipeKomponen: tipe,
    nominal: output ? 0 : e.nominal, otomatis: output ? 0 : e.nominal, kenaPajak: c.kena_pajak ?? c.tipe === "tunjangan",
    ...(output ? { pengali: 0, tarif: jenjang ? tarifJenjang(jenjang, 0) : e.nominal, ...(jenjang ? { jenjang } : {}) } : {}),
  };
}

export function ubahBarisRun(b: BarisRun, u: { pengali?: number | null; nominal?: number | null; catatan?: string | null }): BarisRun {
  const out = { ...b, catatan: u.catatan ?? null };
  if (b.pengali !== undefined && u.pengali != null) {
    out.pengali = u.pengali;
    out.tarif = b.jenjang ? tarifJenjang(b.jenjang, u.pengali) : b.tarif;
    out.otomatis = Math.round(u.pengali * (out.tarif ?? 0));
  }
  const otomatis = out.otomatis ?? 0;
  out.nominal = u.nominal ?? otomatis;
  out.diubah = b.asal !== "manual" && out.nominal !== otomatis;
  return out;
}

/** Hitung total; baris pembulatan selalu dibuat ulang. Potongan tidak boleh melebihi pendapatan. */
export function susunRun(baris: readonly BarisRun[], bulat: ConfigPembulatan | undefined): { baris: BarisRun[]; total: number; brutoPajak: number } {
  const isi = baris.filter((b) => b.asal !== "pembulatan");
  const jumlah = (f: (b: BarisRun) => boolean) => isi.reduce((s, b) => s + (f(b) ? (b.tipe === "tunjangan" ? 1 : -1) * b.nominal : 0), 0);
  let total = jumlah(() => true);
  if (total < 0) throw new Error("Potongan tidak boleh melebihi pendapatan");
  const a = pembulatanUntuk(bulat, "tidak_tetap");
  const selisih = a && total > 0 ? bulatkan(total, a.jenis, a.satuan) - total : 0;
  if (selisih !== 0) {
    isi.push({ id: "pembulatan", nama: "Pembulatan", tipe: selisih > 0 ? "tunjangan" : "potongan", nominal: Math.abs(selisih), kenaPajak: false, asal: "pembulatan" });
    total += selisih;
  }
  return { baris: isi, total, brutoPajak: Math.max(0, jumlah((b) => b.kenaPajak)) };
}
