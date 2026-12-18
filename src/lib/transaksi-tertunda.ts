// Struk setengah jadi di layar TUTUP SHIFT kasir.
//
// Checkout petshop menyimpan kepala struk + baris dulu, baru memanggil database untuk mengeluarkan stok dan
// memfinalkan pembayaran (checkout.ts). Kalau proses terputus di antaranya dan pembersihan otomatis
// (DELETE kepala struk) ikut gagal, tertinggal struk dengan payment_plan terisi tetapi payments_finalized_at
// kosong. Struk itu memblokir tutup shift ("Pembayaran masih diproses") dan tidak bisa difinalkan di hari lain
// (tanggal pengeluaran stok harus hari ini, sale_stock_out_fifo) — jadi kasir buntu.
//
// Pembatalan di sini memakai jalur resmi yang sama dengan pembersihan otomatis checkout: DELETE baris sales oleh
// kasir pemilik. Trigger pos_sale_cancel_pending hanya mengizinkannya untuk struk yang belum final dan
// menolak bila jurnal sudah diposting. Tidak ada stok/jurnal/pembayaran final yang tersentuh.
// Syarat "belum final, milik kasir ini, shift ini, sudah cukup lama" dikunci di WHERE yang sama dengan DELETE
// (bukan dibaca dulu lalu dihapus), jadi checkout yang kebetulan baru selesai tidak ikut terhapus.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

/** Checkout normal selesai dalam hitungan detik; struk lebih muda dari ini mungkin masih berjalan. */
export const BATAS_TERTUNDA_DETIK = 120;

export type TransaksiTertunda = {
  id: string;
  noStruk: string;
  total: number;
  metode: string;
  dibuat: string;
  barang: string[];
  /** Struk ini dibuat kasir yang sedang membuka layar (hanya pemilik nota yang boleh membatalkan; trigger DB menjaga hal yang sama). */
  milikSendiri: boolean;
  bolehDibatalkan: boolean;
};

type BarisTertunda = {
  id: string; cashier_id: string | null; no_struk: string | null; total: number | string | null; metode_bayar: string | null; created_at: string;
  sale_items?: { nama: string | null; qty: number | string | null }[] | null;
};

export async function muatTransaksiTertunda(
  supabase: AnyClient,
  o: { shiftId: string; cashierId: string; sekarang?: Date },
): Promise<TransaksiTertunda[]> {
  const sekarang = o.sekarang ?? new Date();
  const { data, error } = await supabase
    .from("sales")
    .select("id, cashier_id, no_struk, total, metode_bayar, created_at, sale_items(nama, qty)")
    .eq("shift_id", o.shiftId)
    .not("payment_plan", "is", null)
    .is("payments_finalized_at", null)
    .is("voided_at", null)
    .order("created_at", { ascending: true });
  if (error) throw new Error("Transaksi tertunda gagal dimuat. Muat ulang halaman ini.");
  const batas = sekarang.getTime() - BATAS_TERTUNDA_DETIK * 1000;
  return ((data ?? []) as BarisTertunda[]).map((r) => ({
    id: r.id,
    noStruk: r.no_struk ?? "(tanpa nomor)",
    total: Number(r.total) || 0,
    metode: r.metode_bayar ?? "—",
    dibuat: r.created_at,
    barang: (r.sale_items ?? []).map((i) => `${i.nama ?? "Barang"} ×${Number(i.qty) || 0}`),
    milikSendiri: r.cashier_id === o.cashierId,
    bolehDibatalkan: r.cashier_id === o.cashierId && new Date(r.created_at).getTime() <= batas,
  }));
}

export async function batalkanTransaksiTertunda(
  supabase: AnyClient,
  o: { saleId: string; shiftId: string; cashierId: string; sekarang?: Date },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!o.saleId?.trim() || !o.shiftId?.trim() || !o.cashierId?.trim()) return { ok: false, error: "Transaksi tertunda tidak valid. Muat ulang halaman ini." };
  const sekarang = o.sekarang ?? new Date();
  const palingBaru = new Date(sekarang.getTime() - BATAS_TERTUNDA_DETIK * 1000).toISOString();
  const { data, error } = await supabase
    .from("sales")
    .delete()
    .eq("id", o.saleId)
    .eq("shift_id", o.shiftId)
    .eq("cashier_id", o.cashierId)
    .not("payment_plan", "is", null)
    .is("payments_finalized_at", null)
    .lte("created_at", palingBaru)
    .select("id");
  if (error) return { ok: false, error: error.message || "Transaksi tertunda gagal dibatalkan." };
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: false, error: "Transaksi ini tidak dapat dibatalkan: sudah selesai, bukan milik shift Anda, atau baru dibuat (tunggu 2 menit lalu muat ulang)." };
  }
  return { ok: true };
}
