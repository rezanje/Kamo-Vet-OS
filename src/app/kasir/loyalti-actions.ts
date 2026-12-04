"use server";

// Grooming Loyalti V1 untuk layar kasir petshop: (1) status kartu pelanggan (menampilkan KODE voucher aktif agar kasir dapat mengetiknya),
// (2) jumlah potongan yang diwajibkan database untuk kode loyalti pada keranjang ini (satu baris grooming termurah), supaya total di layar SAMA dengan yang ditagih server.
// Keduanya hanya membaca. Gagal / program mati = tidak menampilkan apa pun dan tidak membatasi apa pun (database tetap yang memutuskan saat bayar).
import { createClient } from "@/lib/supabase/server";
import { bacaPotonganKodeLoyalti, bacaStatusLoyalti, STATUS_NONAKTIF, type StatusLoyalti } from "@/lib/grooming-loyalti-server";

export async function statusLoyaltiKasir(customerId: string): Promise<StatusLoyalti> {
  if (typeof customerId !== "string" || customerId.length !== 36) return STATUS_NONAKTIF;
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return STATUS_NONAKTIF;
    return await bacaStatusLoyalti(supabase, customerId);
  } catch { return STATUS_NONAKTIF; }
}

export type BarisKasirLoyalti = { item_id: string | null; qty: number; harga: number; promo: number; item_discount_value?: number | null; item_discount_type?: string | null };

/** Potongan kode loyalti untuk keranjang kasir (cabang dari shift terbuka, BUKAN dari klien). null = bukan kode loyalti / gagal. */
export async function potonganKodeLoyaltiKasir(kode: string, customerId: string, lines: BarisKasirLoyalti[]): Promise<{ potongan: number } | null> {
  if (typeof kode !== "string" || typeof customerId !== "string" || !Array.isArray(lines) || lines.length === 0 || lines.length > 200) return null;
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: shift } = await supabase.from("cashier_shifts").select("branch_id").eq("opened_by", user.id).eq("status", "open").eq("shift_type", "petshop").maybeSingle();
    if (!shift?.branch_id) return null;
    const kl = await bacaPotonganKodeLoyalti(supabase, { kode, customerId, branchId: shift.branch_id as string,
      rows: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), harga: Number(l.harga), promo: Number(l.promo) || 0, item_discount_value: l.item_discount_value ?? null, item_discount_type: l.item_discount_type ?? null })) });
    return kl ? { potongan: kl.potongan } : null;
  } catch { return null; }
}
