// Rincian pembayaran pembelian (Keuangan → Hutang): pilihan tampilan, rentang tanggal, dan
// total dibayar pada periode. Permintaan Mba Anisa, Des 2026.
//
// Aturan hitung (satu tempat, dipakai halaman dan tes):
// - "Dibayar" = baris purchase_invoice_payments yang MASIH BERLAKU: bukan baris yang sudah
//   dibatalkan (voided_at) dan bukan baris pembalik (reversal_of). Pembayaran pengganti
//   (replaces_payment_id) berlaku seperti pembayaran biasa pada tanggalnya sendiri.
//   Pembayaran yang dibatalkan lalu dibayar ulang tidak terhitung dua kali.
// - Tanggal = tanggal bayar (kolom tanggal pembayaran), BUKAN tanggal faktur.
// - Jumlah = amount (nilai hutang faktur yang dilunasi). Bagian yang dibayar dari uang muka
//   (dari_uang_muka) ikut dihitung di total dan ditampilkan terpisah, supaya angka tetap
//   sama dengan pengurang hutang di daftar faktur.

export type TampilanHutang = "semua" | "dibayar";

export type FilterHutang = {
  tampilan: TampilanHutang;
  /** Kosong = tanpa batas bawah. */
  dari: string;
  /** Kosong = tanpa batas atas. */
  sampai: string;
  /** True bila tanggal dibalik karena dari > sampai. */
  ditukar: boolean;
};

type ParamNilai = string | string[] | undefined;

const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

export function tanggalValid(s: string): boolean {
  if (!TANGGAL.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const satu = (v: ParamNilai): string | undefined => (Array.isArray(v) ? v[0] : v);

/** Awal dan akhir bulan dari tanggal WIB `hariIni` (yyyy-mm-dd). */
export function bulanBerjalan(hariIni: string): { dari: string; sampai: string } {
  const [y, m] = hariIni.split("-").map(Number);
  const akhir = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { dari: `${y}-${mm}-01`, sampai: `${y}-${mm}-${String(akhir).padStart(2, "0")}` };
}

/**
 * Baca filter dari URL. Parameter yang tidak ada = bawaan (bulan berjalan, Semua);
 * parameter yang ada tetapi kosong = tanpa batas (tombol "semua tanggal").
 * Tanggal yang bukan tanggal nyata diperlakukan seperti tidak ada (bawaan).
 */
export function bacaFilterHutang(
  sp: { tampilan?: ParamNilai; dari?: ParamNilai; sampai?: ParamNilai },
  hariIni: string,
): FilterHutang {
  const bawaan = bulanBerjalan(hariIni);
  const tampilan: TampilanHutang = satu(sp.tampilan) === "dibayar" ? "dibayar" : "semua";
  const baca = (v: ParamNilai, fallback: string) => {
    const s = satu(v);
    if (s === undefined) return fallback;
    const t = s.trim();
    if (t === "") return "";
    return tanggalValid(t) ? t : fallback;
  };
  let dari = baca(sp.dari, bawaan.dari);
  let sampai = baca(sp.sampai, bawaan.sampai);
  let ditukar = false;
  if (dari && sampai && dari > sampai) {
    [dari, sampai] = [sampai, dari];
    ditukar = true;
  }
  return { tampilan, dari, sampai, ditukar };
}

/** Tanggal null (faktur saldo awal tanpa tanggal) hanya ikut bila rentang tidak dibatasi. */
export function dalamRentang(tanggal: string | null | undefined, dari: string, sampai: string): boolean {
  if (!tanggal) return !dari && !sampai;
  if (dari && tanggal < dari) return false;
  if (sampai && tanggal > sampai) return false;
  return true;
}

export const sen = (n: number) => Math.round(n * 100) / 100;

export type PembayaranMentah = {
  id: string;
  invoice_id: string;
  tanggal: string;
  amount: number | string;
  dari_uang_muka?: number | string | null;
  voided_at?: string | null;
  reversal_of?: string | null;
};

/** Pembayaran yang masih berlaku (lihat aturan di atas). */
export function pembayaranBerlaku<T extends Pick<PembayaranMentah, "voided_at" | "reversal_of">>(p: T): boolean {
  return !p.voided_at && !p.reversal_of;
}

export type RingkasPembayaran = { total: number; jumlah: number; dariUangMuka: number; tunaiBank: number };

export function ringkasPembayaran(rows: PembayaranMentah[], dari: string, sampai: string): RingkasPembayaran {
  let total = 0;
  let um = 0;
  let jumlah = 0;
  for (const p of rows) {
    if (!pembayaranBerlaku(p) || !dalamRentang(p.tanggal, dari, sampai)) continue;
    total += Number(p.amount);
    um += Number(p.dari_uang_muka ?? 0);
    jumlah += 1;
  }
  return { total: sen(total), jumlah, dariUangMuka: sen(um), tunaiBank: sen(total - um) };
}

export type FakturRingkas = { total: number; sisa: number };

export function ringkasFaktur(rows: FakturRingkas[]): { jumlah: number; total: number; sisa: number; lunas: number } {
  let total = 0;
  let sisa = 0;
  let lunas = 0;
  for (const r of rows) {
    total += r.total;
    sisa += r.sisa;
    if (r.sisa <= 0) lunas += 1;
  }
  return { jumlah: rows.length, total: sen(total), sisa: sen(sisa), lunas };
}

/** Query string yang dapat dibagikan (halaman membaca filter yang sama dari URL). */
export function queryFilterHutang(f: Pick<FilterHutang, "tampilan" | "dari" | "sampai">): string {
  return new URLSearchParams({ tampil: "1", tampilan: f.tampilan, dari: f.dari, sampai: f.sampai }).toString();
}
