import type { createClient } from "@/lib/supabase/server";
import type { CabangImpor, RekeningImpor } from "@/lib/transfer-impor";

type Db = Awaited<ReturnType<typeof createClient>>;
export const PERAN_IMPOR_TRANSFER = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"];

/** Semua cabang (aktif dan tidak aktif) untuk membaca/menawarkan kolom Cabang Asal/Tujuan. */
export async function muatCabangImpor(db: Db): Promise<CabangImpor[]> {
  const { data, error } = await db.from("branches").select("id, name, is_active").order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as CabangImpor[];
}

/** Semua rekening kas/bank (aktif dan tidak aktif, supaya pesan salah jelas) beserta nama cabangnya. */
export async function muatRekeningImpor(db: Db): Promise<RekeningImpor[]> {
  const [rek, cab] = await Promise.all([
    db.from("cash_accounts").select("id, nama, jenis, coa_code, no_rekening, branch_id, is_active").order("nama"),
    db.from("branches").select("id, name"),
  ]);
  if (rek.error) throw new Error(rek.error.message);
  const nama = new Map(((cab.data ?? []) as { id: string; name: string }[]).map((b) => [b.id, b.name]));
  return ((rek.data ?? []) as Omit<RekeningImpor, "cabang">[]).map((r) => ({ ...r, cabang: r.branch_id ? nama.get(r.branch_id) ?? null : null }));
}
