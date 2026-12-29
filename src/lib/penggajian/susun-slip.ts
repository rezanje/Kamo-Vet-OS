// Menyusun satu slip bulanan: komponen → lembur → BPJS → PPh → pembulatan → total.
// Tanpa pengaturan payroll dan tanpa isian HR, hasilnya sama persis dengan hitungGaji lama.
import { hitungGaji, type InputGaji, type RincianGaji } from "../payroll";
import type { KomponenEfektif } from "../payslip-template";
import { bulatkan, hitungBpjs, type HasilBpjs } from "./bpjs";
import { pembulatanUntuk, type OrangCakupan, type PayrollConfigTersimpan } from "./config";
import { berbasisOutput, hitungHadirPenuh, hitungKehadiran, hitungPerShift, tarifJenjang, type AturanKomponen, type TipeKomponen } from "./komponen";
import { hitungLembur, type RincianLembur } from "./lembur";
import { hitungPph, type HasilPph, type StatusPtkp } from "./pajak";
import type { HasilProrata } from "./prorata";
import { geser } from "./tanggal";

export type BarisRincian = {
  name: string; type: "tunjangan" | "potongan"; basis: number | null; ratePercent: number | null; amount: number; source: string | null; scope: string | null;
  /** H02: template = from the employee's payslip template; pengecualian = explicit override; individu = extra. */
  origin?: "template" | "pengecualian" | "individu";
  /** Kunci isian HR (payroll_overrides) / baris manual. Kosong = tidak bisa diubah dari slip. */
  kunci?: string; tipeKomponen?: TipeKomponen;
  /** Nilai hasil hitungan sistem sebelum diubah HR. */
  otomatis?: number; pengali?: number | null; tarif?: number | null; diubah?: boolean; kenaPajak?: boolean; tetap?: boolean; catatan?: string | null; manualId?: string;
  /** Kehadiran per shift / hadir penuh: penjelasan pengganti "pengali × tarif", karena jumlahnya tidak bisa diketik HR. */
  keterangan?: string;
  perShift?: boolean;
  /** Tanggal hadir yang tidak dapat nominal dari komponen per shift ini. */
  tanpaTarif?: string[];
};
export type Isian = { kunci: string; pengali: number | null; nominal: number | null; catatan: string | null };
export type BarisManual = { id: string; tipe: "tunjangan" | "potongan"; nama: string; nominal: number; kena_pajak: boolean; catatan: string | null };
export type ProfilGaji = { employee_id: string; ptkp: StatusPtkp | null; wp_luar_negeri: boolean; ikut_kesehatan: boolean; ikut_ketenagakerjaan: boolean; ikut_pensiun: boolean; bpjs_ump_provinsi: string | null; bpjs_basis_lain: string | null; tgl_berhenti: string | null };
export type RincianHitung = {
  slip?: { id: string | null; nama: string | null; awal: string; akhir: string };
  prorata?: HasilProrata; lembur?: { total: number; jam: number; rincian: RincianLembur[]; otomatis: number }; bpjs?: HasilBpjs; pph?: HasilPph & { slipLain: number; premi: number };
  gajiPokokAsli?: number; lemburOtomatis?: number; catatan?: Record<string, string>;
  /** Hari tidak hadir yang tidak dipotong karena shift-nya dibayar per kehadiran (sudah tidak dibayar). */
  bolosPerShift?: number;
  /** Potongan tidak hadir prorata yang dipakai slip ini: rupiah per hari dan pembaginya. */
  bolosProrata?: { perHari: number; hariKerja: number };
  /** Hari kerja yang belum lewat saat slip dihitung: belum dinilai hadir atau tidak. */
  hariBelumLewat?: number;
  /** blokir = slip belum boleh dibayar sampai dibereskan. */
  peringatan?: { blokir: boolean; teks: string }[];
};
export const SUMBER = { bpjs: "bpjs", pph: "pph21", pembulatan: "pembulatan", manual: "manual" } as const;
export const kunciKomponen = (id: string) => `komp:${id}`;

type KomponenOmzet = KomponenEfektif & { turnover: { basis: number; amount: number } | null };
type Absen = { tanggal: string; jamMasuk: string | null; jamPulang: string | null; branchId: string | null };
type Jadwal = { tanggal: string; isLibur: boolean; jamMasuk: string | null; jamPulang: string | null; shiftId?: string | null; shiftNama?: string | null; shiftBranchId?: string | null };

export function hitungKomponenSlip(i: {
  komponen: KomponenOmzet[]; manual: BarisManual[]; isian: ReadonlyMap<string, Isian>; gajiPokok: number;
  jadwal: Jadwal[]; absen: Absen[]; akhir: string; cutoffHari: number | null;
  /** Menit telat mulai dihitung (Aturan gaji) dan apakah bekerja sepanjang periode; hanya untuk syarat hadir penuh. */
  telatMulai?: number; utuh?: boolean; hariIni?: string;
}): BarisRincian[] {
  const jadwal = new Map(i.jadwal.map((h) => [h.tanggal, h]));
  // Cutoff N = hanya N hari terakhir menjelang akhir periode yang dihitung untuk komponen kehadiran.
  const mulai = i.cutoffHari ? geser(i.akhir, 1 - i.cutoffHari) : "";
  const absen = i.absen.filter((a) => a.tanggal >= mulai).map((a) => {
    const j = jadwal.get(a.tanggal);
    // Koreksi absen tidak mencatat cabang; bila shift-nya milik satu cabang, cabang itu yang dipakai.
    return { ...a, branchId: a.branchId ?? j?.shiftBranchId ?? null, shiftId: j?.shiftId ?? null, shiftNama: j?.shiftNama ?? null, shiftMasuk: j?.jamMasuk ?? null, shiftPulang: j?.jamPulang ?? null, libur: j?.isLibur };
  });
  const dihitung = i.jadwal.filter((h) => h.tanggal >= mulai), hariKerja = dihitung.filter((h) => !h.isLibur).length;

  const out = i.komponen.map((e): BarisRincian => {
    const c = e.master, tipe = (c.tipe_komponen ?? "tetap") as TipeKomponen, aturan = (c.aturan ?? {}) as AturanKomponen;
    const isian = i.isian.get(kunciKomponen(e.componentId));
    let otomatis = e.turnover?.amount ?? e.nominal, pengali: number | null = null, tarif: number | null = null, khusus: { nilai: number; keterangan: string; tanpaTarif?: string[] } | null = null;
    if (berbasisOutput(tipe)) {
      pengali = Number(isian?.pengali ?? 0);
      tarif = tipe === "output_berjenjang" ? tarifJenjang(aturan.jenjang ?? [], pengali) : e.nominal;
      otomatis = Math.round(pengali * tarif);
    } else if (tipe === "kehadiran" && (aturan.cara === "shift" || aturan.cara === "penuh")) {
      khusus = aturan.cara === "shift" ? hitungPerShift(aturan, absen) : hitungHadirPenuh(dihitung, absen, { nominal: e.nominal, telatMulai: i.telatMulai ?? 1, utuh: i.utuh ?? true, hariIni: i.hariIni });
      otomatis = khusus.nilai;
    } else if (tipe === "kehadiran") {
      const h = hitungKehadiran(aturan, absen, { nominal: e.nominal, gajiPokok: i.gajiPokok, hariKerja, diketik: isian?.pengali == null ? null : Number(isian.pengali) });
      pengali = h.jumlah; tarif = e.nominal; otomatis = h.nilai;
    }
    const amount = Number(isian?.nominal ?? otomatis);
    const tipeBaris = c.tipe as BarisRincian["type"];
    return {
      name: c.nama, type: tipeBaris, basis: e.turnover?.basis ?? null, ratePercent: e.turnover ? e.ratePercent : null, amount,
      source: e.turnover ? c.sales_source : null, scope: e.turnover ? c.sales_scope : null, origin: e.asal,
      kunci: kunciKomponen(e.componentId), tipeKomponen: tipe, otomatis, pengali, tarif, diubah: isian?.nominal != null || (tipe === "kehadiran" && !khusus && isian?.pengali != null),
      kenaPajak: c.kena_pajak ?? tipeBaris === "tunjangan", tetap: tipe === "tetap" && !e.turnover && tipeBaris === "tunjangan", catatan: isian?.catatan ?? null,
      ...(khusus ? { keterangan: khusus.keterangan, ...(aturan.cara === "shift" ? { perShift: true } : {}), ...(khusus.tanpaTarif?.length ? { tanpaTarif: khusus.tanpaTarif } : {}) } : {}),
    };
  });
  for (const m of i.manual) out.push({ name: m.nama, type: m.tipe, basis: null, ratePercent: null, amount: Number(m.nominal), source: SUMBER.manual, scope: null, kenaPajak: m.kena_pajak, catatan: m.catatan, manualId: m.id });
  return out;
}

/** Hari kerja yang shift-nya dibayar per kehadiran oleh komponen pendapatan "per shift". Cabang hanya dicek bila shift-nya milik satu cabang. */
export function tanggalDibayarPerShift(komponen: { master: { tipe: string; tipe_komponen?: string | null; aturan?: unknown } }[], jadwal: Jadwal[]): string[] {
  const aturan = komponen.filter((e) => e.master.tipe === "tunjangan" && e.master.tipe_komponen === "kehadiran").map((e) => (e.master.aturan ?? {}) as AturanKomponen).filter((a) => a.cara === "shift");
  return jadwal.filter((h) => !h.isLibur && h.shiftId && aturan.some((a) => a.shift?.some((s) => s.id === h.shiftId) && (!a.lokasi?.length || !h.shiftBranchId || a.lokasi.includes(h.shiftBranchId)))).map((h) => h.tanggal);
}

/** Gaji pokok Rp 0 (biasanya datanya belum diisi): diperingatkan, tidak menahan, karena bisa memang disengaja. */
export const GAJI_POKOK_KOSONG = "Gaji pokok masih Rp 0. Isi dulu datanya kalau karyawan ini memang digaji";
export const gajiPokokKosong = (gajiPokok: number) => !(Number(gajiPokok) > 0);

export function susunSlip(i: {
  input: Omit<InputGaji, "komponen">; komponen: BarisRincian[]; config: PayrollConfigTersimpan; karyawan: OrangCakupan; profil: ProfilGaji | undefined;
  isian: ReadonlyMap<string, Isian>; gajiPenuh: number; prorata: HasilProrata | null; lembur: { tanggal: string; jam: number }[];
  libur: ReadonlyMap<string, boolean>; periode: string; akhir: string; berhenti: string | null; brutoSlipLain: number;
  /** Pembagi potongan bolos prorata; kosong = nominal tetap. */
  hariKerjaBolos?: number;
}): { rincian: RincianGaji; baris: BarisRincian[]; rincianHitung: RincianHitung } {
  const { config: c } = i;
  const baris = [...i.komponen], rh: RincianHitung = {}, peringatan: { blokir: boolean; teks: string }[] = [];
  const isianNominal = (k: string) => { const n = i.isian.get(k)?.nominal; return n == null ? null : Number(n); };
  if (gajiPokokKosong(i.input.gajiPokok)) peringatan.push({ blokir: false, teks: GAJI_POKOK_KOSONG });
  const tunjanganTetap = baris.filter((b) => b.tetap).reduce((s, b) => s + b.amount, 0);
  if (i.prorata?.berubah) rh.prorata = i.prorata;
  if (isianNominal("gaji_pokok") !== null) rh.gajiPokokAsli = i.gajiPenuh;

  // Hadir tapi tidak kebagian nominal dari komponen per shift mana pun: biasanya jadwal atau cabangnya salah isi.
  const perShift = baris.filter((b) => b.perShift);
  if (perShift.length) {
    const lolos = (perShift[0].tanpaTarif ?? []).filter((t) => perShift.every((b) => b.tanpaTarif?.includes(t)));
    if (lolos.length) peringatan.push({ blokir: false, teks: `Hadir tanggal ${lolos.map((t) => t.split("-").reverse().join("/")).join(", ")} tidak dapat bayaran per shift. Cek jadwal shift dan cabangnya` });
  }

  // Lembur
  let upahLembur: number | undefined, jamLembur = i.input.jamLembur;
  if (c.lembur?.aktif) {
    const h = hitungLembur({ config: c.lembur, karyawan: i.karyawan, gajiPokok: c.lembur.gajiPokok === "prorata" ? i.input.gajiPokok : i.gajiPenuh, tunjanganTetap, pengajuan: i.lembur, libur: i.libur });
    upahLembur = h.total; jamLembur = h.jam;
    if (i.lembur.length) rh.lembur = { ...h, otomatis: h.total };
    if (h.tanpaAturan.length && isianNominal("lembur") === null) peringatan.push({ blokir: true, teks: `Lembur tanggal ${h.tanpaAturan.map((t) => t.split("-").reverse().join("/")).join(", ")} tidak cocok dengan pengaturan lembur mana pun` });
  }
  const lemburManual = isianNominal("lembur");
  if (lemburManual !== null) {
    rh.lemburOtomatis = upahLembur ?? Math.round(i.input.jamLembur * i.input.aturan.lembur_per_jam);
    upahLembur = lemburManual;
  }
  const input = { ...i.input, jamLembur, ...(upahLembur === undefined ? {} : { upahLembur }) };
  const hitung = () => hitungGaji({ ...input, komponen: baris.map((b) => ({ tipe: b.type, nominal: b.amount })) });

  // BPJS
  let premi = 0;
  if (c.bpjs && (c.bpjs.kesehatan || c.bpjs.ketenagakerjaan)) {
    const p = i.profil;
    const h = hitungBpjs(c.bpjs, i.gajiPenuh, tunjanganTetap, { kesehatan: p?.ikut_kesehatan ?? true, ketenagakerjaan: p?.ikut_ketenagakerjaan ?? true, pensiun: p?.ikut_pensiun ?? true, provinsi: p?.bpjs_ump_provinsi ?? null, basisLain: p?.bpjs_basis_lain ?? null });
    rh.bpjs = h; premi = h.premiKenaPajak;
    for (const [nama, k, dasar] of [["BPJS Kesehatan", "kes_karyawan", h.basis.kesehatan], ["BPJS TK - JHT", "jht_karyawan", h.basis.ketenagakerjaan], ["BPJS TK - JP", "jp_karyawan", h.basis.pensiun]] as const)
      if (h.iuran[k] > 0) baris.push({ name: nama, type: "potongan", basis: dasar, ratePercent: c.bpjs.persen[k], amount: h.iuran[k], source: SUMBER.bpjs, scope: null });
  }

  // PPh 21/26: bruto = gaji + lembur + komisi + tunjangan kena pajak + premi perusahaan + THR/bonus bulan sama − potongan kehadiran.
  if (c.pajak?.aktif) {
    const s = hitung();
    const kena = (t: string) => baris.filter((b) => b.type === t && (b.kenaPajak ?? (b.type === "tunjangan" && b.source !== SUMBER.bpjs))).reduce((a, b) => a + b.amount, 0);
    const bruto = s.gajiPokok + s.upahLembur + s.komisi + kena("tunjangan") - kena("potongan") - s.potonganTelat - s.potonganBolos + premi + i.brutoSlipLain;
    const h = hitungPph({ bruto, ptkp: i.profil?.ptkp ?? null, luarNegeri: i.profil?.wp_luar_negeri ?? false,
      masaTerakhir: i.periode.endsWith("-12") || (!!i.berhenti && i.berhenti <= i.akhir) });
    rh.pph = { ...h, slipLain: i.brutoSlipLain, premi };
    const manual = isianNominal("pph21");
    if (h.perluManual && manual === null && h.bruto > 0) peringatan.push({ blokir: true, teks: h.keterangan });
    if (i.input.penyesuaian) peringatan.push({ blokir: false, teks: "Koreksi manual tidak ikut dihitung ke bruto PPh 21" });
    baris.push({ name: i.profil?.wp_luar_negeri ? "PPh 26" : "PPh 21", type: "potongan", basis: h.bruto, ratePercent: null, amount: manual ?? h.nilai, source: SUMBER.pph, scope: null,
      kunci: "pph21", otomatis: h.nilai, diubah: manual !== null, catatan: i.isian.get("pph21")?.catatan ?? null });
  }

  // Pembulatan THP: selisihnya jadi satu baris supaya slip tetap bisa dijumlahkan.
  let rincian = hitung();
  const bulat = pembulatanUntuk(c.pembulatan, "tetap");
  if (bulat && rincian.total > 0) {
    const selisih = bulatkan(rincian.total, bulat.jenis, bulat.satuan) - rincian.total;
    if (selisih !== 0) {
      baris.push({ name: "Pembulatan", type: selisih > 0 ? "tunjangan" : "potongan", basis: null, ratePercent: null, amount: Math.abs(selisih), source: SUMBER.pembulatan, scope: null, kenaPajak: false });
      rincian = hitung();
    }
  }
  if (rincian.hariBelumLewat) rh.hariBelumLewat = rincian.hariBelumLewat;
  const tarifBolos = i.input.tarifBolos ?? i.input.aturan.bolos_per_hari;
  if (rincian.hariBolosPerShift && tarifBolos > 0) rh.bolosPerShift = rincian.hariBolosPerShift;
  if (rincian.potonganBolos > 0) {
    if (i.hariKerjaBolos) rh.bolosProrata = { perHari: Math.round(tarifBolos), hariKerja: i.hariKerjaBolos };
    // Potongan besar karena datanya belum lengkap, bukan karena orangnya bolos: ditunjukkan sebelum dibayar.
    if (rincian.hariHadir === 0) peringatan.push({ blokir: false, teks: "Tidak ada satu pun absen masuk di periode ini, jadi semua hari kerja yang sudah lewat dipotong. Cek dulu apakah karyawan ini memang absen lewat aplikasi" });
    if (i.input.jadwal.length >= 14 && i.input.jadwal.every((h) => !h.isLibur)) peringatan.push({ blokir: false, teks: `Jadwalnya tidak punya hari libur sama sekali, jadi ${i.hariKerjaBolos ? `gaji pokoknya dibagi ${i.hariKerjaBolos} hari dan ` : ""}hari liburnya ikut terhitung tidak hadir. Isi dulu shift Libur di Jadwal Shift, lalu Generate ulang` });
  }
  const potongan = rincian.potonganTetap + rincian.potonganTelat + rincian.potonganBolos + rincian.cicilanKasbon;
  const pendapatan = rincian.gajiPokok + rincian.tunjangan + rincian.upahLembur + rincian.reimburse + rincian.komisi + rincian.penyesuaian;
  if (pendapatan < potongan && baris.some((b) => b.source === SUMBER.bpjs || b.source === SUMBER.pph)) peringatan.push({ blokir: true, teks: "Potongan melebihi pendapatan. Sesuaikan slip sebelum dibayar" });

  const catatan = Object.fromEntries(["gaji_pokok", "lembur"].flatMap((k) => { const t = i.isian.get(k)?.catatan; return t ? [[k, t]] : []; }));
  if (Object.keys(catatan).length) rh.catatan = catatan;
  if (peringatan.length) rh.peringatan = peringatan;
  return { rincian, baris, rincianHitung: rh };
}
