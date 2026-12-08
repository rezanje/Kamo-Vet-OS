"use server";
import { transactionDraftAck } from "@/lib/transaction-draft-ack";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { cekPeriode } from "@/lib/jurnal-guard";
import { hariIniWIB } from "@/lib/tanggal";
import { pesanDariGalat } from "@/lib/penyesuaian-modal";

const BASE = "/pos/penyesuaian";

// Berkas "use server" hanya boleh mengekspor fungsi async — daftar ini dipakai
// di dalam sini saja; labelnya untuk layar ada di halaman formulir.
const ALASAN = ["rusak", "hilang", "kadaluarsa", "temuan", "lainnya"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** Penyesuaian menggeser nilai persediaan — sama kuncinya dengan produksi. */
async function assertBoleh(back: string): Promise<Db> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
  if (!me || !["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role)) {
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent("Hanya owner/admin yang bisa membuat penyesuaian persediaan")}`);
  }
  return supabase;
}

// unit_cost = modal per satuan barang untuk baris yang MENAMBAH stok (yang tampil di layar). Baris kurang tidak membawa modal.
type BarisKiriman = { item_id: string; qty_baru: number; unit_cost?: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type HintModal = { item_id: string; unit_cost: number | null; sumber: string | null };

/**
 * Modal terakhir yang diketahui per barang (isian otomatis kolom "Modal per unit"). Aturan angkanya SATU di database
 * (inventory_adjustment_cost_hints: hanya Owner/Admin/Admin Umum/Finance aktif dengan akses cabang); fungsi ini hanya meneruskan.
 */
export async function ambilModalPenyesuaian(warehouseId: string, itemIds: string[]): Promise<{ hints: HintModal[] } | { error: string }> {
  const ids = Array.isArray(itemIds) ? [...new Set(itemIds.map(String))] : [];
  if (!UUID_RE.test(String(warehouseId)) || ids.length === 0 || ids.length > 200 || ids.some((id) => !UUID_RE.test(id))) {
    return { error: "Permintaan modal tidak valid. Muat ulang halaman." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inventory_adjustment_cost_hints", { p_warehouse_id: warehouseId, p_item_ids: ids });
  if (error) return { error: error.message };
  const hints = ((data ?? []) as { item_id: string; unit_cost: number | string | null; sumber: string | null }[]).map((h) => ({
    item_id: h.item_id,
    unit_cost: h.unit_cost === null || h.unit_cost === undefined ? null : Number(h.unit_cost),
    sumber: h.sumber ?? null,
  }));
  return { hints };
}

export async function simpanPenyesuaian(formData: FormData) {
  const warehouseId = String(formData.get("warehouse_id") ?? "").trim();
  const back = warehouseId ? `${BASE}/baru?wh=${warehouseId}` : `${BASE}/baru`;
  const supabase = await assertBoleh(back);
  const gagal = (msg: string): never =>
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(msg)}`);

  const tanggal = String(formData.get("tanggal") ?? "").trim() || hariIniWIB();
  const alasan = String(formData.get("alasan") ?? "").trim();
  const keterangan = String(formData.get("keterangan") ?? "").trim() || null;

  let baris: BarisKiriman[] = [];
  try { baris = JSON.parse(String(formData.get("baris") ?? "[]")) as BarisKiriman[]; } catch { baris = []; }
  // unit_cost diteruskan apa adanya bila berupa angka (0, negatif atau di luar batas ditolak database dengan pesan modal yang jelas);
  // yang bukan angka ditolak di sini. Tidak ada angka yang diam-diam diganti.
  let modalBukanAngka = false;
  baris = baris
    .map((b): BarisKiriman => {
      const dasar = { item_id: String(b.item_id ?? ""), qty_baru: Number(b.qty_baru) };
      if (b.unit_cost === undefined || b.unit_cost === null) return dasar;
      const modal = typeof b.unit_cost === "number" ? b.unit_cost : NaN;
      if (!Number.isFinite(modal)) { modalBukanAngka = true; return dasar; }
      return { ...dasar, unit_cost: modal };
    })
    .filter((b) => b.item_id && Number.isFinite(b.qty_baru) && b.qty_baru >= 0);
  if (modalBukanAngka) gagal("Modal per unit harus berupa angka (Rupiah per satuan barang). Periksa kolom Modal per unit.");

  if (!warehouseId) gagal("Pilih gudangnya dulu");
  if (!(ALASAN as readonly string[]).includes(alasan)) gagal("Pilih alasan penyesuaiannya");
  if (baris.length === 0) gagal("Isi jumlah baru minimal untuk satu barang");

  const requestKey = String(formData.get("request_key") ?? "").trim();
  if (!requestKey || requestKey.length > 120) gagal("Kunci formulir tidak valid. Muat ulang halaman lalu coba lagi.");

  const pesanPeriode = await cekPeriode(supabase, tanggal);
  if (pesanPeriode) gagal(pesanPeriode);

  // I02: dokumen, mutasi stok, dan jurnal (170001 vs 720010 kurang / 810004 lebih, F1) ditulis dalam SATU transaksi
  // database. Qty sistem dibaca ulang di bawah kunci stok (bukan dari layar), dan
  // kunci permintaan yang sama tidak pernah memposting dua kali.
  const { data, error } = await supabase.rpc("post_inventory_adjustment_atomic", {
    p_request_key: requestKey,
    p_warehouse_id: warehouseId,
    p_tanggal: tanggal,
    p_alasan: alasan,
    p_keterangan: keterangan,
    p_rows: baris,
  });
  const hasil = data as { adjustment_id?: string; no_adj?: string } | null;
  if (error || !hasil?.adjustment_id) gagal(pesanDariGalat(error?.message).pesan);

  revalidatePath(BASE);
  revalidatePath("/pos/stok");
  redirect(`${BASE}/${hasil!.adjustment_id}?success=${encodeURIComponent(`Penyesuaian ${hasil!.no_adj} tersimpan — stok & jurnal sudah menyesuaikan.`)}${transactionDraftAck(formData)}`);
}
