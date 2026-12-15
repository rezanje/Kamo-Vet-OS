"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { pesanDbOnline } from "@/lib/online-grup";
import { bukaSesiPencairan, muatPratinjauPencairan } from "@/lib/shopee-pencairan-server";
import type { PratinjauPencairan } from "@/lib/shopee-pencairan-cocok";

const BACK = "/penjualan/online";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

export type HasilPratinjauPencairan = {
  error?: string;
  namaFile?: string; hash?: string; sheet?: string | null; jumlahBaris?: number; dilewati?: number;
  kolomDitemukan?: string[];
  pratinjau?: PratinjauPencairan;
};
export type HasilKonfirmasiPencairan = {
  ok: boolean; error?: string; idempotent?: boolean; reference?: string; message?: string;
  orders?: number; nominal?: number; komisi?: number; danaDikecualikan?: number;
  anomali?: { baris: number; order_ref: string | null; alasan: string }[];
};

/** Pratinjau saja — TIDAK menulis apa pun. */
export async function previewPencairanShopee(formData: FormData): Promise<HasilPratinjauPencairan> {
  try {
    const db = await createClient();
    const sesi = await bukaSesiPencairan(db);
    if (!sesi.ok) return { error: sesi.error };
    const r = await muatPratinjauPencairan(db, formData.get("file"));
    if (r.error || !r.pratinjau || !r.baca) return { error: r.error ?? "Pratinjau gagal.", kolomDitemukan: r.baca?.kolomDitemukan, namaFile: r.namaFile || undefined };
    return { namaFile: r.namaFile, hash: r.hash, sheet: r.baca.sheet, jumlahBaris: r.baca.baris.length, dilewati: r.baca.dilewati, kolomDitemukan: r.baca.kolomDitemukan, pratinjau: r.pratinjau };
  } catch (e) {
    return { error: e instanceof Error && e.message ? e.message : "Pratinjau gagal dimuat. Coba lagi." };
  }
}

/**
 * Catat pencairan satu toko + satu tanggal. Berkas dibaca ULANG di server (baris dan potongan tidak dipercaya dari klien),
 * lalu satu panggilan RPC online_disburse_import (atomik + idempoten lewat hash berkas).
 */
export async function konfirmasiPencairanShopee(formData: FormData): Promise<HasilKonfirmasiPencairan> {
  try {
    const db = await createClient();
    const sesi = await bukaSesiPencairan(db);
    if (!sesi.ok) return { ok: false, error: sesi.error };
    const branchId = String(formData.get("branch_id") ?? "");
    const tanggal = String(formData.get("tanggal") ?? "");
    const accountId = String(formData.get("account_id") ?? "").trim();
    const danaMasuk = Number(String(formData.get("dana_masuk") ?? "").trim());
    if (!UUID.test(branchId)) return { ok: false, error: "Toko tidak dikenali. Muat ulang pratinjau." };
    if (!TANGGAL.test(tanggal)) return { ok: false, error: "Tanggal dana tidak valid." };
    if (accountId && !UUID.test(accountId)) return { ok: false, error: "Rekening tidak valid." };
    if (!Number.isFinite(danaMasuk) || danaMasuk <= 0) return { ok: false, error: "Isi jumlah dana yang masuk di mutasi bank." };

    const r = await muatPratinjauPencairan(db, formData.get("file"));
    if (r.error || !r.pratinjau) return { ok: false, error: r.error ?? "Berkas tidak bisa dibaca." };
    const batch = r.pratinjau.batch.find(b => b.branchId === branchId && b.tanggal === tanggal);
    if (!batch) return { ok: false, error: "Kelompok toko/tanggal ini tidak ada di berkas. Muat ulang pratinjau." };
    if (!batch.bolehKonfirmasi) return { ok: false, error: batch.alasanBlok ?? "Kelompok ini belum bisa dibukukan." };

    const { data, error } = await db.rpc("online_disburse_import", {
      p_marketplace: "Shopee", p_branch: branchId, p_tanggal_masuk: tanggal, p_account_id: accountId || null,
      p_dana_masuk: danaMasuk, p_lines: batch.lines, p_file_name: r.namaFile.slice(0, 200), p_file_hash: r.hash,
    });
    if (error || !data) return { ok: false, error: error?.message ? pesanDbOnline(error.message) : "Hasil belum terkonfirmasi. Periksa daftar order sebelum mencoba lagi." };
    revalidatePath(BACK);
    const d = data as Record<string, unknown>;
    const idem = d.idempotent === true;
    const anomali = Array.isArray(d.anomali) ? (d.anomali as { baris: number; order_ref: string | null; alasan: string }[]) : [];
    return {
      ok: true, idempotent: idem, reference: String(d.reference ?? ""), orders: Number(d.orders ?? 0), nominal: Number(d.nominal ?? 0),
      komisi: Number(d.komisi ?? 0), danaDikecualikan: Number(d.dana_dikecualikan ?? 0), anomali,
      message: idem ? `Berkas ini sudah pernah dicatat untuk toko dan tanggal ini (${d.reference}). Tidak dibukukan dua kali.` : `Pencairan ${d.reference} tercatat.`,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message ? e.message : "Hasil simpan belum dapat dipastikan. Periksa daftar order sebelum mengulang." };
  }
}
