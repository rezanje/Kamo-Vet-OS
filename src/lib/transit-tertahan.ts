// Barang transit tertahan (permintaan Aldi, 14 Des 2026): kiriman yang sudah keluar dari gudang asal
// tetapi lebih dari 1 hari belum diterima. Dua jalur memakai gudang Transit:
//  - Pemindahan Barang (stock_transfers, dokumen "Kirim Barang" berstatus Sedang dikirim / Diterima Sebagian);
//  - Permintaan Barang (stock_requests berstatus Dikirim) — pengirim = gudang tujuan permintaan, penerima = cabang peminta.
// Umur dihitung dari jam dokumen dibuat/dikirim (bukan tanggal pembukuan yang bisa dimundurkan).
// Notifikasi cukup di aplikasi: dihitung saat halaman dibuka, tanpa jadwal/pengecekan otomatis.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;
type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

export const TRANSIT_TERTAHAN_PATH = "/pos/pemindahan/transit";
/** Batas tertahan: lebih dari 24 jam sejak dikirim. */
export const BATAS_JAM_TRANSIT = 24;
const BATAS_BARIS = 500;

export type BarangTransit = { nama: string; qty: number | null };
export type TransitTertahan = {
  id: string;
  jenis: "Pemindahan" | "Permintaan";
  nomor: string;
  href: string;
  dikirimPada: string;
  asal: string;
  tujuan: string;
  status: string;
  barang: BarangTransit[];
  /** Umur dalam jam penuh sejak dikirim. */
  jam: number;
};

export function batasWaktuTransit(sekarang: Date = new Date()): string {
  return new Date(sekarang.getTime() - BATAS_JAM_TRANSIT * 3_600_000).toISOString();
}

/** "2 hari 3 jam" — umur kiriman dalam bahasa sehari-hari. */
export function umurTransit(jam: number): string {
  const hari = Math.floor(jam / 24), sisa = jam % 24;
  return sisa ? `${hari} hari ${sisa} jam` : `${hari} hari`;
}

const angka = (v: unknown): number | null => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const namaGudang = (w: { code?: string | null; name?: string | null } | null) => w?.name ?? w?.code ?? "—";

type BarisPemindahan = {
  id: string; no_pemindahan: string; status: string | null; created_at: string;
  from: Rel<{ code: string | null; name: string | null }>; to: Rel<{ code: string | null; name: string | null }>;
  stock_transfer_items: { qty: unknown; items: Rel<{ code: string | null; name: string | null }> }[] | null;
};
type BarisPermintaan = {
  id: string; no_request: string | null; status: string; shipped_at: string | null; created_at: string;
  branches: Rel<{ code: string | null; name: string | null }>; warehouses: Rel<{ code: string | null; name: string | null }>;
  stock_request_items: { nama: string | null; qty_dikirim: unknown; qty_diminta: unknown }[] | null;
};

/**
 * Daftar kiriman transit > 1 hari, paling lama di atas. Galat baca dilempar — pemanggil
 * menampilkan "belum dapat dimuat", bukan daftar kosong.
 */
export async function muatTransitTertahan(db: AnyClient, sekarang: Date = new Date()): Promise<TransitTertahan[]> {
  const batas = batasWaktuTransit(sekarang);
  const [pindah, minta] = await Promise.all([
    db.from("stock_transfers")
      .select("id, no_pemindahan, status, created_at, " +
        "from:warehouses!stock_transfers_from_warehouse_id_fkey(code, name), " +
        "to:warehouses!stock_transfers_to_warehouse_id_fkey(code, name), " +
        "stock_transfer_items(qty, items(code, name))")
      .eq("proses", "Kirim Barang").in("status", ["Sedang dikirim", "Diterima Sebagian"])
      .lt("created_at", batas).order("created_at", { ascending: true }).limit(BATAS_BARIS),
    db.from("stock_requests")
      .select("id, no_request, status, shipped_at, created_at, branches(code, name), " +
        "warehouses!stock_requests_to_warehouse_id_fkey(code, name), stock_request_items(nama, qty_dikirim, qty_diminta)")
      .eq("status", "Dikirim").lt("shipped_at", batas).order("shipped_at", { ascending: true }).limit(BATAS_BARIS),
  ]);
  if (pindah.error || !Array.isArray(pindah.data)) throw new Error(`Pemindahan transit gagal dibaca: ${pindah.error?.message ?? "data kosong"}`);
  if (minta.error || !Array.isArray(minta.data)) throw new Error(`Permintaan transit gagal dibaca: ${minta.error?.message ?? "data kosong"}`);
  const jamSejak = (iso: string) => Math.max(0, Math.floor((sekarang.getTime() - new Date(iso).getTime()) / 3_600_000));

  const daftar: TransitTertahan[] = [
    ...(pindah.data as BarisPemindahan[]).map((r): TransitTertahan => ({
      id: `pindah:${r.id}`, jenis: "Pemindahan", nomor: r.no_pemindahan, href: `/pos/pemindahan/${r.id}`,
      dikirimPada: r.created_at, asal: namaGudang(one(r.from)), tujuan: namaGudang(one(r.to)), status: r.status ?? "Sedang dikirim",
      barang: (r.stock_transfer_items ?? []).map(b => ({ nama: one(b.items)?.name ?? one(b.items)?.code ?? "Barang", qty: angka(b.qty) })),
      jam: jamSejak(r.created_at),
    })),
    ...(minta.data as BarisPermintaan[]).map((r): TransitTertahan => {
      const dikirim = r.shipped_at ?? r.created_at;
      return {
        id: `minta:${r.id}`, jenis: "Permintaan", nomor: r.no_request ?? r.id.slice(0, 8), href: `/pos/permintaan/${r.id}`,
        dikirimPada: dikirim, asal: namaGudang(one(r.warehouses)), tujuan: namaGudang(one(r.branches)), status: r.status,
        barang: (r.stock_request_items ?? []).map(b => ({ nama: b.nama ?? "Barang", qty: angka(b.qty_dikirim) ?? angka(b.qty_diminta) })),
        jam: jamSejak(dikirim),
      };
    }),
  ];
  return daftar.sort((a, b) => b.jam - a.jam || a.nomor.localeCompare(b.nomor));
}
