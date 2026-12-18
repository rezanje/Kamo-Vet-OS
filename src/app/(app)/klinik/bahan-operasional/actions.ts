"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  BOM_PATH, BOM_PENGATURAN_PATH, BOM_PERAN, BOM_STATUS_LABEL, KUNCI, TANGGAL, bacaBaris, bacaStatus, isUuid, kodeGalat, pesanGalat, statusKeRpc,
  type BomItemDaftar,
} from "@/lib/bahan-operasional-medis";
import { cariBarangDaftar } from "@/lib/bahan-operasional-medis-server";

export type HasilBom = { ok: true; pesan: string } | { ok: false; error: string; kode: string | null };
const gagal = (error: unknown): HasilBom => {
  const message = typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : String(error ?? "");
  const kode = kodeGalat(message);
  console.error("bahan_ops_medis gagal:", kode ?? message.slice(0, 200));
  return { ok: false, error: pesanGalat(message), kode };
};
const tolak = (error: string): HasilBom => ({ ok: false, error, kode: null });

/** Catat pemakaian: satu RPC atomik (stok FIFO + jurnal). Kiriman ulang dengan kunci sama tidak dobel. */
export async function catatBom(input: { request_key: string; warehouse_id: string; tanggal: string; catatan: string; rows: unknown }): Promise<HasilBom> {
  const catatan = String(input?.catatan ?? "").trim().replace(/\s+/g, " ");
  if (!KUNCI.test(String(input?.request_key ?? "")) || !isUuid(input?.warehouse_id) || !TANGGAL.test(String(input?.tanggal ?? ""))) return tolak("Formulir tidak lengkap. Muat ulang halaman.");
  if (catatan.length > 300) return tolak("Catatan maksimal 300 huruf.");
  const baris = bacaBaris(input.rows);
  if (!baris.ok) return tolak(baris.error);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bahan_ops_medis_catat", {
    p_request_key: input.request_key, p_warehouse_id: input.warehouse_id, p_tanggal: input.tanggal, p_catatan: catatan || null, p_rows: baris.rows,
  });
  if (error) return gagal(error);
  const no = (data as { no_dok?: string } | null)?.no_dok;
  if (!no) throw new Error("Pencatatan belum terkonfirmasi. Periksa riwayat sebelum mengulang.");
  revalidatePath(BOM_PATH);
  return { ok: true, pesan: `Tersimpan: ${no}.` };
}

/** Batal (Owner saja, alasan wajib): stok kembali ke biaya aslinya, jurnal dibalik. */
export async function batalBom(input: { doc_id: string; alasan: string; request_key: string }): Promise<HasilBom> {
  const alasan = String(input?.alasan ?? "").trim();
  if (!isUuid(input?.doc_id) || !KUNCI.test(String(input?.request_key ?? ""))) return tolak("Formulir tidak lengkap. Muat ulang halaman.");
  if (alasan.length < 5 || alasan.length > 300) return tolak("Alasan pembatalan wajib diisi (5-300 huruf).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bahan_ops_medis_batal", { p_doc_id: input.doc_id, p_alasan: alasan, p_request_key: input.request_key });
  if (error) return gagal(error);
  revalidatePath(BOM_PATH);
  return { ok: true, pesan: `Dibatalkan: ${(data as { no_dok?: string } | null)?.no_dok ?? "dokumen"}.` };
}

/** Setelan (Owner): saklar, akun beban, peran, batas mundur tanggal. */
export async function setelBom(input: { aktif: boolean; beban_code: string; peran: string[]; mundur_hari: number }): Promise<HasilBom> {
  const peran = Array.isArray(input?.peran) ? input.peran.filter((p): p is string => (BOM_PERAN as readonly string[]).includes(p)) : [];
  const mundur = Number(input?.mundur_hari);
  if (!Number.isInteger(mundur) || mundur < 0 || mundur > 31) return tolak("Batas mundur tanggal harus 0 sampai 31 hari.");
  const code = String(input?.beban_code ?? "").trim();
  if (code && !/^[0-9A-Za-z.-]{1,20}$/.test(code)) return tolak("Kode akun tidak valid.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("bahan_ops_medis_setel", { p_aktif: !!input.aktif, p_beban_code: code || null, p_peran: peran, p_mundur_hari: mundur });
  if (error) return gagal(error);
  revalidatePath(BOM_PATH);
  return { ok: true, pesan: "Setelan tersimpan." };
}

/** Atur status satu barang (Owner): Tidak / Ya (hanya Bahan Operasional) / Ya (juga boleh di BMHP). Satu RPC; jejak ada di log. */
export async function aturStatusBom(input: { item_id: string; status: string }): Promise<HasilBom> {
  const status = bacaStatus(input?.status);
  if (!isUuid(input?.item_id) || !status) return tolak("Pilih barang dan status.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bahan_ops_medis_item_set", { p_item_id: input.item_id, ...statusKeRpc(status) });
  if (error) return gagal(error);
  revalidatePath(BOM_PATH); revalidatePath(BOM_PENGATURAN_PATH); revalidatePath(`/pos/sku/${input.item_id}`);
  const berubah = (data as { berubah?: boolean } | null)?.berubah;
  return { ok: true, pesan: berubah === false ? `Tidak ada perubahan (sudah "${BOM_STATUS_LABEL[status]}").` : `Tersimpan: "${BOM_STATUS_LABEL[status]}".` };
}

/** Cari barang untuk ditambahkan ke daftar (Owner). Hanya baca; database tetap memeriksa Owner saat menyimpan. */
export async function cariBarangBom(kata: string): Promise<{ ok: true; hasil: BomItemDaftar[] } | { ok: false; error: string }> {
  try { return { ok: true, hasil: await cariBarangDaftar(await createClient(), String(kata ?? "")) }; }
  catch (error) { console.error("cariBarangBom gagal:", error instanceof Error ? error.message : error); return { ok: false, error: "Pencarian gagal. Coba lagi." }; }
}
