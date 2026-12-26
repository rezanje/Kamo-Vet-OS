import { readCompleteList } from "./checked-list";
import { RUPIAH_PER_POIN_DEFAULT } from "./poin-aturan";

// Diskon golongan pelanggan (customer_categories.diskon_persen), migrasi 0066.
// Dipakai KLIEN untuk menampilkan dan SERVER sebagai satu-satunya sumber angka
// yang disimpan — kasir tidak boleh bisa mengarang diskon golongan.
//
// Persen sengaja di-cap di sini, bukan hanya di constraint DB: data lama atau
// data yang masuk lewat jalur lain tidak boleh bikin total transaksi negatif.
export function diskonGolongan(subtotal: number, persen: number): number {
  const sub = Number(subtotal);
  const p = Number(persen);
  if (!Number.isFinite(sub) || sub <= 0) return 0;
  if (!Number.isFinite(p) || p <= 0) return 0;
  const capPersen = Math.min(p, 100);
  return Math.min(sub, Math.round((sub * capPersen) / 100));
}

// Poin yang didapat dari satu transaksi. Angkanya dari golongan pelanggan bila golongan itu
// punya aturan sendiri, selain itu persen umum petshop/klinik (lib/poin-aturan).
// Tanpa keduanya: 1000 = perilaku lama.
//
// Angkanya dibulatkan ke bawah: memberi poin untuk belanja yang belum genap
// membuat saldo poin tidak pernah cocok dengan riwayat belanjanya.
export { RUPIAH_PER_POIN_DEFAULT };

export function poinDidapat(total: number, rupiahPerPoin?: number | null): number {
  const t = Number(total);
  if (!Number.isFinite(t) || t <= 0) return 0;
  const per = Number(rupiahPerPoin);
  if (per === Infinity) return 0; // persen umum 0% = tidak memberi poin
  const rate = Number.isFinite(per) && per > 0 ? per : RUPIAH_PER_POIN_DEFAULT;
  // Persen seperti 0,3% jadi pembagi pecahan; tanpa toleransi, hasil pas 3 bisa terbaca 2,9999.
  return Math.floor(t / rate + 1e-6);
}

// ── Pengecualian diskon per produk / kategori produk (migrasi 0082) ─────────
//
// Satu golongan bisa punya diskon berbeda untuk barang tertentu — margin pakan
// tidak sama dengan margin obat. Urutan menang, dari paling khusus:
//
//   1. aturan untuk PRODUK itu
//   2. aturan untuk KATEGORI produknya
//   3. aturan untuk KATEGORI INDUK-nya (kategori bertingkat 2, migrasi 0066)
//   4. diskon dasar golongan (customer_categories.diskon_persen)
//
// Tanpa satu pun pengecualian, hasilnya persis perilaku lama.

export type AturanDiskon = {
  item_id: string | null;
  item_category_id: string | null;
  diskon_persen: number;
};

export type BarangDiskon = {
  item_id: string;
  category_id: string | null;
  parent_category_id: string | null;
};

export function persenUntukBarang(
  aturan: AturanDiskon[],
  barang: BarangDiskon,
  persenDasar: number,
): number {
  const perProduk = aturan.find((a) => a.item_id && a.item_id === barang.item_id);
  if (perProduk) return Number(perProduk.diskon_persen);

  if (barang.category_id) {
    const perKategori = aturan.find((a) => a.item_category_id === barang.category_id);
    if (perKategori) return Number(perKategori.diskon_persen);
  }
  if (barang.parent_category_id) {
    const perInduk = aturan.find((a) => a.item_category_id === barang.parent_category_id);
    if (perInduk) return Number(perInduk.diskon_persen);
  }
  return Number(persenDasar) || 0;
}

// Diskon golongan untuk seluruh keranjang, dihitung PER BARIS.
//
// Dulu dihitung sekali dari subtotal. Begitu tiap barang bisa punya persen
// sendiri, penjumlahan per baris jadi satu-satunya cara yang benar — dan
// pembulatannya pun jadi lebih jujur karena mengikuti nilai tiap baris.
export function diskonGolonganKeranjang(
  baris: { item_id: string; qty: number; harga: number }[],
  aturan: AturanDiskon[],
  persenDasar: number,
  infoBarang: Map<string, BarangDiskon>,
): number {
  return baris.reduce((total, l) => {
    const info = infoBarang.get(l.item_id);
    const persen = info
      ? persenUntukBarang(aturan, info, persenDasar)
      : Number(persenDasar) || 0;
    return total + diskonGolongan((Number(l.qty) || 0) * (Number(l.harga) || 0), persen);
  }, 0);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

// Pengecualian milik satu golongan. Dipakai server (angka yang disimpan) dan
// halaman kasir (angka yang ditampilkan) — keduanya harus baca sumber yang sama.
export async function loadAturanDiskon(
  supabase: AnyClient,
  customerCategoryId: string | null | undefined,
): Promise<AturanDiskon[]> {
  if (!customerCategoryId) return [];
  const rows = await readCompleteList<AturanDiskon & { id: string }>((from, to) => supabase
    .from("category_discounts").select("id,item_id,item_category_id,diskon_persen", { count: "exact" })
    .eq("customer_category_id", customerCategoryId).order("id").range(from, to), "Diskon golongan", { maxRows: null });
  return rows.map(({ item_id, item_category_id, diskon_persen }) => ({ item_id, item_category_id, diskon_persen: Number(diskon_persen) }));
}

// Kategori + kategori induk tiap barang, bahan baku persenUntukBarang().
export async function loadInfoBarang(
  supabase: AnyClient,
  itemIds?: string[],
): Promise<Map<string, BarangDiskon>> {
  let q = supabase.from("items").select("id, category_id, item_categories(parent_id)");
  if (itemIds) {
    if (itemIds.length === 0) return new Map();
    q = q.in("id", itemIds);
  }
  const { data } = await q;

  type Row = {
    id: string; category_id: string | null;
    item_categories: { parent_id: string | null } | { parent_id: string | null }[] | null;
  };
  const map = new Map<string, BarangDiskon>();
  for (const r of (data ?? []) as Row[]) {
    const kat = Array.isArray(r.item_categories) ? r.item_categories[0] : r.item_categories;
    map.set(r.id, {
      item_id: r.id,
      category_id: r.category_id,
      parent_category_id: kat?.parent_id ?? null,
    });
  }
  return map;
}
