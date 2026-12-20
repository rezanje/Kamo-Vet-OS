// Laporan Bahan Operasional Medis (permintaan Andri, 20 Des 2026: "buat narik data laporan yang beban medis itu ada dimana ya?").
// Fungsi murni (tanpa database) yang dites di __tests__/bahan-operasional-medis-laporan.test.ts: filter, ratakan dokumen, saring, rekap,
// cek jurnal, dan baris Excel. Pembacaan database ada di bahan-operasional-medis-laporan-server.ts. Murni baca: tidak ada tulis, tidak ada migrasi.
import Decimal from "decimal.js";
import { isUuid } from "@/lib/bahan-operasional-medis";

/** Halaman di bawah Laporan. Hak buka = hak "Penjualan di Bawah Modal" (lihat RUTE_PINDAH), sama seperti Rincian BMHP: Owner/Admin/Admin Umum/Finance bawaan. */
export const LAPORAN_BOM_PATH = "/laporan/bahan-operasional-medis";
export const MAKS_HARI_LAPORAN_BOM = 366;
/** Sumber jurnal yang ditulis fungsi database bahan_ops_medis_catat / bahan_ops_medis_batal. */
export const SUMBER_JURNAL_BOM = "bahan-ops-medis";
export const SUMBER_JURNAL_BATAL_BOM = "bahan-ops-medis-batal";

/**
 * Siapa boleh melihat HPP/nilai biaya: peran yang sama dengan Rincian BMHP (PERAN_ANOMALI_BMHP) = Owner, Admin, Admin Umum, Finance.
 * Staf dan Dokter hanya melihat jumlah. Ditegakkan di halaman DAN di unduhan (kolom nilai tidak ikut dikirim).
 */
export const PERAN_LIHAT_NILAI_BOM = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"] as const;
export const bomBolehLihatNilai = (role: string | null | undefined): boolean => !!role && (PERAN_LIHAT_NILAI_BOM as readonly string[]).includes(role);

/** Cermin fungsi database bahan_ops_medis_boleh_baca(): Owner/Finance, atau peran yang dicentang di setelan. `setelan` null = tak terbaca (RLS menolak). */
export function bomBolehBaca(role: string | null | undefined, setelan: { peran: string[] } | null | undefined): boolean {
  if (!role || role === "ADMIN_ONLINE") return false;
  if (role === "OWNER" || role === "FINANCE") return true;
  return !!setelan && setelan.peran.includes(role);
}

// ------------------------------------------------------------------ filter
export type StatusLaporanBom = "aktif" | "batal" | "semua";
export type FilterLaporanBom = { dari: string; sampai: string; cabang: string; gudang: string; barang: string; pembuat: string; status: StatusLaporanBom };
type Param = string | string[] | null | undefined;

const TGL = /^\d{4}-\d{2}-\d{2}$/;
const tanggalSah = (v: string): boolean => {
  if (!TGL.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const geser = (tanggal: string, hari: number): string => new Date(new Date(`${tanggal}T00:00:00Z`).getTime() + hari * 86_400_000).toISOString().slice(0, 10);
const satu = (v: Param): string => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** Bulan berjalan penuh, status aktif. Masukan ngawur jatuh ke bawaan (tidak pernah melempar galat). */
export function bacaFilterLaporanBom(params: Record<string, Param>, hariIni: string): FilterLaporanBom {
  const awalBulan = `${hariIni.slice(0, 8)}01`;
  const akhirBulan = geser(`${new Date(Date.UTC(Number(hariIni.slice(0, 4)), Number(hariIni.slice(5, 7)), 1)).toISOString().slice(0, 8)}01`, -1);
  let dari = tanggalSah(satu(params.dari)) ? satu(params.dari) : awalBulan;
  let sampai = tanggalSah(satu(params.sampai)) ? satu(params.sampai) : akhirBulan;
  if (dari > sampai) [dari, sampai] = [sampai, dari];
  const batas = geser(sampai, -(MAKS_HARI_LAPORAN_BOM - 1));
  if (dari < batas) dari = batas;
  const uuid = (v: Param) => (isUuid(satu(v)) ? satu(v).toLowerCase() : "");
  const status = satu(params.status);
  return { dari, sampai, cabang: uuid(params.cabang), gudang: uuid(params.gudang), barang: uuid(params.barang), pembuat: uuid(params.pembuat), status: status === "batal" || status === "semua" ? status : "aktif" };
}

// ------------------------------------------------------------------ baris
export type BomLapBarisSumber = { item_id: string; nama: string; satuan: string; qty: number; qty_dasar: number; nilai: number; kode: string | null; unit_dasar: string | null };
export type BomLapDokumen = {
  id: string; no_dok: string; branch_id: string; warehouse_id: string; tanggal: string; catatan: string | null; total_nilai: number; beban_code: string;
  dibuat_oleh: string; dibuat_nama: string; created_at: string; status: "aktif" | "batal"; batal_nama: string | null; batal_at: string | null; batal_alasan: string | null;
  lines: BomLapBarisSumber[];
};
export type BomLapBaris = {
  doc_id: string; item_id: string; tanggal: string; no_dok: string; branch_id: string; cabang: string; warehouse_id: string; gudang: string;
  barang: string; kode: string | null; qty: number; satuan: string; qtyDasar: number; satuanDasar: string; hppSatuan: number; nilai: number;
  dibuat_oleh: string; pembuat: string; dicatat: string; catatan: string; status: "aktif" | "batal"; batalOleh: string; alasanBatal: string;
};

const d = (n: number | string) => new Decimal(n);
const angka = (x: Decimal, dp: number) => x.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toNumber();

/** Satu baris per barang per dokumen (urutan dokumen dipertahankan). HPP satuan = nilai FIFO yang dibukukan / jumlah (satuan input). */
export function ratakanDokumen(dokumen: BomLapDokumen[], cabang: Map<string, string>, gudang: Map<string, string>): BomLapBaris[] {
  const hasil: BomLapBaris[] = [];
  for (const doc of dokumen) {
    for (const l of doc.lines) {
      hasil.push({
        doc_id: doc.id, item_id: l.item_id, tanggal: doc.tanggal, no_dok: doc.no_dok, branch_id: doc.branch_id, cabang: cabang.get(doc.branch_id) ?? "-",
        warehouse_id: doc.warehouse_id, gudang: gudang.get(doc.warehouse_id) ?? "-", barang: l.nama, kode: l.kode, qty: l.qty, satuan: l.satuan,
        qtyDasar: l.qty_dasar, satuanDasar: l.unit_dasar ?? l.satuan, hppSatuan: l.qty > 0 ? angka(d(l.nilai).div(l.qty), 2) : 0, nilai: l.nilai,
        dibuat_oleh: doc.dibuat_oleh, pembuat: doc.dibuat_nama, dicatat: doc.created_at, catatan: doc.catatan ?? "", status: doc.status,
        batalOleh: doc.batal_nama ?? "", alasanBatal: doc.batal_alasan ?? "",
      });
    }
  }
  return hasil;
}

/** Filter di sisi aplikasi (periode dan cabang sudah diterapkan saat membaca). Semua syarat DAN. */
export function saringBaris(baris: BomLapBaris[], f: Pick<FilterLaporanBom, "gudang" | "barang" | "pembuat" | "status">): BomLapBaris[] {
  return baris.filter((b) => (f.status === "semua" || b.status === f.status) && (!f.gudang || b.warehouse_id === f.gudang)
    && (!f.barang || b.item_id === f.barang) && (!f.pembuat || b.dibuat_oleh === f.pembuat));
}

// ------------------------------------------------------------------ rekap
export type RekapBarang = { item_id: string; barang: string; kode: string | null; satuan: string; qty: number; nilai: number; baris: number };
export type RekapCabang = { branch_id: string; cabang: string; nilai: number; dokumen: number; baris: number };
export type RingkasBom = {
  totalNilai: number; jumlahDokumen: number; jumlahBaris: number; nilaiBatal: number; dokumenBatal: number; perBarang: RekapBarang[]; perCabang: RekapCabang[];
};

/** Total HANYA dokumen aktif; dokumen batal dihitung terpisah (nilaiBatal) dan tidak pernah masuk total, rekap barang, atau rekap cabang. Jumlah dijumlah dalam satuan dasar. */
export function ringkasBom(baris: BomLapBaris[]): RingkasBom {
  const aktif = baris.filter((b) => b.status === "aktif");
  const batal = baris.filter((b) => b.status === "batal");
  const barang = new Map<string, { r: Omit<RekapBarang, "qty" | "nilai">; qty: Decimal; nilai: Decimal }>();
  const cabang = new Map<string, { r: Omit<RekapCabang, "nilai" | "dokumen" | "baris">; nilai: Decimal; dok: Set<string>; baris: number }>();
  let total = d(0);
  for (const b of aktif) {
    total = total.plus(b.nilai);
    const x = barang.get(b.item_id) ?? { r: { item_id: b.item_id, barang: b.barang, kode: b.kode, satuan: b.satuanDasar, baris: 0 }, qty: d(0), nilai: d(0) };
    x.qty = x.qty.plus(b.qtyDasar); x.nilai = x.nilai.plus(b.nilai); x.r.baris += 1; barang.set(b.item_id, x);
    const c = cabang.get(b.branch_id) ?? { r: { branch_id: b.branch_id, cabang: b.cabang }, nilai: d(0), dok: new Set<string>(), baris: 0 };
    c.nilai = c.nilai.plus(b.nilai); c.dok.add(b.doc_id); c.baris += 1; cabang.set(b.branch_id, c);
  }
  const urut = <T extends { nilai: number }>(a: T[], nama: (x: T) => string) => a.sort((p, q) => q.nilai - p.nilai || nama(p).localeCompare(nama(q), "id"));
  return {
    totalNilai: angka(total, 2),
    jumlahDokumen: new Set(aktif.map((b) => b.doc_id)).size,
    jumlahBaris: aktif.length,
    nilaiBatal: angka(batal.reduce((n, b) => n.plus(b.nilai), d(0)), 2),
    dokumenBatal: new Set(batal.map((b) => b.doc_id)).size,
    perBarang: urut([...barang.values()].map((x) => ({ ...x.r, qty: angka(x.qty, 4), nilai: angka(x.nilai, 2) })), (x) => x.barang),
    perCabang: urut([...cabang.values()].map((x) => ({ ...x.r, nilai: angka(x.nilai, 2), dokumen: x.dok.size, baris: x.baris })), (x) => x.cabang),
  };
}

// ------------------------------------------------------------------ cek jurnal
export type BarisJurnalBom = { sumber: string; debit: number; kredit: number; ref?: string };
export type RekonJurnalBom = {
  nilaiDokumen: number; jurnalDebet: number; selisih: number; cocok: boolean;
  jurnalPembalikan: number; jurnalBersih: number; nilaiAktif: number; selisihBersih: number; jurnalLain: number;
};

/**
 * Cek baca-saja untuk Finance: nilai dokumen (aktif + batal, menurut tanggal pakai) harus sama dengan Dr akun beban pada jurnal sumber bahan-ops-medis
 * di periode yang sama. Pembatalan membuat jurnal balik (Kr) bertanggal HARI PEMBATALAN, jadi nilai aktif vs jurnal bersih bisa berbeda bila dokumen
 * dibatalkan di periode lain: itu dilaporkan terpisah (selisihBersih), bukan dianggap salah. Selisih = laporan - jurnal.
 */
export function rekonJurnalBom({ dokumen, jurnal }: { dokumen: Pick<BomLapDokumen, "total_nilai" | "status">[]; jurnal: BarisJurnalBom[] }): RekonJurnalBom {
  const nilaiDokumen = dokumen.reduce((n, x) => n.plus(x.total_nilai), d(0));
  const nilaiAktif = dokumen.filter((x) => x.status === "aktif").reduce((n, x) => n.plus(x.total_nilai), d(0));
  let debet = d(0), balik = d(0), lain = d(0);
  for (const j of jurnal) {
    if (j.sumber === SUMBER_JURNAL_BOM) debet = debet.plus(j.debit).minus(j.kredit);
    else if (j.sumber === SUMBER_JURNAL_BATAL_BOM) balik = balik.plus(j.kredit).minus(j.debit);
    else lain = lain.plus(j.debit).minus(j.kredit);
  }
  const bersih = debet.minus(balik);
  const selisih = nilaiDokumen.minus(debet);
  return {
    nilaiDokumen: angka(nilaiDokumen, 2), jurnalDebet: angka(debet, 2), selisih: angka(selisih, 2), cocok: selisih.isZero(),
    jurnalPembalikan: angka(balik, 2), jurnalBersih: angka(bersih, 2), nilaiAktif: angka(nilaiAktif, 2), selisihBersih: angka(nilaiAktif.minus(bersih), 2), jurnalLain: angka(lain, 2),
  };
}

// ------------------------------------------------------------------ Excel
const KOLOM_DASAR = ["Tanggal pakai", "No. dokumen", "Cabang", "Gudang", "Barang", "Kode", "Jumlah", "Satuan"] as const;
const KOLOM_NILAI = ["HPP satuan (Rp)", "Nilai biaya (Rp)"] as const;
const KOLOM_AKHIR = ["Pembuat", "Waktu dicatat", "Catatan", "Status", "Dibatalkan oleh", "Alasan batal"] as const;

/** Kolom sama dengan layar. Staf/Dokter: tanpa HPP satuan dan Nilai biaya. */
export const kolomExcelBom = (lihatNilai: boolean): string[] => [...KOLOM_DASAR, ...(lihatNilai ? KOLOM_NILAI : []), ...KOLOM_AKHIR];

const aman = <T extends string | number>(v: T): T | string => (typeof v === "string" && /^[\s\u0000-\u001f]*[=+@\-\t\r]/u.test(v) ? `'${v}` : v);
export const waktuWibBom = (iso: string): string => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : new Date(t.getTime() + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
};

export function barisExcelBom(b: BomLapBaris, lihatNilai: boolean): (string | number)[] {
  return [
    b.tanggal, b.no_dok, b.cabang, b.gudang, b.barang, b.kode ?? "", b.qty, b.satuan,
    ...(lihatNilai ? [b.hppSatuan, b.nilai] : []),
    b.pembuat, waktuWibBom(b.dicatat), b.catatan, b.status === "batal" ? "Batal" : "Aktif", b.batalOleh, b.alasanBatal,
  ].map((v) => (typeof v === "string" ? aman(v) : v));
}

/** Bulan penuh = YYYY-MM; selain itu dari_sd_sampai. */
export function namaBerkasBom(dari: string, sampai: string): string {
  const akhirBulan = geser(`${new Date(Date.UTC(Number(dari.slice(0, 4)), Number(dari.slice(5, 7)), 1)).toISOString().slice(0, 8)}01`, -1);
  const penuh = dari.endsWith("-01") && sampai === akhirBulan;
  return `Bahan-Operasional-Medis-${penuh ? dari.slice(0, 7) : `${dari}_sd_${sampai}`}.xlsx`;
}
