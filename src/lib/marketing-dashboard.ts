// Dashboard Marketing tahap 1 (permintaan Andri, 1 Des 2026) — logika murni, dites di __tests__/marketing-dashboard.test.ts.
//
// Semua angka dijumlah di database (fungsi baca-saja marketing_dashboard_*, migrasi 20261222350000); di sini hanya pembaca bentuk hasil,
// parameter URL, persen yang aman dari bagi nol, dan tautan. Definisi pelanggan baru/lama/aktif sama dengan Ringkasan Dashboard,
// Akuisisi, dan Retensi (lib/retensi.ts); lihat catatan migrasi untuk aturan atribusi "Hasil Follow Up".
import { bacaPeriode, susunPeriode, type Periode, type RentangBerlabel } from "./ringkasan-transaksi";

export { bolehLihatRingkasan as bolehLihatUang } from "./ringkasan-transaksi";

export const FUNGSI_PELANGGAN = "marketing_dashboard_pelanggan";
export const FUNGSI_PROMO = "marketing_dashboard_promo";
export const FUNGSI_TERLARIS = "marketing_dashboard_terlaris";
export const FUNGSI_HASIL = "marketing_dashboard_hasil_followup";
export const HALAMAN_FOLLOWUP = "/crm/follow-up";

export const AMBANG_TIDUR = [60, 90, 180] as const;
export type AmbangTidur = (typeof AMBANG_TIDUR)[number];
export const JENDELA_HARI = [7, 14, 30] as const;
export type JendelaHari = (typeof JENDELA_HARI)[number];
export const BAGIAN_TERLARIS = ["semua", "Petshop", "Klinik"] as const;
export type BagianTerlaris = (typeof BAGIAN_TERLARIS)[number];
export const URUTAN_TERLARIS = ["qty", "omzet"] as const;
export type UrutanTerlaris = (typeof URUTAN_TERLARIS)[number];
export const BATAS_TOP = 10;
export const BATAS_RINCI = 200;
export const BATAS_EXCEL = 5000;

export const DETAIL_PELANGGAN = ["aktif", "baru", "lama", "tidur"] as const;
export type DetailPelanggan = (typeof DETAIL_PELANGGAN)[number];
/** Blok yang bisa dibuka rincinya lewat ?rinci= . */
export const RINCI_BLOK = ["promo", "voucher", "kampanye", "terlaris", "hasil", "klinik", ...DETAIL_PELANGGAN] as const;
export type RinciBlok = (typeof RINCI_BLOK)[number];

export const LABEL_JENIS_FOLLOWUP: Record<string, string> = {
  lama_tidak_balik: "Lama tidak balik", grooming: "Grooming", followup_klinik: "Hari ini (jadwal klinik)", baru_belum_balik: "Pelanggan baru",
};
export const TAB_FOLLOWUP_DARI_JENIS: Record<string, string> = {
  lama_tidak_balik: "lama", grooming: "grooming", followup_klinik: "hari_ini", baru_belum_balik: "baru",
};
export const JENIS_TRANSAKSI = ["vaksin", "grooming", "berobat", "produk", "lainnya"] as const;
export type JenisTransaksi = (typeof JENIS_TRANSAKSI)[number];
export const LABEL_JENIS_TRANSAKSI: Record<JenisTransaksi, string> = {
  vaksin: "Vaksin", grooming: "Grooming", berobat: "Berobat / pemeriksaan", produk: "Belanja produk", lainnya: "Lainnya",
};
export const HASIL_MENJAWAB = ["Tertarik", "Nanti", "Tidak berminat"] as const;
export const HASIL_TIDAK_MENJAWAB = ["Tidak diangkat", "Nomor salah"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const satu = (v: string | string[] | null | undefined): string => String(Array.isArray(v) ? v[0] : v ?? "");
const pilih = <T extends number>(raw: string | string[] | null | undefined, opsi: readonly T[], awal: T): T => {
  const t = satu(raw).trim();
  const n = Number(t);
  return t !== "" && (opsi as readonly number[]).includes(n) ? (n as T) : awal;
};
const pilihTeks = <T extends string>(raw: string | string[] | null | undefined, opsi: readonly T[], awal: T): T => {
  const t = satu(raw).trim();
  return (opsi as readonly string[]).includes(t) ? (t as T) : awal;
};

export type FilterMarketing = {
  periode: Periode; cabang: string; tidur: AmbangTidur; hari: JendelaHari; bagian: BagianTerlaris; urut: UrutanTerlaris; rinci: RinciBlok | null;
};

/** Parameter URL -> filter. Nilai tak dikenal kembali ke bawaan; tidak pernah dilempar ke database. */
export function bacaFilterMarketing(sp: Record<string, string | string[] | undefined>): FilterMarketing {
  const cabang = satu(sp.rc).trim();
  const rinci = satu(sp.rinci).trim();
  return {
    periode: bacaPeriode(sp.rp),
    cabang: UUID.test(cabang) ? cabang : "",
    tidur: pilih(sp.tidur, AMBANG_TIDUR, 90),
    hari: pilih(sp.n, JENDELA_HARI, 14),
    bagian: pilihTeks(sp.bagian, BAGIAN_TERLARIS, "semua"),
    urut: pilihTeks(sp.urut, URUTAN_TERLARIS, "qty"),
    rinci: (RINCI_BLOK as readonly string[]).includes(rinci) ? (rinci as RinciBlok) : null,
  };
}

/** Alamat dashboard Marketing dengan filter (hanya nilai yang bukan bawaan ikut). */
export function tautanDashboard(f: FilterMarketing, ubah: Partial<FilterMarketing> = {}): string {
  const n = { ...f, ...ubah };
  const p = new URLSearchParams({ sudut: "marketing" });
  if (n.periode !== "bulan-ini") p.set("rp", n.periode);
  if (n.cabang) p.set("rc", n.cabang);
  if (n.tidur !== 90) p.set("tidur", String(n.tidur));
  if (n.hari !== 14) p.set("n", String(n.hari));
  if (n.bagian !== "semua") p.set("bagian", n.bagian);
  if (n.urut !== "qty") p.set("urut", n.urut);
  if (n.rinci) p.set("rinci", n.rinci);
  return `/?${p.toString()}`;
}

/** Tautan ke daftar kerja CRM > Follow Up dengan saringan yang sama (cabang uuid; ?param). Hari 60/90/180 hanya untuk tab lama. */
export function tautanFollowUp(tab: "lama" | "grooming" | "hari_ini" | "baru", opsi: { hari?: number; cabang?: string } = {}): string {
  const p = new URLSearchParams({ tab });
  if (tab === "lama" && opsi.hari && (AMBANG_TIDUR as readonly number[]).includes(opsi.hari) && opsi.hari !== 90) p.set("hari", String(opsi.hari));
  if (opsi.cabang && UUID.test(opsi.cabang)) p.set("cabang", opsi.cabang);
  return `${HALAMAN_FOLLOWUP}?${p.toString()}`;
}

export function tautanUnduh(blok: "promo" | "pelanggan" | "terlaris" | "hasil", f: FilterMarketing): string {
  const p = new URLSearchParams({ blok });
  if (f.periode !== "bulan-ini") p.set("rp", f.periode);
  if (f.cabang) p.set("rc", f.cabang);
  if (blok === "pelanggan" && f.tidur !== 90) p.set("tidur", String(f.tidur));
  if (blok === "hasil" && f.hari !== 14) p.set("n", String(f.hari));
  if (blok === "terlaris") { if (f.bagian !== "semua") p.set("bagian", f.bagian); if (f.urut !== "qty") p.set("urut", f.urut); }
  return `/api/dashboard/marketing-unduh?${p.toString()}`;
}

// ───────────── angka aman ─────────────
export const adaAngka = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const angka = (v: unknown): number => (adaAngka(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);
const angkaNull = (v: unknown): number | null => (v === null || v === undefined ? null : adaAngka(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** a / b; null bila pembagi nol atau salah satu bukan angka (tampilan "—", tidak pernah NaN/Infinity). */
export function bagi(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a === null || a === undefined || b === null || b === undefined || !Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return a / b;
}
/** Selisih persen dibanding pembanding; null bila pembanding kosong/nol (tidak ada elemen ▲▼). */
export function selisihPersen(sekarang: number | null | undefined, sebelum: number | null | undefined): number | null {
  const r = bagi((sekarang ?? NaN) - (sebelum ?? NaN), Math.abs(sebelum ?? 0));
  return r === null ? null : r * 100;
}
export const rupiah = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
export const rupiahOpsi = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : rupiah(n));
export const bilangan = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : Math.round(n).toLocaleString("id-ID"));
export const persenTeks = (r: number | null | undefined, desimal = 0) =>
  r === null || r === undefined || !Number.isFinite(r) ? "—" : `${(r * 100).toLocaleString("id-ID", { minimumFractionDigits: desimal, maximumFractionDigits: desimal })}%`;

export function periodeMarketing(f: FilterMarketing, hariIni: string): { utama: RentangBerlabel; pembanding: RentangBerlabel } {
  return susunPeriode(f.periode, hariIni);
}

// ───────────── bentuk hasil: pelanggan ─────────────
export type TitikTren = { t: string; aktif: number; baru: number; trx: number; omzet: number | null };
export type BarisPelanggan = {
  customerId: string; nama: string; trx: number | null; omzet: number | null; pertama: string | null; terakhir: string | null; cabang: string | null; hariDiam: number | null;
};
export type Pelanggan = {
  dari: string; sampai: string; cabang: string | null; tidurHari: number; acuan: string; lihatOmzet: boolean;
  aktif: number; baru: number; lama: number; repeat: number; trx: number; omzet: number | null;
  tidur: number; tidurBucket: Record<"60" | "90" | "180", number>;
  periodeLalu: { dari: string; sampai: string; aktif: number; kembali: number };
  trenMingguan: boolean; tren: TitikTren[];
  detailJenis: DetailPelanggan | null; detailTotal: number; detail: BarisPelanggan[];
};

const objek = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function bacaPelanggan(data: unknown): Pelanggan | null {
  const d = objek(data);
  if (!d || !adaAngka(d.aktif) || !adaAngka(d.baru) || !adaAngka(d.lama) || !Array.isArray(d.tren) || !objek(d.tidur_bucket) || !objek(d.periode_lalu)) return null;
  const tb = d.tidur_bucket as Record<string, unknown>;
  const pl = d.periode_lalu as Record<string, unknown>;
  return {
    dari: String(d.dari), sampai: String(d.sampai), cabang: typeof d.cabang === "string" ? d.cabang : null, tidurHari: angka(d.tidur_hari), acuan: String(d.acuan ?? ""),
    lihatOmzet: d.lihat_omzet === true,
    aktif: d.aktif, baru: d.baru, lama: d.lama, repeat: angka(d.repeat), trx: angka(d.trx), omzet: angkaNull(d.omzet),
    tidur: angka(d.tidur), tidurBucket: { "60": angka(tb["60"]), "90": angka(tb["90"]), "180": angka(tb["180"]) },
    periodeLalu: { dari: String(pl.dari ?? ""), sampai: String(pl.sampai ?? ""), aktif: angka(pl.aktif), kembali: angka(pl.kembali) },
    trenMingguan: d.tren_mingguan === true,
    tren: (d.tren as unknown[]).map((x) => { const r = objek(x) ?? {}; return { t: String(r.t ?? ""), aktif: angka(r.aktif), baru: angka(r.baru), trx: angka(r.trx), omzet: angkaNull(r.omzet) }; }),
    detailJenis: (DETAIL_PELANGGAN as readonly string[]).includes(String(d.detail_jenis)) ? (d.detail_jenis as DetailPelanggan) : null,
    detailTotal: angka(d.detail_total),
    detail: Array.isArray(d.detail) ? (d.detail as unknown[]).map((x) => {
      const r = objek(x) ?? {};
      return { customerId: String(r.customer_id ?? ""), nama: String(r.nama ?? ""), trx: angkaNull(r.trx), omzet: angkaNull(r.omzet), pertama: typeof r.pertama === "string" ? r.pertama : null,
        terakhir: typeof r.terakhir === "string" ? r.terakhir : null, cabang: typeof r.cabang === "string" ? r.cabang : null, hariDiam: angkaNull(r.hari_diam) };
    }) : [],
  };
}

/** Retensi: porsi pelanggan aktif periode ini yang LAMA, dan porsi pelanggan periode lalu yang kembali. Null = tidak dapat dihitung (pembagi nol). */
export function retensiPelanggan(p: Pelanggan): { porsiLama: number | null; kembaliDariLalu: number | null; porsiRepeat: number | null } {
  return { porsiLama: bagi(p.lama, p.aktif), kembaliDariLalu: bagi(p.periodeLalu.kembali, p.periodeLalu.aktif), porsiRepeat: bagi(p.repeat, p.aktif) };
}

// ───────────── bentuk hasil: promo ─────────────
export type BarisPromo = { kunci: string; nama: string; tipe: string; status: string; dipakai: number; barisKena: number; omzet: number | null; diskon: number | null; rata: number | null };
export type BlokPromo = { jumlah: number; dipakai: number; omzet: number | null; diskon: number | null; rata: number | null; baris: BarisPromo[] };
export type Promo = {
  dari: string; sampai: string; cabang: string | null; lihatOmzet: boolean; dokumen: number; omzetDokumen: number | null;
  aktifTanpaPakai: { promo: number; voucher: number };
  blok: Record<"promo" | "voucher" | "kampanye", BlokPromo>;
};
export const JENIS_PROMO = ["promo", "voucher", "kampanye"] as const;
export type JenisPromo = (typeof JENIS_PROMO)[number];
export const LABEL_JENIS_PROMO: Record<JenisPromo, string> = { promo: "Promo otomatis", voucher: "Voucher", kampanye: "Kode kampanye" };

function bacaBlokPromo(v: unknown): BlokPromo | null {
  const b = objek(v);
  if (!b || !Array.isArray(b.baris)) return null;
  return {
    jumlah: angka(b.jumlah), dipakai: angka(b.dipakai), omzet: angkaNull(b.omzet), diskon: angkaNull(b.diskon), rata: angkaNull(b.rata),
    baris: (b.baris as unknown[]).map((x) => {
      const r = objek(x) ?? {};
      return { kunci: String(r.kunci ?? ""), nama: String(r.nama ?? ""), tipe: String(r.tipe ?? ""), status: String(r.status ?? ""), dipakai: angka(r.dipakai), barisKena: angka(r.baris_kena),
        omzet: angkaNull(r.omzet), diskon: angkaNull(r.diskon), rata: angkaNull(r.rata) };
    }),
  };
}

export function bacaPromo(data: unknown): Promo | null {
  const d = objek(data);
  const blok = objek(d?.blok);
  if (!d || !blok || !adaAngka(d.dokumen)) return null;
  const p = bacaBlokPromo(blok.promo), v = bacaBlokPromo(blok.voucher), k = bacaBlokPromo(blok.kampanye);
  if (!p || !v || !k) return null;
  const a = objek(d.aktif_tanpa_pakai) ?? {};
  return {
    dari: String(d.dari), sampai: String(d.sampai), cabang: typeof d.cabang === "string" ? d.cabang : null, lihatOmzet: d.lihat_omzet === true,
    dokumen: d.dokumen, omzetDokumen: angkaNull(d.omzet_dokumen), aktifTanpaPakai: { promo: angka(a.promo), voucher: angka(a.voucher) },
    blok: { promo: p, voucher: v, kampanye: k },
  };
}

// ───────────── bentuk hasil: terlaris ─────────────
export type BarisTerlaris = { kunci: string; nama: string; qty: number; trx: number; layanan: boolean; omzet: number | null };
export type BagianHasilTerlaris = { qty: number; omzet: number | null; jumlahBarang: number; perQty: BarisTerlaris[]; perOmzet: BarisTerlaris[] };
export type Terlaris = {
  dari: string; sampai: string; cabang: string | null; bagian: BagianTerlaris; lihatOmzet: boolean;
  biayaLain: { baris: number; omzet: number | null };
  hasil: Record<BagianTerlaris, BagianHasilTerlaris>;
};

const bacaBarisTerlaris = (x: unknown): BarisTerlaris => {
  const r = objek(x) ?? {};
  return { kunci: String(r.kunci ?? ""), nama: String(r.nama ?? ""), qty: angka(r.qty), trx: angka(r.trx), layanan: r.layanan === true, omzet: angkaNull(r.omzet) };
};

export function bacaTerlaris(data: unknown): Terlaris | null {
  const d = objek(data);
  const bh = objek(d?.bagian_hasil);
  if (!d || !bh) return null;
  const hasil = {} as Record<BagianTerlaris, BagianHasilTerlaris>;
  for (const b of BAGIAN_TERLARIS) {
    const x = objek(bh[b]);
    if (!x || !Array.isArray(x.per_qty) || !Array.isArray(x.per_omzet)) return null;
    hasil[b] = { qty: angka(x.qty), omzet: angkaNull(x.omzet), jumlahBarang: angka(x.jumlah_barang), perQty: (x.per_qty as unknown[]).map(bacaBarisTerlaris), perOmzet: (x.per_omzet as unknown[]).map(bacaBarisTerlaris) };
  }
  const bl = objek(d.biaya_lain) ?? {};
  return {
    dari: String(d.dari), sampai: String(d.sampai), cabang: typeof d.cabang === "string" ? d.cabang : null,
    bagian: pilihTeks(d.bagian as string, BAGIAN_TERLARIS, "semua"), lihatOmzet: d.lihat_omzet === true,
    biayaLain: { baris: angka(bl.baris), omzet: angkaNull(bl.omzet) }, hasil,
  };
}

// ───────────── bentuk hasil: Hasil Follow Up (corong) ─────────────
export type MetrikCorong = {
  kunci: string; label: string; unik: number; kontak: number; menjawab: number; tertarik: number; nanti: number; tidakBerminat: number; tidakDiangkat: number; nomorSalah: number;
  diingatkan: number; selesaiManual: number; matang: number; belumMatang: number; matangMenjawab: number; matangDiingatkan: number; matangBelumDiingatkan: number;
  kembali: number; kembaliBelumMatang: number; kembaliMenjawab: number; kembaliTidakMenjawab: number; kembaliDiingatkan: number; kembaliBelumDiingatkan: number;
  booking: number; bookingDatang: number; omzet: number | null;
  jenisTransaksi: Partial<Record<JenisTransaksi, { pelanggan: number; omzet: number | null }>>;
};
export type DetailKontak = {
  customerId: string; nama: string; tglKontak: string; jenis: string; hasil: string; cabang: string | null; staf: string | null; jumlahKontak: number;
  matang: boolean; kembali: boolean; tglTransaksi: string | null; bagian: string | null; jenisTransaksi: string[]; nilai: number | null;
};
export type DetailKlinik = {
  customerId: string; nama: string; jenis: string; tglJadwal: string; status: string; diingatkan: boolean; jumlahJadwal: number; cabang: string | null;
  matang: boolean; kembali: boolean; tglTransaksi: string | null; bagian: string | null; jenisTransaksi: string[]; nilai: number | null;
};
export type HasilFollowUp = {
  dari: string; sampai: string; cabang: string | null; hari: number; hariIni: string; lihatOmzet: boolean;
  kontakTercatatSemuaWaktu: number; bookingTabel: number;
  kontak: {
    total: MetrikCorong; perJenis: MetrikCorong[]; perCabang: MetrikCorong[]; perStaf: MetrikCorong[];
    pembanding: { populasi: number; matang: boolean; kembali: number; omzet: number | null };
  };
  klinik: { total: MetrikCorong; perJenis: MetrikCorong[]; perCabang: MetrikCorong[]; jadwal: number };
  detailKontak: DetailKontak[]; detailKlinik: DetailKlinik[];
};

function bacaMetrik(v: unknown): MetrikCorong | null {
  const m = objek(v);
  if (!m || !adaAngka(m.unik)) return null;
  const jt: MetrikCorong["jenisTransaksi"] = {};
  for (const [k, x] of Object.entries(objek(m.jenis_transaksi) ?? {})) {
    if ((JENIS_TRANSAKSI as readonly string[]).includes(k)) { const r = objek(x) ?? {}; jt[k as JenisTransaksi] = { pelanggan: angka(r.pelanggan), omzet: angkaNull(r.omzet) }; }
  }
  return {
    kunci: String(m.kunci ?? ""), label: String(m.label ?? ""), unik: m.unik, kontak: angka(m.kontak), menjawab: angka(m.menjawab), tertarik: angka(m.tertarik), nanti: angka(m.nanti),
    tidakBerminat: angka(m.tidak_berminat), tidakDiangkat: angka(m.tidak_diangkat), nomorSalah: angka(m.nomor_salah), diingatkan: angka(m.diingatkan), selesaiManual: angka(m.selesai_manual),
    matang: angka(m.matang), belumMatang: angka(m.belum_matang), matangMenjawab: angka(m.matang_menjawab), matangDiingatkan: angka(m.matang_diingatkan),
    matangBelumDiingatkan: angka(m.matang_belum_diingatkan), kembali: angka(m.kembali), kembaliBelumMatang: angka(m.kembali_belum_matang), kembaliMenjawab: angka(m.kembali_menjawab),
    kembaliTidakMenjawab: angka(m.kembali_tidak_menjawab), kembaliDiingatkan: angka(m.kembali_diingatkan), kembaliBelumDiingatkan: angka(m.kembali_belum_diingatkan),
    booking: angka(m.booking), bookingDatang: angka(m.booking_datang), omzet: angkaNull(m.omzet), jenisTransaksi: jt,
  };
}
const daftarMetrik = (v: unknown): MetrikCorong[] | null => {
  if (!Array.isArray(v)) return null;
  const hasil = v.map(bacaMetrik);
  return hasil.every((x): x is MetrikCorong => x !== null) ? hasil : null;
};
const teksNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const daftarTeks = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function bacaHasilFollowUp(data: unknown): HasilFollowUp | null {
  const d = objek(data);
  const k = objek(d?.kontak), c = objek(d?.klinik);
  if (!d || !k || !c) return null;
  const kt = bacaMetrik(k.total), ct = bacaMetrik(c.total);
  const kj = daftarMetrik(k.per_jenis), kc = daftarMetrik(k.per_cabang), ks = daftarMetrik(k.per_staf), cj = daftarMetrik(c.per_jenis), cc = daftarMetrik(c.per_cabang);
  if (!kt || !ct || !kj || !kc || !ks || !cj || !cc || !objek(k.pembanding_lama)) return null;
  const pb = k.pembanding_lama as Record<string, unknown>;
  return {
    dari: String(d.dari), sampai: String(d.sampai), cabang: teksNull(d.cabang), hari: angka(d.hari), hariIni: String(d.hari_ini ?? ""), lihatOmzet: d.lihat_omzet === true,
    kontakTercatatSemuaWaktu: angka(d.kontak_tercatat_semua_waktu), bookingTabel: angka(d.booking_tabel),
    kontak: { total: kt, perJenis: kj, perCabang: kc, perStaf: ks, pembanding: { populasi: angka(pb.populasi), matang: pb.matang === true, kembali: angka(pb.kembali), omzet: angkaNull(pb.omzet) } },
    klinik: { total: ct, perJenis: cj, perCabang: cc, jadwal: angka(c.jadwal) },
    detailKontak: (Array.isArray(d.detail_kontak) ? d.detail_kontak : []).map((x: unknown) => {
      const r = objek(x) ?? {};
      return { customerId: String(r.customer_id ?? ""), nama: String(r.nama ?? ""), tglKontak: String(r.tgl_kontak ?? ""), jenis: String(r.jenis ?? ""), hasil: String(r.hasil ?? ""), cabang: teksNull(r.cabang),
        staf: teksNull(r.staf), jumlahKontak: angka(r.jumlah_kontak), matang: r.matang === true, kembali: r.kembali === true, tglTransaksi: teksNull(r.tgl_transaksi), bagian: teksNull(r.bagian),
        jenisTransaksi: daftarTeks(r.jenis_transaksi), nilai: angkaNull(r.nilai) };
    }),
    detailKlinik: (Array.isArray(d.detail_klinik) ? d.detail_klinik : []).map((x: unknown) => {
      const r = objek(x) ?? {};
      return { customerId: String(r.customer_id ?? ""), nama: String(r.nama ?? ""), jenis: String(r.jenis ?? ""), tglJadwal: String(r.tgl_jadwal ?? ""), status: String(r.status ?? ""), diingatkan: r.diingatkan === true,
        jumlahJadwal: angka(r.jumlah_jadwal), cabang: teksNull(r.cabang), matang: r.matang === true, kembali: r.kembali === true, tglTransaksi: teksNull(r.tgl_transaksi), bagian: teksNull(r.bagian),
        jenisTransaksi: daftarTeks(r.jenis_transaksi), nilai: angkaNull(r.nilai) };
    }),
  };
}

/** Persen tiap tahap corong. Semua dapat bernilai null (pembagi nol) -> tampilan "—". Rasio kembali hanya dari kontak yang sudah matang. */
export type TahapCorong = {
  dihubungi: number; menjawab: number; persenMenjawab: number | null;
  booking: number; persenBooking: number | null;
  matang: number; belumMatang: number; kembali: number; persenKembali: number | null; persenKembaliDariMenjawab: number | null; persenKembaliTidakMenjawab: number | null;
  omzet: number | null; rataPerPelanggan: number | null; omzetPerKontak: number | null;
};
export function tahapCorong(m: MetrikCorong): TahapCorong {
  return {
    dihubungi: m.unik, menjawab: m.menjawab, persenMenjawab: bagi(m.menjawab, m.unik),
    booking: m.booking, persenBooking: bagi(m.booking, m.matang),
    matang: m.matang, belumMatang: m.belumMatang, kembali: m.kembali, persenKembali: bagi(m.kembali, m.matang),
    persenKembaliDariMenjawab: bagi(m.kembaliMenjawab, m.matangMenjawab),
    persenKembaliTidakMenjawab: bagi(m.kembaliTidakMenjawab, m.matang - m.matangMenjawab),
    omzet: m.omzet, rataPerPelanggan: bagi(m.omzet, m.kembali), omzetPerKontak: bagi(m.omzet, m.matang),
  };
}
/** Corong pengingat klinik: dijadwalkan -> diingatkan -> datang (±7 hari dari jadwal) -> omzet. */
export function tahapKlinik(m: MetrikCorong) {
  return {
    dijadwalkan: m.unik, diingatkan: m.diingatkan, persenDiingatkan: bagi(m.diingatkan, m.unik),
    matang: m.matang, kembali: m.kembali, persenKembali: bagi(m.kembali, m.matang),
    persenKembaliDiingatkan: bagi(m.kembaliDiingatkan, m.matangDiingatkan), persenKembaliBelumDiingatkan: bagi(m.kembaliBelumDiingatkan, m.matangBelumDiingatkan),
    omzet: m.omzet, omzetPerPelanggan: bagi(m.omzet, m.kembali),
  };
}

/** Pesan galat ramah dari kode/teks galat database. */
export function pesanGalatMarketing(error: { code?: string; message?: string } | null | undefined): string {
  if (error?.code === "57014") return "Perhitungan terlalu lama. Coba periode yang lebih pendek atau pilih satu cabang.";
  if (error?.code === "PGRST202" || error?.code === "42883") return "Fungsi dashboard marketing belum terpasang di database.";
  if (/MARKETING_DITOLAK/.test(error?.message ?? "")) return "Akun Anda belum diberi akses Follow up pelanggan. Minta Owner mencentangnya di Akses Grup.";
  return "Belum dapat dihitung. Muat ulang sebentar lagi.";
}
