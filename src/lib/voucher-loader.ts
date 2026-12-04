import { readCompleteList } from "./checked-list";
import type { VoucherRow } from "./voucher";

// A valid code after the first PostgREST page must remain usable at checkout.
// Keep the complete, counted read on the display path; posting still resolves
// the submitted code independently and checks the current voucher rules.
//
// Grooming Loyalti: voucher mentah berawalan LYLV- milik SATU pelanggan. Daftar umum (yang dikirim ke layar kasir/klinik)
// TIDAK memuatnya; hanya voucher milik pemilik yang sedang dipilih di layar (`pemilikLoyalti`) yang ikut. Kode semua pelanggan tidak boleh
// pernah dikirim ke satu layar kasir.
export const AWALAN_VOUCHER_LOYALTI = "LYLV-";
const kolomVoucher = "id, code, tipe, nilai, is_active, valid_from, valid_until, max_potongan, min_belanja, boleh_gabung_promo, customer_id, category_id";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadActiveVouchers(supabase: any, opsi: { pemilikLoyalti?: string | null } = {}): Promise<VoucherRow[]> {
  const umum = await readCompleteList<VoucherRow & { id: string }>((from, to) => supabase
    .from("vouchers")
    .select(kolomVoucher, { count: "exact" })
    .eq("is_active", true).not("code", "like", `${AWALAN_VOUCHER_LOYALTI}%`).order("id").range(from, to), "Kode voucher aktif", { maxRows: null });
  if (!opsi.pemilikLoyalti) return umum;
  return [...umum, ...(await loadVoucherLoyaltiPemilik(supabase, opsi.pemilikLoyalti))];
}

/** Voucher mentah loyalti AKTIF milik satu pelanggan saja (tidak pernah milik pelanggan lain). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadVoucherLoyaltiPemilik(supabase: any, customerId: string): Promise<VoucherRow[]> {
  return readCompleteList<VoucherRow & { id: string }>((from, to) => supabase
    .from("vouchers")
    .select(kolomVoucher, { count: "exact" })
    .eq("is_active", true).like("code", `${AWALAN_VOUCHER_LOYALTI}%`).eq("customer_id", customerId).order("id").range(from, to), "Kode voucher loyalti pemilik", { maxRows: null });
}
