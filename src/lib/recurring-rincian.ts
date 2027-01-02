// Rincian satu transaksi berulang: bulan yang sudah jadi jurnal + bulan yang masih menunggu.
import { bulanSetelah, idRecurringDariRef, periodeTertinggal } from "./recurring";

export type JurnalRincian = {
  id: string; no_jurnal: string | null; tanggal: string; deskripsi: string | null;
  source_ref: string | null; voided_at: string | null; journal_lines: { debit: number }[];
};
export type BarisRincian = {
  periode: string; tanggal: string; nilai: number; keterangan: string | null;
  status: "Tereksekusi" | "Dibatalkan" | "Siap dijalankan" | "Belum Eksekusi" | "Nonaktif";
  jurnal: { id: string; nomor: string } | null;
};

const MAKS_MENUNGGU = 24;

export function susunRincian(
  jadwal: { id: string; day_of_month: number; max_occurrences: number | null; last_posted: string | null; is_active: boolean; nilai: number },
  jurnal: JurnalRincian[], semuaId: string[], now: Date,
): { sudah: BarisRincian[]; menunggu: BarisRincian[] } {
  const sudah = jurnal
    .filter((j) => idRecurringDariRef(j.source_ref ?? "", semuaId) === jadwal.id)
    .map((j): BarisRincian => ({
      periode: j.source_ref!.slice(-7), tanggal: j.tanggal, keterangan: j.deskripsi,
      nilai: j.journal_lines.reduce((a, l) => a + (Number(l.debit) || 0), 0),
      status: j.voided_at ? "Dibatalkan" : "Tereksekusi", jurnal: { id: j.id, nomor: j.no_jurnal?.trim() || "Buka jurnal" },
    }))
    .sort((a, b) => a.periode.localeCompare(b.periode));

  const siap = new Set(periodeTertinggal(jadwal.last_posted, now, jadwal.day_of_month));
  // Tanpa batas: cukup yang sudah jatuh tempo dan satu bulan sesudahnya.
  const sisa = jadwal.max_occurrences === null ? siap.size + 1 : Math.max(0, jadwal.max_occurrences - sudah.length);
  const menunggu: BarisRincian[] = [];
  let periode = jadwal.last_posted ? bulanSetelah(jadwal.last_posted)
    : new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 7);
  while (menunggu.length < Math.min(sisa, MAKS_MENUNGGU)) {
    menunggu.push({
      periode, tanggal: `${periode}-${String(jadwal.day_of_month).padStart(2, "0")}`, nilai: jadwal.nilai, keterangan: null,
      status: !jadwal.is_active ? "Nonaktif" : siap.has(periode) ? "Siap dijalankan" : "Belum Eksekusi", jurnal: null,
    });
    periode = bulanSetelah(periode);
  }
  return { sudah, menunggu };
}
