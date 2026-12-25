// Pengaturan payroll (tabel payroll_config, satu baris per tab). Baris yang tidak ada = fitur mati,
// jadi hitungan lama tidak berubah. Isi yang rusak DITOLAK, tidak pernah diam-diam dianggap nol.
import { periksaFormula, VARIABEL_LEMBUR } from "./formula";

export type BasisUpah = "gaji_pokok" | "gaji_pokok_tetap";
/** Beberapa baris "Berlaku Untuk"; cocok salah satu = berlaku. Departemen = Struktur Organisasi. */
export type BarisCakupan = { jenis: "semua" | "departemen" | "jabatan" | "karyawan"; nilai: string[] };
export type Cakupan = BarisCakupan[];
export type ArahBulat = "tidak" | "terdekat" | "atas" | "bawah";

export type ProfilThr = {
  id: string; nama: string; pengali: number; basis: BasisUpah; progresif: boolean;
  tingkat: { minTahun: number; pengali: number }[]; prorata: "hari" | "bulan"; cakupan: Cakupan;
};
export type ConfigThr = { minBulan: number; profil: ProfilThr[] };
export type ConfigCuti = { aktif: boolean; minBulan: number; pengali: number; basis: BasisUpah; kenaPajak: boolean };
export type TipeLembur = "custom" | "pemerintah_1" | "pemerintah_2" | "pemerintah_3" | "pemerintah_4";
export type AturanLembur = {
  id: string; nama: string; tipe: TipeLembur; jenisHari: "kerja" | "libur" | "semua"; hari: number[];
  basis: "gp_tetap_173" | "gp_173" | "nominal" | "nominal_harian" | "formula"; nominal: number; formula: string;
  minMenit: number; cakupan: Cakupan; 
  /** Custom: satuan "Per N jam" untuk rate rupiah. */
  perJam: number;
  /** Custom: durasi dibulatkan ke bawah ke kelipatan ini (menit); null = apa adanya. */
  intervalMenit: number | null;
  /** jam null = seterusnya. pengali = kali upah sejam; nominal = rupiah per N jam (perJam). */
  tingkat: { jam: number | null; jenis: "pengali" | "nominal"; nilai: number }[];
};
export type ConfigLembur = {
  aktif: boolean; gajiPokok: "penuh" | "prorata"; minMenit: number;
  /** Rentang inklusif; durasi di luar semua rentang diakui apa adanya. */
  pengakuan: { dariMenit: number; sampaiMenit: number; diakuiMenit: number }[]; aturan: AturanLembur[];
};
export type ProfilProrata = {
  id: string; nama: string; cakupan: Cakupan; promosi: "proporsional" | "gaji_baru"; masukKeluar: "proporsional" | "penuh";
  tanggalBerhentiDihitung: boolean; basis: "hari_kerja" | "hari_kalender" | "manual"; hariManual: number;
  kurangiDayOff: boolean; mingguKerja: 5 | 6;
};
export type ConfigProrata = { aktif: boolean; profil: ProfilProrata[] };
export type ConfigPajak = { aktif: boolean; akunUtang: string };
export const KOMPONEN_BPJS = ["kes_perusahaan", "kes_karyawan", "jht_perusahaan", "jht_karyawan", "jp_perusahaan", "jp_karyawan", "jkk", "jkm"] as const;
export type KunciBpjs = (typeof KOMPONEN_BPJS)[number];
export const LABEL_BPJS: Record<KunciBpjs, string> = {
  kes_perusahaan: "Kesehatan (perusahaan)", kes_karyawan: "Kesehatan (karyawan)", jht_perusahaan: "JHT (perusahaan)",
  jht_karyawan: "JHT (karyawan)", jp_perusahaan: "JP (perusahaan)", jp_karyawan: "JP (karyawan)", jkk: "JKK (perusahaan)", jkm: "JKM (perusahaan)",
};
export type BasisBpjs = BasisUpah | "ump" | "lain";
export type ConfigBpjs = {
  kesehatan: boolean; ketenagakerjaan: boolean; domisili: string;
  ump: { provinsi: string; total: number }[]; basisLain: { id: string; nama: string; total: number }[]; basisKesehatan: BasisBpjs; basisKetenagakerjaan: BasisBpjs;
  batasKesehatan: number; batasPensiun: number; persen: Record<KunciBpjs, number>; bulat: Record<KunciBpjs, ArahBulat>;
  akunUtang: string; akunBebanKesehatan: string; akunBebanKetenagakerjaan: string;
};
export type ConfigPembulatan = { aktif: boolean; periode: "semua" | "tetap" | "tidak_tetap"; satuan: number; jenis: Exclude<ArahBulat, "tidak"> };
export const SATUAN_BULAT = [10, 50, 100, 500, 1000, 5000, 10000] as const;
export type ConfigPesangon = { up: boolean; upmk: boolean; uph: boolean; pkwt: boolean };

export type PayrollConfig = {
  thr: ConfigThr; tunjangan_cuti: ConfigCuti; lembur: ConfigLembur; prorata: ConfigProrata;
  pajak: ConfigPajak; bpjs: ConfigBpjs; pembulatan: ConfigPembulatan; pesangon: ConfigPesangon;
};
export type KunciConfig = keyof PayrollConfig;
export type PayrollConfigTersimpan = { [K in KunciConfig]?: PayrollConfig[K] };

const SEMUA: Cakupan = [{ jenis: "semua", nilai: [] }];
const per = <T,>(f: (k: KunciBpjs) => T) => Object.fromEntries(KOMPONEN_BPJS.map((k) => [k, f(k)])) as Record<KunciBpjs, T>;

/**
 * Isian AWAL form (bukan aturan yang berlaku): baru dipakai setelah OWNER menekan Simpan.
 * Tarif/batas BPJS adalah usulan yang wajib dicocokkan dengan surat BPJS terakhir; JKK bergantung kelas risiko usaha.
 */
export const CONFIG_AWAL: PayrollConfig = {
  thr: { minBulan: 1, profil: [{ id: "default", nama: "Pengaturan Default", pengali: 1, basis: "gaji_pokok_tetap", progresif: false, tingkat: [], prorata: "bulan", cakupan: SEMUA }] },
  tunjangan_cuti: { aktif: false, minBulan: 12, pengali: 1, basis: "gaji_pokok", kenaPajak: true },
  lembur: { aktif: false, gajiPokok: "penuh", minMenit: 0, pengakuan: [], aturan: [] },
  prorata: { aktif: false, profil: [{ id: "default", nama: "Pengaturan Default", cakupan: SEMUA, promosi: "proporsional", masukKeluar: "proporsional", tanggalBerhentiDihitung: true, basis: "hari_kerja", hariManual: 25, kurangiDayOff: false, mingguKerja: 6 }] },
  pajak: { aktif: false, akunUtang: "312006" },
  bpjs: {
    kesehatan: false, ketenagakerjaan: false, domisili: "", ump: [], basisLain: [{ id: "default", nama: "Default", total: 0 }], basisKesehatan: "gaji_pokok_tetap", basisKetenagakerjaan: "gaji_pokok_tetap", batasKesehatan: 12_000_000, batasPensiun: 11_086_300,
    persen: { kes_perusahaan: 4, kes_karyawan: 1, jht_perusahaan: 3.7, jht_karyawan: 2, jp_perusahaan: 2, jp_karyawan: 1, jkk: 0.24, jkm: 0.3 },
    bulat: per(() => "terdekat"), akunUtang: "", akunBebanKesehatan: "710004", akunBebanKetenagakerjaan: "710005",
  },
  pembulatan: { aktif: false, periode: "semua", satuan: 10, jenis: "atas" },
  pesangon: { up: false, upmk: false, uph: false, pkwt: false },
};

// ── Validasi ──
type Obj = Record<string, unknown>;
const obj = (v: unknown, apa: string): Obj => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${apa} tidak valid`);
  return v as Obj;
};
const arr = (v: unknown, apa: string, maks = 100): unknown[] => {
  if (!Array.isArray(v) || v.length > maks) throw new Error(`${apa} tidak valid`);
  return v;
};
const angka = (v: unknown, apa: string, min: number, max: number): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error(`${apa} harus ${min.toLocaleString("id-ID")} sampai ${max.toLocaleString("id-ID")}`);
  return v;
};
const bulat = (v: unknown, apa: string, min: number, max: number) => {
  const n = angka(v, apa, min, max);
  if (!Number.isInteger(n)) throw new Error(`${apa} harus bilangan bulat`);
  return n;
};
const ya = (v: unknown, apa: string): boolean => { if (typeof v !== "boolean") throw new Error(`${apa} tidak valid`); return v; };
const teks = (v: unknown, apa: string, maks = 80, wajib = true): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if ((wajib && !s) || s.length > maks) throw new Error(`${apa} ${s ? "terlalu panjang" : "wajib diisi"}`);
  return s;
};
const pilih = <T extends string | number>(v: unknown, opsi: readonly T[], apa: string): T => {
  if (!opsi.includes(v as T)) throw new Error(`${apa} belum dipilih`);
  return v as T;
};
const BASIS = ["gaji_pokok", "gaji_pokok_tetap"] as const;
const ARAH = ["tidak", "terdekat", "atas", "bawah"] as const;
const KODE_AKUN = (v: unknown, apa: string, wajib: boolean) => {
  const s = teks(v, apa, 20, wajib);
  if (s && !/^[0-9.-]+$/.test(s)) throw new Error(`${apa} tidak valid`);
  return s;
};
function cakupan(v: unknown): Cakupan {
  const baris = arr(v, "Berlaku untuk", 20).map((b): BarisCakupan => {
    const o = obj(b, "Berlaku untuk");
    const jenis = pilih(o.jenis, ["semua", "departemen", "jabatan", "karyawan"] as const, "Kategori Berlaku Untuk");
    const nilai = [...new Set(arr(o.nilai, "Berlaku untuk", 1000).map((x) => teks(x, "Berlaku untuk", 100)))];
    if (jenis !== "semua" && !nilai.length) throw new Error("Pilih minimal satu karyawan/jabatan/struktur organisasi yang berlaku");
    return { jenis, nilai: jenis === "semua" ? [] : nilai };
  });
  if (!baris.length) throw new Error("Berlaku Untuk wajib diisi minimal satu baris");
  return baris;
}
/** Profil terakhir = Pengaturan Default yang menampung semua karyawan sisanya. */
const wajibDefault = (p: { id: string; nama: string; cakupan: Cakupan }[], apa: string) => {
  if (!p.at(-1)?.cakupan.some((c) => c.jenis === "semua")) throw new Error(`Pengaturan Default ${apa} harus berlaku untuk semua karyawan`);
  unik(p.map((x) => x.id), `Profil ${apa}`); unik(p.map((x) => x.nama.toLowerCase()), `Nama profil ${apa}`);
};
const unik = (ids: (string | number)[], apa: string) => { if (new Set(ids).size !== ids.length) throw new Error(`${apa} tidak boleh kembar`); };

const PARSER: { [K in KunciConfig]: (o: Obj) => PayrollConfig[K] } = {
  thr: (o) => {
    const profil = arr(o.profil, "Profil THR", 30).map((p): ProfilThr => {
      const x = obj(p, "Profil THR");
      const progresif = ya(x.progresif, "THR progresif");
      const tingkat = arr(x.tingkat, "Tingkat THR").map((t) => {
        const y = obj(t, "Tingkat THR");
        return { minTahun: angka(y.minTahun, "Masa kerja tingkat THR (tahun)", 1, 60), pengali: angka(y.pengali, "Pengali tingkat THR", 0.01, 24) };
      }).sort((a, b) => a.minTahun - b.minTahun);
      unik(tingkat.map((t) => t.minTahun), "Masa kerja tingkat THR");
      if (progresif && tingkat.length === 0) throw new Error("THR progresif aktif: tambah minimal satu baris tingkat");
      return { id: teks(x.id, "Profil THR", 60), nama: teks(x.nama, "Nama profil THR"), pengali: angka(x.pengali, "Besar THR", 0.01, 24),
        basis: pilih(x.basis, BASIS, "Basis THR"), progresif, tingkat, prorata: pilih(x.prorata, ["hari", "bulan"] as const, "Pro rata THR"), cakupan: cakupan(x.cakupan) };
    });
    wajibDefault(profil, "THR");
    return { minBulan: bulat(o.minBulan, "Masa kerja minimal THR (bulan)", 0, 12), profil };
  },
  tunjangan_cuti: (o) => ({ aktif: ya(o.aktif, "Tunjangan cuti"), minBulan: bulat(o.minBulan, "Masa kerja minimal (bulan)", 0, 120),
    pengali: angka(o.pengali, "Besar tunjangan cuti", 0.01, 24), basis: pilih(o.basis, BASIS, "Basis tunjangan cuti"), kenaPajak: ya(o.kenaPajak, "Tunjangan cuti kena pajak") }),
  lembur: (o) => {
    const pengakuan = arr(o.pengakuan, "Pengakuan durasi").map((t) => {
      const y = obj(t, "Pengakuan durasi");
      const r = { dariMenit: bulat(y.dariMenit, "Dari (menit)", 0, 1440), sampaiMenit: bulat(y.sampaiMenit, "Sampai (menit)", 1, 1440), diakuiMenit: bulat(y.diakuiMenit, "Durasi diakui (menit)", 0, 1440) };
      if (r.sampaiMenit < r.dariMenit) throw new Error("Pengakuan durasi: Sampai tidak boleh lebih kecil dari Dari");
      return r;
    }).sort((x, y) => x.dariMenit - y.dariMenit);
    if (pengakuan.some((t, i) => i > 0 && t.dariMenit <= pengakuan[i - 1].sampaiMenit)) throw new Error("Rentang pengakuan durasi tidak boleh tumpang tindih");
    const aturan = arr(o.aturan, "Pengaturan lembur", 50).map((a): AturanLembur => {
      const x = obj(a, "Pengaturan lembur");
      const nama = teks(x.nama, "Nama pengaturan lembur");
      const tipe = pilih(x.tipe, ["custom", "pemerintah_1", "pemerintah_2", "pemerintah_3", "pemerintah_4"] as const, "Tipe lembur");
      const basis = pilih(x.basis, ["gp_tetap_173", "gp_173", "nominal", "nominal_harian", "formula"] as const, "Basis upah lembur");
      const formula = teks(x.formula, "Formula lembur", 300, basis === "formula");
      if (basis === "formula") { const g = periksaFormula(formula, VARIABEL_LEMBUR); if (g) throw new Error(`${nama}: ${g}`); }
      const tingkat = arr(x.tingkat, "Tingkat rate", 24).map((t) => {
        const y = obj(t, "Tingkat rate");
        return { jam: y.jam === null ? null : angka(y.jam, "Durasi tingkat rate (jam)", 0.25, 24), jenis: pilih(y.jenis, ["pengali", "nominal"] as const, "Jenis rate"),
          nilai: angka(y.nilai, "Nilai rate", 0, 100_000_000) };
      });
      if (tipe === "custom") {
        if (basis !== "nominal_harian" && !tingkat.length) throw new Error(`${nama}: tambah minimal satu tingkat rate`);
        if (tingkat.slice(0, -1).some((t) => t.jam === null)) throw new Error(`${nama}: hanya tingkat terakhir yang boleh "seterusnya"`);
        if (tingkat.length && tingkat.at(-1)!.jam !== null) throw new Error(`${nama}: tingkat terakhir harus "seterusnya" supaya tidak ada jam yang tidak dibayar`);
      }
      const hari = [...new Set(arr(x.hari, "Hari berlaku", 7).map((h) => bulat(h, "Hari berlaku", 0, 6)))].sort();
      if (!hari.length) throw new Error(`${nama}: pilih minimal satu hari berlaku`);
      return { id: teks(x.id, "Pengaturan lembur", 60), nama, tipe, basis, formula, tingkat: tipe === "custom" ? tingkat : [], hari,
        jenisHari: tipe === "custom" ? pilih(x.jenisHari, ["kerja", "libur", "semua"] as const, "Jenis hari") : tipe === "pemerintah_1" ? "kerja" : "libur",
        nominal: angka(x.nominal, "Jumlah tetap", basis.startsWith("nominal") ? 1 : 0, 100_000_000), minMenit: bulat(x.minMenit, "Durasi minimum (menit)", 0, 1440),
        cakupan: cakupan(x.cakupan), perJam: tipe === "custom" ? angka(x.perJam, "Perhitungan per jam", 0.25, 24) : 1,
        intervalMenit: tipe !== "custom" || x.intervalMenit === null ? null : pilih(x.intervalMenit, [15, 30, 60, 120] as const, "Durasi interval") };
    });
    unik(aturan.map((a) => a.id), "Pengaturan lembur"); unik(aturan.map((a) => a.nama.toLowerCase()), "Nama pengaturan lembur");
    const aktif = ya(o.aktif, "Lembur");
    if (aktif && !aturan.length) throw new Error("Lembur aktif: tambah minimal satu pengaturan lembur");
    return { aktif, gajiPokok: pilih(o.gajiPokok, ["penuh", "prorata"] as const, "Basis gaji pokok"), minMenit: bulat(o.minMenit, "Durasi minimum (menit)", 0, 1440),
      pengakuan, aturan };
  },
  prorata: (o) => {
    const profil = arr(o.profil, "Profil pro rata", 30).map((v): ProfilProrata => {
      const p = obj(v, "Profil pro rata");
      return { id: teks(p.id, "Profil pro rata", 60), nama: teks(p.nama, "Nama profil pro rata"), cakupan: cakupan(p.cakupan),
        promosi: pilih(p.promosi, ["proporsional", "gaji_baru"] as const, "Perhitungan promosi"), masukKeluar: pilih(p.masukKeluar, ["proporsional", "penuh"] as const, "Perhitungan masuk/keluar"),
        tanggalBerhentiDihitung: ya(p.tanggalBerhentiDihitung, "Tanggal berhenti"), basis: pilih(p.basis, ["hari_kerja", "hari_kalender", "manual"] as const, "Basis pro rata"),
        hariManual: bulat(p.hariManual, "Jumlah hari kerja dalam sebulan", 1, 31), kurangiDayOff: ya(p.kurangiDayOff, "Kurangi day off"), mingguKerja: pilih(p.mingguKerja, [5, 6] as const, "Hari kerja per minggu") };
    });
    wajibDefault(profil, "Pro Rata");
    return { aktif: ya(o.aktif, "Pro rata"), profil };
  },
  pajak: (o) => { const aktif = ya(o.aktif, "PPh"); return { aktif, akunUtang: KODE_AKUN(o.akunUtang, "Akun utang PPh 21", aktif) }; },
  bpjs: (o) => {
    const kesehatan = ya(o.kesehatan, "BPJS Kesehatan"), ketenagakerjaan = ya(o.ketenagakerjaan, "BPJS Ketenagakerjaan");
    const aktif = kesehatan || ketenagakerjaan;
    const ps = obj(o.persen, "Tarif BPJS"), bl = obj(o.bulat, "Pembulatan BPJS");
    const ump = arr(o.ump, "UMP").map((u) => { const x = obj(u, "UMP"); return { provinsi: teks(x.provinsi, "Provinsi UMP", 60), total: angka(x.total, "Total UMP", 1, 50_000_000) }; });
    const basisLain = arr(o.basisLain, "Basis pengali").map((u) => { const x = obj(u, "Basis pengali"); return { id: teks(x.id, "Basis pengali", 60), nama: teks(x.nama, "Nama basis pengali", 60), total: angka(x.total, "Total basis pengali", 0, 1_000_000_000) }; });
    unik(ump.map((u) => u.provinsi), "Provinsi UMP"); unik(basisLain.map((u) => u.id), "Basis pengali"); unik(basisLain.map((u) => u.nama.toLowerCase()), "Nama basis pengali");
    if (basisLain[0]?.id !== "default") throw new Error("Basis pengali Default tidak boleh dihapus");
    const domisili = teks(o.domisili, "Domisili kantor", 60, aktif);
    if (aktif && !ump.some((u) => u.provinsi === domisili)) throw new Error(`Isi dulu UMP ${domisili} di tabel UMP`);
    const BB = [...BASIS, "ump", "lain"] as const;
    const basisKesehatan = pilih(o.basisKesehatan, BB, "Basis BPJS Kesehatan"), basisKetenagakerjaan = pilih(o.basisKetenagakerjaan, BB, "Basis BPJS Ketenagakerjaan");
    if (((kesehatan && basisKesehatan === "lain") || (ketenagakerjaan && basisKetenagakerjaan === "lain")) && basisLain.some((b) => b.total <= 0)) throw new Error("Total basis pengali lainnya harus lebih dari 0");
    return { kesehatan, ketenagakerjaan, domisili, ump, basisLain, basisKesehatan, basisKetenagakerjaan, batasKesehatan: angka(o.batasKesehatan, "Batas upah BPJS Kesehatan", 1, 1_000_000_000),
      batasPensiun: angka(o.batasPensiun, "Batas upah Jaminan Pensiun", 1, 1_000_000_000),
      persen: per((k) => angka(ps[k], `Tarif ${LABEL_BPJS[k]}`, 0, 20)), bulat: per((k) => pilih(bl[k], ARAH, `Pembulatan ${LABEL_BPJS[k]}`)),
      akunUtang: KODE_AKUN(o.akunUtang, "Akun utang BPJS", aktif), akunBebanKesehatan: KODE_AKUN(o.akunBebanKesehatan, "Akun beban BPJS Kesehatan", kesehatan),
      akunBebanKetenagakerjaan: KODE_AKUN(o.akunBebanKetenagakerjaan, "Akun beban BPJS Ketenagakerjaan", ketenagakerjaan) };
  },
  pembulatan: (o) => ({ aktif: ya(o.aktif, "Pembulatan"), periode: pilih(o.periode, ["semua", "tetap", "tidak_tetap"] as const, "Jenis periode pembulatan"),
    satuan: pilih(o.satuan, SATUAN_BULAT, "Satuan pembulatan") as number, jenis: pilih(o.jenis, ["terdekat", "atas", "bawah"] as const, "Jenis pembulatan") }),
  pesangon: (o) => ({ up: ya(o.up, "UP"), upmk: ya(o.upmk, "UPMK"), uph: ya(o.uph, "UPH"), pkwt: ya(o.pkwt, "Kompensasi PKWT") }),
};
export const KUNCI_CONFIG = Object.keys(PARSER) as KunciConfig[];
export const isKunciConfig = (v: string): v is KunciConfig => Object.hasOwn(PARSER, v);
export function parseConfig<K extends KunciConfig>(kunci: K, nilai: unknown): PayrollConfig[K] {
  return PARSER[kunci](obj(nilai, "Pengaturan"));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function bacaPayrollConfig(supabase: any): Promise<PayrollConfigTersimpan> {
  const { data, error } = await supabase.from("payroll_config").select("kunci, nilai").order("kunci");
  if (error) throw new Error("Pengaturan payroll belum dapat dibaca. Coba muat ulang.");
  const out: Record<string, unknown> = {};
  for (const r of (data ?? []) as { kunci: string; nilai: unknown }[]) if (isKunciConfig(r.kunci)) out[r.kunci] = parseConfig(r.kunci, r.nilai);
  return out as PayrollConfigTersimpan;
}

export type OrangCakupan = { id: string; jabatan: string | null; departemen: string | null };
export const masukCakupan = (c: Cakupan, k: OrangCakupan): boolean => c.some((b) => {
  if (b.jenis === "semua") return true;
  const nilai = b.jenis === "karyawan" ? k.id : b.jenis === "jabatan" ? k.jabatan : k.departemen;
  return !!nilai && b.nilai.some((n) => n.toLowerCase() === nilai.trim().toLowerCase());
});
/** Pembulatan yang berlaku untuk jenis slip ini, kalau aktif. */
export const pembulatanUntuk = (c: ConfigPembulatan | undefined, jenis: "tetap" | "tidak_tetap") => (c?.aktif && (c.periode === "semua" || c.periode === jenis) ? c : undefined);

/** Hal yang perlu diperhatikan pemilik; tidak menghalangi simpan. */
export function catatanConfig<K extends KunciConfig>(kunci: K, nilai: PayrollConfig[K]): string[] {
  const out: string[] = [];
  if (kunci === "thr") {
    const c = nilai as ConfigThr;
    if (c.minBulan > 1) out.push(`Masa kerja minimal ${c.minBulan} bulan: Permenaker 6/2016 memberi hak THR sejak masa kerja 1 bulan.`);
    if (c.profil.some((p) => p.basis === "gaji_pokok")) out.push("Basis hanya Gaji Pokok: bila ada tunjangan tetap, Permenaker 6/2016 menghitung THR dari gaji pokok + tunjangan tetap.");
    if (c.profil.some((p) => p.pengali < 1 || p.tingkat.some((t) => t.pengali < 1))) out.push("Besar THR di bawah 1 bulan upah untuk masa kerja 12 bulan ke atas berada di bawah ketentuan.");
  }
  if (kunci === "lembur" && (nilai as ConfigLembur).aturan.some((a) => a.basis === "gp_173")) out.push("Basis Gaji Pokok/173: bila ada tunjangan tetap, PP 35/2021 memakai (Gaji Pokok + Tunjangan Tetap)/173.");
  return out;
}
