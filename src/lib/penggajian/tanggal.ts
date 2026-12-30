// Tanggal kalender murni ("YYYY-MM-DD") tanpa zona waktu.
const hariKe = (t: string) => Math.round(Date.parse(`${t}T00:00:00Z`) / 86_400_000);
const dariHari = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);

export const tanggalSah = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && dariHari(hariKe(v)) === v;
export const periodeSah = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
/** 0 = Minggu … 6 = Sabtu */
export const hariMinggu = (t: string) => new Date(`${t}T00:00:00Z`).getUTCDay();
export const geser = (t: string, n: number) => dariHari(hariKe(t) + n);
/** Jumlah hari dari a ke b, kedua ujung dihitung. */
export const jumlahHari = (a: string, b: string) => hariKe(b) - hariKe(a) + 1;
export const deretHari = (a: string, b: string) => Array.from({ length: Math.max(0, jumlahHari(a, b)) }, (_, i) => geser(a, i));

export function geserPeriode(periode: string, n: number): string {
  const [y, m] = periode.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
/** Rentang slip bulan X: mulai 1 = bulan kalender; mulai n = n bulan lalu s/d n-1 bulan ini. */
export function rentangSlip(periode: string, mulai: number): { awal: string; akhir: string } {
  if (mulai <= 1) return { awal: `${periode}-01`, akhir: geser(`${geserPeriode(periode, 1)}-01`, -1) };
  const dd = String(mulai).padStart(2, "0");
  return { awal: `${geserPeriode(periode, -1)}-${dd}`, akhir: geser(`${periode}-${dd}`, -1) };
}
/** Bulan penuh yang sudah dilewati (tanggal ikut dihitung). */
export function bulanPenuh(mulai: string, sampai: string): number {
  const [y1, m1, d1] = mulai.split("-").map(Number);
  const [y2, m2, d2] = sampai.split("-").map(Number);
  // Masuk tanggal 31 dan bulan tujuan lebih pendek: akhir bulan dianggap genap sebulan.
  const akhirBulan = new Date(Date.UTC(y2, m2, 0)).getUTCDate();
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < Math.min(d1, akhirBulan) ? 1 : 0));
}
/** Selisih bulan kalender tanpa melihat tanggal. */
export function selisihBulan(mulai: string, sampai: string): number {
  const [y1, m1] = mulai.split("-").map(Number);
  const [y2, m2] = sampai.split("-").map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1));
}
