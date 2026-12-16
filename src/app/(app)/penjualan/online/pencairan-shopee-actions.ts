"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { pesanDbOnline } from "@/lib/online-grup";
import { bukaSesiPencairan, hashBerkasTeks, muatPratinjauPencairan } from "@/lib/shopee-pencairan-server";
import { bagiBatchRpc, type PratinjauPencairan } from "@/lib/shopee-pencairan-cocok";

const BACK = "/penjualan/online";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

export type HasilPratinjauPencairan = {
  error?: string;
  namaFile?: string; hash?: string; sheet?: string | null; jumlahBaris?: number; dilewati?: number; barisSkuDiabaikan?: number;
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
    return { namaFile: r.namaFile, hash: r.hash, sheet: r.baca.sheet, jumlahBaris: r.baca.baris.length, dilewati: r.baca.dilewati, barisSkuDiabaikan: r.baca.barisSkuDiabaikan, kolomDitemukan: r.baca.kolomDitemukan, pratinjau: r.pratinjau };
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

    // Database menolak > 1000 baris per panggilan: kelompok besar dipecah deterministik (urut nomor pesanan), kunci idempotensi per potongan
    // = sha256(hash:i/n). Satu potongan memakai hash berkas apa adanya. Ulang setelah gagal di tengah aman: potongan yang sudah masuk dikembalikan idempoten.
    const potongan = bagiBatchRpc(batch.lines, r.hash, hashBerkasTeks);
    if (potongan.length > 1 && Math.abs(danaMasuk - batch.danaBank) > 0.005) {
      return { ok: false, error: `Dana masuk di bank (Rp ${Math.round(danaMasuk).toLocaleString("id-ID")}) tidak sama dengan jumlah dana di berkas (Rp ${Math.round(batch.danaBank).toLocaleString("id-ID")}). Pencairan tidak dibukukan.` };
    }
    const refs: string[] = [];
    let idemSemua = true, orders = 0, nominal = 0, komisi = 0, danaDikecualikan = 0;
    const anomali: NonNullable<HasilKonfirmasiPencairan["anomali"]> = [];
    for (const p of potongan) {
      const { data, error } = await db.rpc("online_disburse_import", {
        p_marketplace: "Shopee", p_branch: branchId, p_tanggal_masuk: tanggal, p_account_id: accountId || null,
        p_dana_masuk: potongan.length === 1 ? danaMasuk : p.danaMasuk, p_lines: p.lines, p_file_name: r.namaFile.slice(0, 200), p_file_hash: p.hash,
      });
      if (error || !data) {
        const dasar = error?.message ? pesanDbOnline(error.message) : "Hasil belum terkonfirmasi. Periksa daftar order sebelum mencoba lagi.";
        const sudah = refs.length ? ` Bagian ${p.ke}/${p.dari} gagal; ${refs.length} bagian sebelumnya SUDAH tercatat (${refs.join(", ")}). Ulangi dengan berkas yang sama: bagian yang sudah tercatat tidak dibukukan dua kali.` : "";
        if (refs.length) revalidatePath(BACK);
        return { ok: false, error: dasar + sudah };
      }
      const d = data as Record<string, unknown>;
      if (d.idempotent !== true) idemSemua = false;
      refs.push(String(d.reference ?? ""));
      orders += Number(d.orders ?? 0); nominal += Number(d.nominal ?? 0); komisi += Number(d.komisi ?? 0); danaDikecualikan += Number(d.dana_dikecualikan ?? 0);
      if (Array.isArray(d.anomali)) anomali.push(...(d.anomali as NonNullable<HasilKonfirmasiPencairan["anomali"]>));
    }
    revalidatePath(BACK);
    const reference = refs.join(", ");
    return {
      ok: true, idempotent: idemSemua, reference, orders, nominal, komisi, danaDikecualikan, anomali,
      message: idemSemua ? `Berkas ini sudah pernah dicatat untuk toko dan tanggal ini (${reference}). Tidak dibukukan dua kali.` : `Pencairan ${reference} tercatat${potongan.length > 1 ? ` (${potongan.length} bagian, maksimal 1000 baris per bagian)` : ""}.`,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message ? e.message : "Hasil simpan belum dapat dipastikan. Periksa daftar order sebelum mengulang." };
  }
}
