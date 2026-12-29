// Satu bentuk tampilan slip untuk layar, cetak, dan ekspor — baik slip bulanan maupun slip tidak tetap.
import type { BarisRun } from "./run";
import { LABEL_TIPE } from "./komponen";
import { SUMBER, type BarisRincian, type RincianHitung } from "./susun-slip";

export type BarisTampil = {
  id: string; nama: string; nominal: number; tag: string; keterangan: string | null; sistem: boolean;
  /** Kunci isian; null = angka sumber, tidak bisa diubah dari slip. */
  kunci: string | null; hapus: string | null; pengali: number | null; tarif: number | null; ubahPengali: boolean; ubahNominal: boolean;
  otomatis: number | null; diubah: boolean; catatan: string | null;
};
export type SlipTampil = { pendapatan: BarisTampil[]; potongan: BarisTampil[]; totalPendapatan: number; totalPotongan: number; total: number; tunai: number; transfer: number };

export type PayrollBaris = {
  id: string; employee_id: string; status: string; gaji_pokok: number; total: number; upah_lembur: number; jam_lembur: number; komisi: number; reimburse: number; penyesuaian: number;
  potongan_telat: number; potongan_bolos: number; menit_telat: number; hari_bolos: number; hari_kerja: number; hari_hadir: number; cicilan_kasbon: number; dibayar_tunai: number; catatan: string | null;
  component_breakdown: BarisRincian[] | null; rincian_hitung: RincianHitung | null;
};

const polos = { keterangan: null, sistem: true, kunci: null, hapus: null, pengali: null, tarif: null, ubahPengali: false, ubahNominal: false, otomatis: null, diubah: false, catatan: null };
const jumlah = (b: BarisTampil[]) => b.reduce((s, x) => s + x.nominal, 0);
const n2 = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const bagiUang = (total: number, tunai: number) => { const t = Math.min(Math.max(0, tunai), total); return { tunai: t, transfer: total - t }; };

function komponen(b: BarisRincian, i: number): BarisTampil {
  const dasar = { ...polos, id: b.manualId ?? b.kunci ?? `k${i}`, nama: b.name, nominal: Number(b.amount), catatan: b.catatan ?? null, diubah: !!b.diubah, otomatis: b.otomatis ?? null };
  if (b.source === SUMBER.manual) return { ...dasar, tag: "Tambahan", sistem: false, hapus: b.manualId ?? null };
  if (b.source === SUMBER.pph) return { ...dasar, tag: "Pajak", kunci: "pph21", ubahNominal: true, keterangan: b.basis !== null ? `Bruto Rp ${n2(b.basis)}` : null };
  if (b.source === SUMBER.bpjs) return { ...dasar, tag: "BPJS", keterangan: b.basis !== null ? `${n2(Number(b.ratePercent))}% × Rp ${n2(b.basis)}` : null };
  if (b.source === SUMBER.pembulatan) return { ...dasar, tag: "Pembulatan" };
  if (!b.kunci) return { ...dasar, tag: "Otomatis" };
  const tipe = b.tipeKomponen ?? "tetap", omzet = b.basis !== null;
  const ubahPengali = tipe !== "tetap" && tipe !== "manual" && b.keterangan === undefined;
  return { ...dasar, sistem: false, tag: omzet ? "Berdasarkan Omzet" : LABEL_TIPE[tipe], kunci: b.kunci, ubahNominal: true, ubahPengali, pengali: b.pengali ?? null, tarif: b.tarif ?? null,
    keterangan: omzet ? `${n2(Number(b.ratePercent))}% × omzet Rp ${n2(b.basis!)}` : b.keterangan ?? (ubahPengali ? `${n2(b.pengali ?? 0)} × Rp ${n2(b.tarif ?? 0)}` : null) };
}

export function tampilkanSlip(p: PayrollBaris): SlipTampil {
  const rh = p.rincian_hitung ?? {}, pendapatan: BarisTampil[] = [], potongan: BarisTampil[] = [];
  pendapatan.push({ ...polos, id: "gaji_pokok", nama: "Gaji Pokok", nominal: Number(p.gaji_pokok), tag: "Tetap", kunci: "gaji_pokok", ubahNominal: true,
    keterangan: rh.prorata?.keterangan ?? null, otomatis: rh.gajiPokokAsli ?? null, diubah: rh.gajiPokokAsli !== undefined, catatan: rh.catatan?.gaji_pokok ?? null });
  (p.component_breakdown ?? []).forEach((b, i) => (b.type === "tunjangan" ? pendapatan : potongan).push(komponen(b, i)));
  pendapatan.push({ ...polos, id: "lembur", nama: "Lembur", nominal: Number(p.upah_lembur), tag: "Lembur", kunci: "lembur", ubahNominal: true,
    keterangan: Number(p.jam_lembur) ? `${n2(Number(p.jam_lembur))} jam disetujui` : null, otomatis: rh.lemburOtomatis ?? null, diubah: rh.lemburOtomatis !== undefined, catatan: rh.catatan?.lembur ?? null });
  if (Number(p.komisi)) pendapatan.push({ ...polos, id: "komisi", nama: "Komisi Penjualan", nominal: Number(p.komisi), tag: "Otomatis" });
  if (Number(p.reimburse)) pendapatan.push({ ...polos, id: "reimburse", nama: "Reimburse", nominal: Number(p.reimburse), tag: "Otomatis" });
  if (Number(p.potongan_telat)) potongan.push({ ...polos, id: "telat", nama: "Keterlambatan", nominal: Number(p.potongan_telat), tag: "Kehadiran", keterangan: `${p.menit_telat} menit` });
  if (Number(p.potongan_bolos)) potongan.push({ ...polos, id: "bolos", nama: "Tidak Hadir", nominal: Number(p.potongan_bolos), tag: "Kehadiran", keterangan: `${p.hari_bolos - (rh.bolosPerShift ?? 0)} hari${rh.bolosProrata ? ` × Rp ${n2(rh.bolosProrata.perHari)} (gaji pokok ÷ ${rh.bolosProrata.hariKerja} hari kerja)` : ""}` });
  if (Number(p.cicilan_kasbon)) potongan.push({ ...polos, id: "kasbon", nama: "Cicilan Kasbon", nominal: Number(p.cicilan_kasbon), tag: "Kasbon" });
  const koreksi = Number(p.penyesuaian);
  if (koreksi) (koreksi > 0 ? pendapatan : potongan).push({ ...polos, id: "penyesuaian", nama: "Koreksi Manual", nominal: Math.abs(koreksi), tag: "Koreksi", keterangan: p.catatan });
  // Pembulatan selalu baris terakhir, setelah semua angka yang dibulatkannya.
  for (const kolom of [pendapatan, potongan]) { const i = kolom.findIndex((b) => b.tag === "Pembulatan"); if (i >= 0) kolom.push(...kolom.splice(i, 1)); }
  const total = Number(p.total);
  return { pendapatan, potongan, totalPendapatan: jumlah(pendapatan), totalPotongan: jumlah(potongan), total, ...bagiUang(total, Number(p.dibayar_tunai)) };
}

export function tampilkanRun(r: { baris: BarisRun[]; total: number; dibayar_tunai: number }): SlipTampil {
  const ubah = (b: BarisRun): BarisTampil => ({ ...polos, id: b.id, nama: b.nama, nominal: Number(b.nominal), catatan: b.catatan ?? null, diubah: !!b.diubah, otomatis: b.otomatis ?? null,
    sistem: b.asal === "auto" || b.asal === "pembulatan", tag: b.asal === "auto" ? "Otomatis" : b.asal === "manual" ? "Tambahan" : b.asal === "pembulatan" ? "Pembulatan" : LABEL_TIPE[b.tipeKomponen ?? "tetap"],
    kunci: b.asal === "pembulatan" || b.asal === "manual" ? null : b.id, hapus: b.asal === "manual" ? b.id : null, pengali: b.pengali ?? null, tarif: b.tarif ?? null,
    ubahPengali: b.pengali !== undefined, ubahNominal: b.asal === "auto" || b.asal === "komponen", keterangan: b.keterangan ?? (b.pengali !== undefined ? `${n2(b.pengali)} × Rp ${n2(b.tarif ?? 0)}` : null) });
  const pendapatan = r.baris.filter((b) => b.tipe === "tunjangan").map(ubah), potongan = r.baris.filter((b) => b.tipe === "potongan").map(ubah);
  const total = Number(r.total);
  return { pendapatan, potongan, totalPendapatan: jumlah(pendapatan), totalPotongan: jumlah(potongan), total, ...bagiUang(total, Number(r.dibayar_tunai)) };
}
/** Nomor slip tetap sama selama slip ada. */
export const nomorSlip = (periode: string, id: string, jenis: "SLIP" | "SLIPK" = "SLIP") => `${jenis}/${periode.replace("-", "")}/${id.slice(0, 8).toUpperCase()}`;
