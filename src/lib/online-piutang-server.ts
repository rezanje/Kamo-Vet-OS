// Pembaca piutang marketplace (order online belum cair) — SELURUH himpunan, tidak terpotong.
// Bug 15 Des 2026: halaman membaca `sales` dengan satu query tanpa halaman; PostgREST memotong diam-diam di `max_rows` (1.000,
// supabase/config.toml), sehingga "Dana marketplace belum cair" tampil Rp 40.714.619 padahal 2.251 order = Rp 93.265.803, dan daftar
// Pencairan Sekaligus hanya memuat 1.000 order pertama. Di sini dibaca per 500 baris, berurut id (unik), jumlah diverifikasi
// (readCompleteList); gagal = lempar galat, tidak pernah mengembalikan daftar/jumlah sebagian.
import { readCompleteList } from "./checked-list";

type Satu<T> = T | T[] | null;
export type BarisPiutang = {
  id: string; no_struk: string | null; created_at: string; channel: string | null; buyer_name: string | null; external_ref: string | null;
  total: number | string; branch_id: string | null; branches: Satu<{ name: string }>; customers: Satu<{ name: string }>;
};
type Halaman = { data: BarisPiutang[] | null; count?: number | null; error: unknown };
type Pembangun = { select(k: string, o: { count: "exact" }): { eq(k: string, v: string): { is(k: string, v: null): { order(k: string): { range(a: number, b: number): PromiseLike<Halaman> } } } } };

export const SELECT_PIUTANG = "id, no_struk, created_at, channel, buyer_name, external_ref, total, branch_id, branches(name), customers(name)";

/** Semua order marketplace berstatus piutang yang belum dibatalkan, terlama dulu. */
export async function muatPiutangOnline(db: { from(tabel: string): unknown }): Promise<BarisPiutang[]> {
  const rows = await readCompleteList<BarisPiutang>((dari, sampai) =>
    (db.from("sales") as Pembangun).select(SELECT_PIUTANG, { count: "exact" })
      .eq("marketplace_status", "piutang").is("voided_at", null).order("id").range(dari, sampai),
  "Dana marketplace belum cair", { maxRows: null });
  return rows.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1));
}

/** Jumlah rupiah piutang (dibulatkan ke rupiah penuh hanya saat ditampilkan). */
export const jumlahPiutang = (rows: { total: number | string }[]) => rows.reduce((a, r) => a + Number(r.total), 0);
