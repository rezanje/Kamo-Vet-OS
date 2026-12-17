// Kartu Stok: tampilan baris "Pembatalan Faktur Penjualan" (source `sale-void`).
//
// `stock_moves.source_ref` untuk pembatalan nota berisi id catatan pembatalan (sale_cancellations.id, UUID),
// bukan nomor nota — jadi kartu stok menampilkan UUID panjang dan terbaca seperti data rusak. Di sini id itu
// diterjemahkan ke nomor nota yang dibatalkan (bisa diklik) dan, bila nota dibatalkan karena DIUBAH
// (sale_edits), ke nomor nota penggantinya (-U1). Hanya tampilan: tidak menulis data, tidak menyentuh saldo.
//
// Urutan: baris pembatalan, nota pengganti, dan mutasi lain dari satu transaksi punya `created_at` yang
// sama persis, jadi urutan lama (tanggal, created_at, id) jatuh ke id acak dan pembatalan bisa muncul
// SESUDAH nota penggantinya. `urutkanMutasi` hanya mengurutkan ulang baris yang kembar waktu itu.

import { TARGET } from "@/lib/kartu-stok-tautan";

export const SUMBER_BATAL_NOTA = "sale-void";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POTONG = 100;

export type NotaBatal = {
  /** Nomor nota yang dibatalkan (null bila nota tidak terbaca user ini). */
  noNota: string | null;
  href: string | null;
  /** True bila ada catatan sale_edits untuk pembatalan ini (nota dibatalkan karena diubah). */
  diubah: boolean;
  penggantiNo: string | null;
  penggantiHref: string | null;
};

type Client = { from: (tabel: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

const potong = <T,>(a: T[], n: number): T[][] => {
  const hasil: T[][] = [];
  for (let i = 0; i < a.length; i += n) hasil.push(a.slice(i, i + n));
  return hasil;
};

/** Baca baris `tabel` yang `kolom`-nya salah satu dari `nilai`. Gagal baca = daftar kosong (bukan lempar). */
async function bacaDaftar(supabase: Client, tabel: string, pilih: string, kolom: string, nilai: string[]): Promise<Record<string, unknown>[] | null> {
  if (nilai.length === 0) return [];
  try {
    const hasil = await Promise.all(potong(nilai, POTONG).map(async (bagian) => {
      const { data, error } = await supabase.from(tabel).select(pilih).in(kolom, bagian);
      if (error || !Array.isArray(data)) throw new Error("tidak terbaca");
      return data as Record<string, unknown>[];
    }));
    return hasil.flat();
  } catch {
    return null;
  }
}

/**
 * Id pembatalan (UUID) → info nota. Kunci = source_ref baris `sale-void`. Id yang tidak ketemu / tidak boleh
 * dibaca tidak masuk peta: barisnya tampil seperti sebelumnya.
 */
export async function muatBatalNota(
  supabase: Client,
  baris: { source: string; source_ref: string | null }[],
): Promise<Map<string, NotaBatal>> {
  const hasil = new Map<string, NotaBatal>();
  const ids = [...new Set(
    baris.filter((b) => b.source === SUMBER_BATAL_NOTA && UUID.test((b.source_ref ?? "").trim())).map((b) => (b.source_ref ?? "").trim()),
  )];
  if (ids.length === 0) return hasil;

  const [batal, edit] = await Promise.all([
    bacaDaftar(supabase, "sale_cancellations", "id, sale_id", "id", ids),
    bacaDaftar(supabase, "sale_edits", "cancellation_id, old_sale_id, new_sale_id", "cancellation_id", ids),
  ]);
  if (!batal) return hasil;
  const saleLama = new Map<string, string>(); // id pembatalan -> id nota yang dibatalkan
  for (const r of batal) if (r.id && r.sale_id) saleLama.set(String(r.id), String(r.sale_id));
  const perEdit = new Map<string, { lama: string | null; baru: string | null }>();
  for (const r of edit ?? []) {
    if (!r.cancellation_id) continue;
    perEdit.set(String(r.cancellation_id), { lama: r.old_sale_id ? String(r.old_sale_id) : null, baru: r.new_sale_id ? String(r.new_sale_id) : null });
    if (!saleLama.has(String(r.cancellation_id)) && r.old_sale_id) saleLama.set(String(r.cancellation_id), String(r.old_sale_id));
  }

  const idNota = [...new Set([...saleLama.values(), ...[...perEdit.values()].flatMap((e) => (e.baru ? [e.baru] : []))])];
  const nota = await bacaDaftar(supabase, "sales", "id, no_struk", "id", idNota);
  const noPerId = new Map<string, string>();
  for (const r of nota ?? []) if (r.id && r.no_struk) noPerId.set(String(r.id), String(r.no_struk));
  const href = (id: string | null) => (id && noPerId.has(id) ? TARGET.struk.href({ id }) : null);

  for (const id of ids) {
    const lama = saleLama.get(id) ?? null;
    if (!lama && !perEdit.has(id)) continue;
    const e = perEdit.get(id);
    hasil.set(id, {
      noNota: lama ? noPerId.get(lama) ?? null : null,
      href: href(lama),
      diubah: !!e,
      penggantiNo: e?.baru ? noPerId.get(e.baru) ?? null : null,
      penggantiHref: href(e?.baru ?? null),
    });
  }
  return hasil;
}

/** Keterangan di bawah label "Pembatalan Faktur Penjualan"; null bila pembatalan biasa (bukan karena diubah). */
export function petunjukBatal(n: NotaBatal): string | null {
  if (!n.diubah) return null;
  return n.penggantiNo
    ? `Pembatalan nota karena diubah → digantikan ${n.penggantiNo}`
    : "Pembatalan nota karena diubah";
}

type DenganWaktu = { tanggal: string; created_at?: string | null; source: string };

// Pembatalan memulihkan stok dari nota yang SUDAH tercatat lebih dulu, jadi dalam satu transaksi (waktu sama)
// ia selalu mendahului nota pengganti / mutasi baru. Semua sumber "*-void" masuk golongan ini.
const peringkat = (source: string) => (source.endsWith("-void") ? 0 : 1);

/**
 * Urutan kejadian: tanggal, waktu catat (created_at), lalu — hanya untuk baris yang waktunya kembar —
 * pembatalan sebelum mutasi baru. Selebihnya urutan masukan dipertahankan (sort stabil), jadi urutan id
 * dari database tidak berubah. Hanya mengubah urutan tampil; jumlah baris dan saldo akhir sama.
 */
export function urutkanMutasi<T extends DenganWaktu>(moves: T[]): T[] {
  return [...moves].sort((a, b) => {
    if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? -1 : 1;
    const ca = a.created_at ?? "", cb = b.created_at ?? "";
    if (ca !== cb) return ca < cb ? -1 : 1;
    return peringkat(a.source) - peringkat(b.source);
  });
}
