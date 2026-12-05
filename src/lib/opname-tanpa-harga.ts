/**
 * SO-KURANG-TANPA-HPP (Mba Anisa 5 Des 2026: "Lolos untuk proses hasil stok opname ya untuk saat ini" + "tetap ada notifikasi").
 * Barang selisih KURANG dengan HPP 0 tidak lagi menolak posting SO: stok tetap berkurang, nilai barang itu Rp 0 (tanpa jurnal) dan barangnya DICATAT di kuitansi posting
 * (receipt.shortage_unpriced). Fungsi database read_opname_tanpa_harga(order) mengembalikan catatan itu; berkas ini memvalidasi bentuknya dan menyusun teks banner
 * yang tetap tampil di layar hasil SO (kasir dan kantor; hanya nama, jumlah, gudang; tanpa nilai uang) sampai Finance mengisi HPP.
 */
export type BarisTanpaHarga = { item_id: string; name: string; qty: number; unit: string; gudang: string };
export type TanpaHargaSO = { no_hasil: string; gudang: string; kurang: BarisTanpaHarga[]; lebih: BarisTanpaHarga[] };

const num = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };

function bacaDaftar(v: unknown, gudang: string): BarisTanpaHarga[] | null {
  if (!Array.isArray(v)) return null;
  const out: BarisTanpaHarga[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") return null;
    const r = x as Record<string, unknown>, qty = num(r.qty);
    if (typeof r.name !== "string" || !r.name || qty === null || qty <= 0) return null;
    out.push({ item_id: typeof r.item_id === "string" ? r.item_id : "", name: r.name, qty, unit: typeof r.unit === "string" ? r.unit : "", gudang: typeof r.gudang === "string" && r.gudang ? r.gudang : gudang });
  }
  return out;
}

/** null = tidak ada catatan / bentuk tidak sah (banner tidak tampil; layar hasil tidak jatuh). */
export function bacaTanpaHarga(raw: unknown): TanpaHargaSO | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.versi !== 1 || typeof r.gudang !== "string") return null;
  const kurang = bacaDaftar(r.kurang, r.gudang), lebih = bacaDaftar(r.lebih, r.gudang);
  if (!kurang || !lebih) return null;
  return { no_hasil: typeof r.no_hasil === "string" ? r.no_hasil : "", gudang: r.gudang, kurang, lebih };
}

export const JUDUL_BANNER_KURANG = "Barang kurang tanpa harga modal (nilai Rp 0)";
export const qtyBanner = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
