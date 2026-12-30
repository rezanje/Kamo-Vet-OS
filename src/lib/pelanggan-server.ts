import type { createClient } from "@/lib/supabase/server";
import { BATAS_HASIL_PELANGGAN, filterCariPelanggan, type PelangganDasar } from "@/lib/pelanggan-cari";
import { isCompletedSale } from "@/lib/sale-payment-reporting";
import type { CustRow } from "@/app/kasir/KasirClient";
import type { Cust } from "@/app/(app)/pos/transaksi/PosClient";
import { bacaStatusLoyalti } from "@/lib/grooming-loyalti-server";
import { chipRingkasLoyalti } from "@/lib/grooming-loyalti-klinik";
import type { ChipLoyalti } from "@/lib/grooming-loyalti";

type Db = Awaited<ReturnType<typeof createClient>>;
type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

export class PelangganGagalDimuat extends Error {}

/**
 * Kolom penanda sembunyi belum ada di database (migrasi 20261107020000 belum
 * dipasang). Kode boleh rilis lebih dulu: pencarian tetap jalan seperti dulu.
 */
const kolomSembunyiBelumAda = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42703" || error.code === "PGRST204" || /hidden_at/.test(error.message ?? ""));

/** Pesan untuk kasir saat pelanggan terpilih ternyata sudah disembunyikan Owner/Admin. */
export const PESAN_PELANGGAN_DISEMBUNYIKAN =
  "Pelanggan ini sudah disembunyikan Owner/Admin dan tidak bisa dipakai untuk transaksi baru. Pilih pelanggan lain.";

/** true bila kartu pelanggan disembunyikan dari transaksi baru. */
export async function pelangganDisembunyikan(supabase: Db, id: string | null | undefined): Promise<boolean> {
  if (!id) return false;
  const { data, error } = await supabase.from("customers").select("hidden_at").eq("id", id).maybeSingle();
  if (error) {
    if (kolomSembunyiBelumAda(error)) return false;
    throw new PelangganGagalDimuat("Data pelanggan gagal dimuat. Coba lagi.");
  }
  return !!(data as { hidden_at?: string | null } | null)?.hidden_at;
}

/**
 * Beberapa pelanggan yang cocok dengan ketikan (nama / no. HP), urut nama.
 * Kartu yang disembunyikan Owner/Admin (mis. "CS Kamo Pusat") tidak ikut muncul.
 */
export async function cariPelangganDb(supabase: Db, kueri: string, limit = BATAS_HASIL_PELANGGAN): Promise<PelangganDasar[]> {
  const filter = filterCariPelanggan(kueri);
  if (!filter) return [];
  const batas = Math.max(1, Math.min(limit, 50));
  const cari = (tanpaTersembunyi: boolean) => {
    let q = supabase.from("customers").select("id, name, phone").or(filter);
    if (tanpaTersembunyi) q = q.is("hidden_at", null);
    return q.order("name").order("id").limit(batas);
  };
  let { data, error } = await cari(true);
  if (kolomSembunyiBelumAda(error)) ({ data, error } = await cari(false));
  if (error) throw new PelangganGagalDimuat("Pencarian pelanggan gagal. Coba lagi.");
  return (data ?? []) as PelangganDasar[];
}

export async function muatPelangganDasar(supabase: Db, id: string): Promise<PelangganDasar | null> {
  const { data, error } = await supabase.from("customers").select("id, name, phone").eq("id", id).maybeSingle();
  if (error) throw new PelangganGagalDimuat("Data pelanggan gagal dimuat. Coba lagi.");
  return (data ?? null) as PelangganDasar | null;
}

type Golongan = { nama: string; diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean };

/** Data pelanggan yang dipakai layar kasir petshop untuk satu pelanggan terpilih. */
export async function muatPelangganKasir(supabase: Db, id: string): Promise<CustRow | null> {
  const [cust, sales, invoices] = await Promise.all([
    supabase.from("customers")
      .select("id, name, phone, points, tier, kategori, category_id, review_catatan, customer_categories(nama, diskon_persen, rupiah_per_poin, is_active), customer_review_statuses(nama, warna, nada)")
      .eq("id", id).maybeSingle(),
    // Ringkasan transaksi (petshop + klinik lunas, semua waktu) dihitung hanya untuk
    // pelanggan ini — dulu seluruh tabel penjualan & invoice dibaca tiap kasir dibuka.
    supabase.from("sales").select("total, payment_plan, payments_finalized_at, voided_at").eq("customer_id", id),
    supabase.from("invoices").select("total, visits!inner(customer_id)")
      .eq("visits.customer_id", id).eq("paid_status", "Lunas").is("voided_at", null),
  ]);
  if (cust.error || sales.error || invoices.error) throw new PelangganGagalDimuat("Data pelanggan gagal dimuat. Coba lagi.");
  const c = cust.data as unknown as {
    id: string; name: string; phone: string; points: number; tier: string | null; kategori: string; category_id: string | null;
    review_catatan: string | null;
    customer_categories: Rel<Golongan>; customer_review_statuses: Rel<{ nama: string; warna: string; nada: string }>;
  } | null;
  if (!c) return null;
  let trx = 0, belanja = 0;
  for (const s of (sales.data ?? []).filter(isCompletedSale)) { trx++; belanja += Number(s.total || 0); }
  for (const iv of invoices.data ?? []) { trx++; belanja += Number(iv.total || 0); }
  const gol = one(c.customer_categories);
  return {
    id: c.id, name: c.name, phone: c.phone, points: Number(c.points) || 0, tier: c.tier,
    // Nama golongan dari master; kolom teks lama dipakai kalau belum dipetakan.
    kategori: gol?.nama ?? c.kategori,
    // Golongan nonaktif tidak memberi diskon — sama aturannya dengan server.
    diskonPersen: gol?.is_active ? Number(gol.diskon_persen) : 0,
    rupiahPerPoin: gol?.is_active && gol.rupiah_per_poin != null ? Number(gol.rupiah_per_poin) : undefined,
    golonganId: gol?.is_active ? c.category_id : null,
    trx, belanja,
    ulasan: one(c.customer_review_statuses) ?? null,
    // Catatan internal tim — hanya untuk layar kasir, tidak ikut ke struk.
    catatanInternal: (c.review_catatan ?? "").trim() || null,
  };
}

/** Data pelanggan untuk POS back-office/klinik (golongan + anabul). */
export async function muatPelangganPos(supabase: Db, id: string): Promise<Cust | null> {
  const { data, error } = await supabase.from("customers")
    .select("id, name, phone, points, category_id, customer_categories(nama, diskon_persen, rupiah_per_poin, is_active), pets(id, name, species)")
    .eq("id", id).maybeSingle();
  if (error) throw new PelangganGagalDimuat("Data pelanggan gagal dimuat. Coba lagi.");
  const c = data as unknown as {
    id: string; name: string; phone: string; points: number; category_id: string | null;
    customer_categories: Rel<Golongan>; pets: { id: string; name: string; species: string | null }[] | null;
  } | null;
  if (!c) return null;
  const k = one(c.customer_categories);
  return {
    id: c.id, name: c.name, phone: c.phone, points: Number(c.points) || 0, pets: c.pets ?? [],
    golonganId: k?.is_active ? c.category_id : null,
    golongan: k?.is_active ? { nama: k.nama, diskon_persen: Number(k.diskon_persen), rupiah_per_poin: k.rupiah_per_poin == null ? null : Number(k.rupiah_per_poin) } : null,
  };
}

/**
 * Ringkasan pelanggan untuk form Rekam Medis klinik: data yang sama dengan strip kasir petshop + status Grooming Loyalti
 * (teks ringkas klinik, tanpa kode voucher). Gagal baca apa pun = null: kotaknya tidak tampil, rekam medis tetap bisa diisi.
 */
export async function muatRingkasanPelangganKlinik(supabase: Db, id: string): Promise<{ cust: CustRow; loyalti: ChipLoyalti | null } | null> {
  try {
    const [cust, status] = await Promise.all([muatPelangganKasir(supabase, id), bacaStatusLoyalti(supabase, id)]);
    if (!cust) return null;
    const chip = status.aktif ? chipRingkasLoyalti(status) : null;
    return { cust, loyalti: chip?.tampil ? chip : null };
  } catch {
    return null;
  }
}
