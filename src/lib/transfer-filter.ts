// Saringan daftar Transfer Kas. Dikerjakan di database supaya mencari di SEMUA transfer,
// bukan hanya 50 baris yang sedang tampil.

export type SaringanTransfer = { cari: string; kas: string; cabang: string; dari: string; sampai: string };

/** Nilai pilihan cabang untuk transfer yang dicatat tanpa cabang. */
export const CABANG_PUSAT = "pusat";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function tanggalSah(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Nilai dari alamat halaman; yang tidak sah dibuang supaya isian form = saringan yang dipakai. */
export function bacaSaringanTransfer(sp: Record<string, string | string[] | undefined>): SaringanTransfer {
  const teks = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v[0] : v)?.trim() ?? ""; };
  const kas = teks("kas"), cabang = teks("cabang"), dari = teks("dari"), sampai = teks("sampai");
  return {
    cari: teks("cari").slice(0, 100),
    kas: UUID.test(kas) ? kas : "",
    cabang: cabang === CABANG_PUSAT || UUID.test(cabang) ? cabang : "",
    dari: tanggalSah(dari) ? dari : "",
    sampai: tanggalSah(sampai) ? sampai : "",
  };
}

type Kueri = {
  eq(kolom: string, nilai: string): Kueri;
  gte(kolom: string, nilai: string): Kueri;
  lte(kolom: string, nilai: string): Kueri;
  or(syarat: string): Kueri;
};

/** Q dibiarkan bebas: tipe query Supabase terlalu dalam untuk dibatasi langsung (TS2589). */
export function saringTransfer<Q>(kueri: Q, s: SaringanTransfer): Q {
  let q = kueri as unknown as Kueri;
  if (s.dari) q = q.gte("tanggal", s.dari);
  if (s.sampai) q = q.lte("tanggal", s.sampai);
  if (s.kas) q = q.eq("from_account_id", s.kas);
  // Cabang asal ATAU tujuan. Catatan lama (tanpa jurnal tujuan) hanya punya cabang asal.
  if (s.cabang === CABANG_PUSAT) q = q.or("branch_id.is.null,and(to_journal_entry_id.not.is.null,to_branch_id.is.null)");
  else if (s.cabang) q = q.or(`branch_id.eq.${s.cabang},to_branch_id.eq.${s.cabang}`);
  if (s.cari) {
    // Dua lapis: tanda khusus LIKE dulu, lalu tanda kutip untuk nilai `or`.
    const pola = `%${s.cari.replace(/[\\%_]/g, "\\$&")}%`.replace(/[\\"]/g, "\\$&");
    q = q.or(`no_transfer.ilike."${pola}",keterangan.ilike."${pola}"`);
  }
  return q as unknown as Q;
}
