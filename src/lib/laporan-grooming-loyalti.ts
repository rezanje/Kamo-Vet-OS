// Laporan Grooming Loyalti: membaca jawaban RPC public.loyalti_grooming_laporan(p_dari, p_sampai, p_cabang).
// Kunci di bawah HARUS sama dengan yang dikembalikan fungsi SQL (tes kontrak src/lib/__tests__/laporan-grooming-loyalti-kontrak.test.ts membaca teks migrasi
// dan gagal bila berbeda). Kesalahan 11 Des 2026: halaman membaca kunci lama yang tidak pernah dikembalikan RPC, sehingga voucher ditebus tampil 0.

export const KUNCI_RPC_LAPORAN = {
  atas: ["aktif", "per_bulan", "voucher_rinci", "anomali", "belum_tercatat"],
  perBulan: ["bulan", "cabang", "hitungan", "voucher_ditebus", "nilai_ditebus", "promo_dikecualikan", "periode_tidak_dihitung", "voucher_terbit"],
  voucherRinci: ["kode", "jenis", "pemilik", "terbit", "berlaku_sampai", "nilai", "cabang", "status", "ditebus_tanggal", "nilai_ditebus", "anomali_stempel_batal"],
  anomali: ["stempel_pendukung_batal", "kode_tanpa_tebus"],
} as const;

/** RPC membatasi daftar voucher sampai 2000 baris (urut tanggal terbit naik). */
export const BATAS_VOUCHER = 2000;
/** RPC menolak rentang > 800 hari. */
const MAKS_HARI = 800;
/** Rentang lebar untuk mencari voucher yang TERBIT sebelum rentang pilihan tetapi DITEBUS di dalamnya (masa berlaku voucher jauh di bawah ini). */
const MUNDUR_HARI = 365;

export type StatusVoucher = "aktif" | "ditebus" | "kedaluwarsa" | "batal";
export type BarisBulan = { bulan: string; cabang: string; hitungan: number; gratis: number; nilaiGratis: number; promoDikecualikan: number; periodeTidakDihitung: number; voucherTerbit: number };
export type BarisVoucher = { kode: string; pemilik: string | null; terbit: string; berlakuSampai: string; cabang: string; status: StatusVoucher; ditebusTanggal: string | null; nilai: number; nilaiDitebus: number; anomaliStempelBatal: boolean };
export type Laporan = { aktif: boolean; perBulan: BarisBulan[]; voucher: BarisVoucher[]; anomali: { kodeTanpaTebus: number; stempelPendukungBatal: number }; belumTercatat: number };

const angka = (x: unknown): number => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
const teks = (x: unknown): string => (typeof x === "string" ? x : x == null ? "" : String(x));
const adaTeks = (x: unknown): string | null => (typeof x === "string" && x !== "" ? x : null);
const STATUS: StatusVoucher[] = ["aktif", "ditebus", "kedaluwarsa", "batal"];
const rekam = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const daftar = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.map(rekam) : []);

/** RPC menghasilkan SATU BARIS PER HARI (group by juga tanggal): gabungkan per bulan + cabang. voucher_terbit sama untuk bulan + cabang yang sama, jadi diambil sekali (bukan dijumlah). */
function gabungBulan(baris: Record<string, unknown>[]): BarisBulan[] {
  const peta = new Map<string, BarisBulan>();
  for (const r of baris) {
    const bulan = teks(r.bulan), cabang = teks(r.cabang), k = `${bulan}\u0000${cabang}`;
    const b = peta.get(k) ?? { bulan, cabang, hitungan: 0, gratis: 0, nilaiGratis: 0, promoDikecualikan: 0, periodeTidakDihitung: 0, voucherTerbit: 0 };
    b.hitungan += angka(r.hitungan); b.gratis += angka(r.voucher_ditebus); b.nilaiGratis += angka(r.nilai_ditebus);
    b.promoDikecualikan += angka(r.promo_dikecualikan); b.periodeTidakDihitung += angka(r.periode_tidak_dihitung);
    b.voucherTerbit = Math.max(b.voucherTerbit, angka(r.voucher_terbit));
    peta.set(k, b);
  }
  return [...peta.values()].sort((a, b) => (a.bulan < b.bulan ? -1 : a.bulan > b.bulan ? 1 : a.cabang < b.cabang ? -1 : a.cabang > b.cabang ? 1 : 0));
}

/** Ubah jawaban mentah RPC menjadi bentuk yang dipakai halaman; null bila bukan objek. */
export function bacaLaporan(data: unknown): Laporan | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = rekam(data), an = rekam(d.anomali);
  return {
    aktif: d.aktif !== false,
    perBulan: gabungBulan(daftar(d.per_bulan)),
    voucher: daftar(d.voucher_rinci).map((v) => ({
      kode: teks(v.kode), pemilik: adaTeks(v.pemilik), terbit: teks(v.terbit), berlakuSampai: teks(v.berlaku_sampai), cabang: teks(v.cabang),
      status: (STATUS as string[]).includes(teks(v.status)) ? (v.status as StatusVoucher) : "aktif",
      ditebusTanggal: adaTeks(v.ditebus_tanggal), nilai: angka(v.nilai), nilaiDitebus: angka(v.nilai_ditebus), anomaliStempelBatal: v.anomali_stempel_batal === true,
    })),
    anomali: { kodeTanpaTebus: angka(an.kode_tanpa_tebus), stempelPendukungBatal: angka(an.stempel_pendukung_batal) },
    belumTercatat: angka(d.belum_tercatat),
  };
}

/** Tambah (atau kurangi) hari pada tanggal ISO YYYY-MM-DD (UTC, tanpa pergeseran zona waktu). */
export function geserHari(iso: string, hari: number): string {
  const t = Date.parse(iso + "T00:00:00Z");
  if (!Number.isFinite(t)) return iso;
  return new Date(t + hari * 86400000).toISOString().slice(0, 10);
}

/** Awal rentang LEBAR: mundur setahun dari awal pilihan, tetapi tidak lebih dari batas RPC (800 hari) dihitung dari tanggal akhir. */
export function awalRentangLebar(dari: string, sampai: string): string {
  const mundur = geserHari(dari, -MUNDUR_HARI), batas = geserHari(sampai, -(MAKS_HARI - 1));
  return mundur > batas ? mundur : batas;
}

/**
 * Daftar voucher untuk rentang [dari, sampai]: voucher yang TERBIT di rentang (jawaban utama) DITAMBAH voucher yang DITEBUS di rentang
 * (dicari lewat jawaban rentang lebar, karena RPC memilih voucher menurut tanggal terbit). `lebar` null = rentang lebar tidak tersedia / terpotong.
 */
export function pilihVoucher(utama: BarisVoucher[], lebar: BarisVoucher[] | null, dari: string, sampai: string): BarisVoucher[] {
  const peta = new Map<string, BarisVoucher>();
  for (const v of utama) peta.set(v.kode, v);
  for (const v of lebar ?? []) if (v.ditebusTanggal && v.ditebusTanggal >= dari && v.ditebusTanggal <= sampai && !peta.has(v.kode)) peta.set(v.kode, v);
  return [...peta.values()].sort((a, b) => (a.terbit < b.terbit ? -1 : a.terbit > b.terbit ? 1 : a.kode < b.kode ? -1 : a.kode > b.kode ? 1 : 0));
}

export const LABEL_STATUS: Record<StatusVoucher, string> = { aktif: "Aktif", ditebus: "Ditebus", kedaluwarsa: "Kedaluwarsa", batal: "Batal" };
