// Sisi server impor pencairan Shopee: gerbang peran, baca order (tanpa batas 1000 baris), hash berkas, panggil RPC.
// Tanpa "use server": dipakai oleh server action di app/(app)/penjualan/online/pencairan-shopee-actions.ts.
import { createHash } from "node:crypto";
import type { createClient } from "@/lib/supabase/server";
import { readCompleteList } from "@/lib/checked-list";
import { isAdminOnline } from "@/lib/admin-online";
import { hariIniWIB } from "@/lib/tanggal";
import { bacaPencairanShopeeXlsx, type HasilBacaPencairan } from "@/lib/shopee-pencairan";
import { cocokkanPencairan, type PratinjauPencairan, type SaleRef } from "@/lib/shopee-pencairan-cocok";

type Db = Awaited<ReturnType<typeof createClient>>;
const CHUNK = 100;
const SELECT = "id,external_ref,no_struk,total,branch_id,marketplace_status,voided_at,disbursed_at,created_at,branches(name)";
type SaleRow = Omit<SaleRef, "branch_name" | "total"> & { total: number | string; branches: { name: string } | { name: string }[] | null };

const keSaleRef = (r: SaleRow): SaleRef => {
  const b = Array.isArray(r.branches) ? r.branches[0] : r.branches;
  return { id: r.id, external_ref: r.external_ref, no_struk: r.no_struk, total: Number(r.total), branch_id: r.branch_id, branch_name: b?.name ?? "—",
    marketplace_status: r.marketplace_status, voided_at: r.voided_at, disbursed_at: r.disbursed_at, created_at: r.created_at };
};

/** Gerbang sama dengan pencairan yang sudah ada: harus login & aktif; Admin Online ditolak (database juga menolak). */
export async function bukaSesiPencairan(db: Db): Promise<{ ok: true; role: string } | { ok: false; error: string }> {
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { ok: false, error: "Sesi berakhir. Masuk kembali sebelum mengimpor pencairan." };
  const { data: profile } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active) return { ok: false, error: "Akun tidak aktif atau tidak punya akses untuk mencatat pencairan." };
  const role = String(profile.role ?? "");
  if (isAdminOnline(role)) return { ok: false, error: "Peran Admin Online tidak boleh mencatat pencairan. Hubungi Finance atau Owner." };
  return { ok: true, role };
}

/** sha256 hex dari teks (kunci idempotensi potongan > 1000 baris). */
export const hashBerkasTeks = (t: string): string => createHash("sha256").update(t).digest("hex");
export const hashBerkas = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export type PratinjauServer = { error: string | null; baca: HasilBacaPencairan | null; pratinjau: PratinjauPencairan | null; hash: string; namaFile: string };

export async function muatPratinjauPencairan(db: Db, file: unknown): Promise<PratinjauServer> {
  const kosong = (error: string, baca: HasilBacaPencairan | null = null, hash = "", namaFile = ""): PratinjauServer => ({ error, baca, pratinjau: null, hash, namaFile });
  if (!(file instanceof File) || file.size === 0) return kosong("Pilih file Excel (.xlsx) laporan pencairan (Income) dari Shopee.");
  if (!file.name.toLowerCase().endsWith(".xlsx")) return kosong("Format file harus .xlsx.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = hashBerkas(bytes);
  const baca = await bacaPencairanShopeeXlsx(bytes);
  if (baca.error) return kosong(baca.error, baca, hash, file.name);

  const refs = [...new Set(baca.baris.map(b => b.orderNo))];
  const sales: SaleRef[] = [];
  for (let i = 0; i < refs.length; i += CHUNK) {
    const rows = await readCompleteList<SaleRow>((from, to) => db.from("sales").select(SELECT, { count: "exact" })
      .eq("channel", "Shopee").in("external_ref", refs.slice(i, i + CHUNK)).order("id").range(from, to) as never, "Order Shopee di sistem", { maxRows: null });
    sales.push(...rows.map(keSaleRef));
  }
  const piutang = await readCompleteList<SaleRow>((from, to) => db.from("sales").select(SELECT, { count: "exact" })
    .eq("channel", "Shopee").eq("marketplace_status", "piutang").is("voided_at", null).order("id").range(from, to) as never, "Order Shopee belum cair", { maxRows: null });
  const pratinjau = cocokkanPencairan({ baris: baca.baris, sales, belumCair: piutang.map(keSaleRef), hariIni: hariIniWIB() });
  return { error: null, baca, pratinjau, hash, namaFile: file.name };
}
