// Pembaca ringkasan Penjualan Online untuk SELURUH himpunan hasil saringan (bukan hanya 200 baris yang tampil).
// Satu jalur baca: sales + sale_items (+ kode barang) per 500 order, ber-urut id, jumlah diverifikasi (readCompleteList);
// tidak pernah mengembalikan total sebagian. RLS tetap berlaku (cabang/peran) karena memakai klien sesi pengguna.
// Terukur di Production (RLS peran OWNER/ADMIN/FINANCE): ±0,1–0,2 dtk per 500 order, jauh di bawah batas 8 dtk.
import { readCompleteList } from "./checked-list";
import { batasWaktuSaringan, ringkasJual, type BarisJual, type PesananJual, type RingkasanJual, type SaringanOnline } from "./online-ringkasan";

type Satu<T> = T | T[] | null;
type BarisItem = { item_id: string | null; nama: string | null; satuan: string | null; qty: number | string; harga: number | string; items: Satu<{ code: string | null }> };
export type BarisOrderOnline = { id: string; total: number | string; sale_items: BarisItem[] | null };

type Penyaring = {
  eq(k: string, v: unknown): Penyaring; is(k: string, v: null): Penyaring; not(k: string, op: string, v: null): Penyaring;
  gte(k: string, v: string): Penyaring; lt(k: string, v: string): Penyaring;
};

/** Saringan yang SAMA dipakai daftar, ringkasan, hitungan void, dan unduhan. `void` memilih order batal (true) atau aktif (false). */
export function terapkanSaringanOnline<T>(q: T, s: SaringanOnline, batal: boolean): T {
  let x = (q as unknown as Penyaring).not("channel", "is", null);
  x = batal ? x.not("voided_at", "is", null) : x.is("voided_at", null);
  const { gte, lt } = batasWaktuSaringan(s);
  if (gte) x = x.gte("created_at", gte);
  if (lt) x = x.lt("created_at", lt);
  if (s.channel) x = x.eq("channel", s.channel);
  if (s.status === "lunas") x = x.is("marketplace_status", null);
  else if (s.status) x = x.eq("marketplace_status", s.status);
  return x as unknown as T;
}

type Klien = { from(tabel: string): unknown };

export function keBarisJual(r: BarisOrderOnline): PesananJual {
  return {
    id: r.id, total: Number(r.total),
    lines: (r.sale_items ?? []).map((i): BarisJual => {
      const kode = (Array.isArray(i.items) ? i.items[0] : i.items)?.code ?? null;
      return { itemId: i.item_id, kode, nama: i.nama ?? "", satuan: i.satuan, qty: Number(i.qty), harga: Number(i.harga) };
    }),
  };
}

export type RingkasanOnlineMuat = { ringkasan: RingkasanJual; dibatalkan: number };

export async function muatRingkasanOnline(db: Klien, s: SaringanOnline): Promise<RingkasanOnlineMuat> {
  type Builder = { select(k: string, o?: { count?: "exact"; head?: boolean }): unknown };
  const sales = () => db.from("sales") as unknown as Builder;
  const [rows, batal] = await Promise.all([
    readCompleteList<BarisOrderOnline>((from, to) =>
      (terapkanSaringanOnline(sales().select("id, total, sale_items(item_id, nama, satuan, qty, harga, items(code))", { count: "exact" }), s, false) as unknown as {
        order(k: string): { range(a: number, b: number): PromiseLike<{ data: BarisOrderOnline[] | null; count?: number | null; error: unknown }> };
      }).order("id").range(from, to),
    "Ringkasan penjualan online", { maxRows: null }),
    terapkanSaringanOnline(sales().select("id", { count: "exact", head: true }), s, true) as unknown as PromiseLike<{ count: number | null; error: unknown }>,
  ]);
  if (batal.error || typeof batal.count !== "number") throw new Error("Jumlah order dibatalkan belum dapat dimuat. Coba muat ulang.");
  return { ringkasan: ringkasJual(rows.map(keBarisJual)), dibatalkan: batal.count };
}
