/**
 * CRM › Pelanggan: saringan periode transaksi (`?dari=YYYY-MM-DD&sampai=YYYY-MM-DD`, tanggal WIB, kedua ujung ikut).
 * Database: `pelanggan_transaksi_periode(p_dari, p_sampai)` (migrasi 20261229100000_pelanggan_transaksi_periode.sql), satu baris per
 * pelanggan yang bertransaksi, dengan aturan hitung yang sama dengan Laporan › Pelanggan Teratas.
 */
import { hariIniWIB } from "./tanggal";

export type Periode = { dari: string; sampai: string };
/** Ringkasan transaksi satu pelanggan di dalam periode. */
export type TransaksiPeriode = { jumlah: number; total: number; terakhir: string };

function tanggalSah(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^2\d{3}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw && raw <= "2100-12-31" ? raw : null;
}

const awalBulan = (tanggal: string) => `${tanggal.slice(0, 8)}01`;

/** Isian bawaan formulir: awal bulan berjalan sampai hari ini. */
export const periodeBawaan = (): Periode => ({ dari: awalBulan(hariIniWIB()), sampai: hariIniWIB() });

/**
 * Baca periode dari alamat; null = saringan mati. Satu tanggal kosong dilengkapi (awal bulan / hari ini),
 * tanggal yang terbalik ditukar.
 */
export function bacaPeriode(rawDari: unknown, rawSampai: unknown): Periode | null {
  const d = tanggalSah(rawDari), s = tanggalSah(rawSampai);
  if (!d && !s) return null;
  const sampai = s ?? hariIniWIB();
  const dari = d ?? awalBulan(sampai);
  return dari <= sampai ? { dari, sampai } : { dari: sampai, sampai: dari };
}

/** Fungsi periode belum terpasang di database (migrasi belum dijalankan). */
export const periodeBelumAktif = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === "PGRST202" || error.code === "42883");
