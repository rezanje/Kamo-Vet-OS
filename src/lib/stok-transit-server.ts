// Pembacaan laporan Stok Transit (RLS pengguna; tanpa migrasi). Semua pembacaan LENGKAP (hitungan pasti, 500/halaman) dan
// gagal tertutup: galat apa pun melempar, tidak pernah mengembalikan daftar terpotong.
import { completeReportQuery } from "./report-query";
import { periksaAksesStok } from "./stok-analisis-server";
import {
  HALAMAN_TRANSIT, hitungPeringatan, PERAN_TRANSIT, STATUS_PEMINDAHAN, STATUS_PERMINTAAN, SUMBER_LAPIS, susunTransit,
  type BarisTransit, type DokPemindahan, type DokPermintaan, type LapisBiaya, type TerimaPemindahan, type TitikTransit,
} from "./stok-transit";
import type { createClient } from "./supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
type Baca = <T>(query: never) => Promise<{ data: T[]; error: null }>;

const GUDANG = "id, code, name, branch_id, branches(id, name)";
const BARANG = "items(id, code, name, unit)";
const SEL_PEMINDAHAN =
  "id, no_pemindahan, tanggal, created_at, status, keterangan, " +
  `from:warehouses!stock_transfers_from_warehouse_id_fkey(${GUDANG}), ` +
  `to:warehouses!stock_transfers_to_warehouse_id_fkey(${GUDANG}), ` +
  "pembuat:profiles!stock_transfers_created_by_fkey(full_name), " +
  `stock_transfer_items(item_id, qty, selected_qty, satuan, faktor, ${BARANG})`;
const SEL_PERMINTAAN =
  "id, no_request, status, shipped_at, created_at, " +
  `sender:warehouses!stock_requests_to_warehouse_id_fkey(${GUDANG}), ` +
  "tujuan:branches!stock_requests_from_branch_id_fkey(id, name), " +
  "pengirim:profiles!stock_requests_shipped_by_fkey(full_name), " +
  `stock_request_items(item_id, nama, satuan, faktor, qty_dikirim, ${BARANG})`;

const KELOMPOK = 100;
const kelompok = <T,>(daftar: T[]): T[][] => {
  const hasil: T[][] = [];
  for (let i = 0; i < daftar.length; i += KELOMPOK) hasil.push(daftar.slice(i, i + KELOMPOK));
  return hasil;
};
const baca = completeReportQuery as unknown as Baca;

/** Pemindahan terbuka: dokumen Kirim Barang yang belum "Diterima Seluruhnya"/"Dibatalkan". */
const bacaPemindahan = (c: Client) => baca<DokPemindahan>(
  c.from("stock_transfers").select(SEL_PEMINDAHAN, { count: "exact" }).eq("proses", "Kirim Barang").in("status", [...STATUS_PEMINDAHAN]) as never);
/** Permintaan yang sudah dikirim lewat gudang transit (yang lama, tanpa gudang transit, stoknya tidak pernah keluar dari pengirim). */
const bacaPermintaan = (c: Client) => baca<DokPermintaan>(
  c.from("stock_requests").select(SEL_PERMINTAAN, { count: "exact" }).eq("status", STATUS_PERMINTAAN).not("transit_warehouse_id", "is", null) as never);

export async function periksaAksesTransit(client: Client): Promise<boolean> {
  const akses = await periksaAksesStok(client, HALAMAN_TRANSIT);
  return akses.ok && !!akses.role && (PERAN_TRANSIT as readonly string[]).includes(akses.role);
}

export async function muatTransit(client: Client, sekarang: Date = new Date()): Promise<BarisTransit[]> {
  const [pemindahan, permintaan] = await Promise.all([bacaPemindahan(client), bacaPermintaan(client)]);
  const dokumenPemindahan = pemindahan.data;
  const dokumenPermintaan = permintaan.data;

  const terima: TerimaPemindahan[] = [];
  for (const ids of kelompok(dokumenPemindahan.map((d) => d.id))) {
    const { data } = await baca<TerimaPemindahan>(
      client.from("stock_transfers").select("id, source_transfer_id, stock_transfer_items(item_id, qty)", { count: "exact" }).in("source_transfer_id", ids) as never);
    terima.push(...data);
  }

  // Lapis biaya yang dibawa barang saat keluar dari gudang asal (tercatat di gudang TRANSIT, sumber transfer/kirim-permintaan).
  let lapis: LapisBiaya[] = [];
  const acuan = [
    ...dokumenPemindahan.map((d) => ({ sumber: SUMBER_LAPIS.pemindahan, ref: d.no_pemindahan })),
    ...dokumenPermintaan.map((r) => ({ sumber: SUMBER_LAPIS.permintaan, ref: r.no_request.slice(0, 40) })),
  ];
  if (acuan.length > 0) {
    const { data: transit } = await baca<{ id: string }>(client.from("warehouses").select("id", { count: "exact" }).eq("type", "TRANSIT") as never);
    const gudangTransit = transit.map((w) => w.id);
    if (gudangTransit.length > 0) {
      for (const sumber of Object.values(SUMBER_LAPIS)) {
        const refs = acuan.filter((a) => a.sumber === sumber).map((a) => a.ref);
        for (const ids of kelompok(refs)) {
          const { data } = await baca<LapisBiaya>(
            client.from("stock_layers").select("id, item_id, source, source_ref, qty_in, unit_cost", { count: "exact" })
              .in("warehouse_id", gudangTransit).eq("source", sumber).in("source_ref", ids) as never);
          lapis = lapis.concat(data);
        }
      }
    }
  }
  return susunTransit({ pemindahan: dokumenPemindahan, terima, permintaan: dokumenPermintaan, lapis }, sekarang);
}

/** Pilihan cabang untuk filter asal/tujuan (kecil; dibaca langsung). */
export async function muatCabangTransit(client: Client): Promise<{ id: string; name: string }[]> {
  const { data, error } = await client.from("branches").select("id, name").order("name");
  if (error) throw new Error("Daftar cabang belum dapat dimuat.");
  return (data ?? []) as { id: string; name: string }[];
}

// ---- notifikasi di aplikasi ----
async function muatTitik(client: Client): Promise<TitikTransit[]> {
  const [a, b] = await Promise.all([
    baca<{ id: string; created_at: string }>(
      client.from("stock_transfers").select("id, created_at", { count: "exact" }).eq("proses", "Kirim Barang").in("status", [...STATUS_PEMINDAHAN]) as never),
    baca<{ id: string; shipped_at: string | null; created_at: string }>(
      client.from("stock_requests").select("id, shipped_at, created_at", { count: "exact" }).eq("status", STATUS_PERMINTAAN).not("transit_warehouse_id", "is", null) as never),
  ]);
  return [
    ...a.data.map((r) => ({ jenis: "pemindahan" as const, dikirimPada: r.created_at })),
    ...b.data.map((r) => ({ jenis: "permintaan" as const, dikirimPada: r.shipped_at ?? r.created_at })),
  ];
}

export type PeringatanTransit = { lebih1: number; lebih3: number; pemindahan: number; permintaan: number };

/**
 * Banner kecil di daftar Pemindahan/Permintaan. null = tidak ditampilkan: peran/sub-menu tidak boleh membuka laporan,
 * tidak ada kiriman lama, atau pembacaan gagal (banner tidak pernah menjatuhkan halaman daftar). Cakupan cabang
 * mengikuti RLS pengguna: akun terbatas hanya menghitung dokumen gudang/cabangnya sendiri.
 */
export async function muatPeringatanTransit(client: Client, sekarang: Date = new Date()): Promise<PeringatanTransit | null> {
  try {
    // Pra-periksa murah: akun kasir/dokter (mayoritas) tidak perlu membaca Akses Grup dan kebijakan sub-menu sama sekali.
    const { data: { user } } = await client.auth.getUser();
    if (!user) return null;
    const { data: profil } = await client.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!profil?.role || !(PERAN_TRANSIT as readonly string[]).includes(profil.role)) return null;
    if (!(await periksaAksesTransit(client))) return null;
    const hasil = hitungPeringatan(await muatTitik(client), sekarang);
    return hasil.lebih1 > 0 ? hasil : null;
  } catch { return null; }
}
