"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { HALAMAN_PIPELINE, HASIL_KONTAK, SALURAN, adalahUuid, pesanGalat, type Hasil } from "@/lib/followup-pipeline";

// Semua aksi: validasi bentuk di sini, lalu SELURUH aturan (peran, cabang, STOP, jeda 7 hari, 3 per 30 hari, jam, kontrol) ditegakkan fungsi database.
// Tidak ada yang mengirim WhatsApp: saluran api_wa ditolak database selama pengirim belum aktif.
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const KODE = /^[A-Za-z][A-Za-z0-9_]{0,9}$/;

async function panggil<T = unknown>(fn: string, args: Record<string, unknown>, segarkan = true): Promise<Hasil<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, pesan: pesanGalat(error) };
  if (segarkan) revalidatePath(HALAMAN_PIPELINE, "layout");
  return { ok: true, data: data as T };
}
const tidakLengkap: Hasil<never> = { ok: false, pesan: "Data tidak lengkap. Muat ulang halaman lalu coba lagi." };

export async function buatKasusAksi(i: { segmen: string; cabang: string; maks: number; uji: boolean }): Promise<Hasil> {
  if (!adalahUuid(i?.cabang) || (i.segmen !== "" && !KODE.test(i.segmen)) || !Number.isInteger(i.maks) || i.maks < 1 || i.maks > 2000) return tidakLengkap;
  return panggil("followup_buat_kasus", { p_segmen: i.segmen || null, p_cabang: i.cabang, p_maks: i.maks, p_uji: i.uji === true });
}

export async function tugaskanAksi(i: { kasus: string[]; user: string | null }): Promise<Hasil> {
  if (!Array.isArray(i?.kasus) || i.kasus.length < 1 || i.kasus.length > 200 || !i.kasus.every(adalahUuid) || (i.user !== null && !adalahUuid(i.user))) return tidakLengkap;
  return panggil("followup_tugaskan", { p_kasus: i.kasus, p_user: i.user });
}

export async function ambilAksi(kasus: string): Promise<Hasil> {
  if (!adalahUuid(kasus)) return tidakLengkap;
  return panggil("followup_ambil", { p_kasus: kasus });
}

/** Jejak ringan: petugas menekan Salin naskah / Buka WhatsApp. Tidak mengubah status kasus. */
export async function catatAksiAksi(i: { kasus: string; aksi: "salin_naskah" | "buka_wa" }): Promise<Hasil> {
  if (!adalahUuid(i?.kasus) || (i.aksi !== "salin_naskah" && i.aksi !== "buka_wa")) return tidakLengkap;
  return panggil("followup_catat_aksi", { p_kasus: i.kasus, p_aksi: i.aksi }, false);
}

export async function catatKontakAksi(i: { kasus: string; saluran: string; hasil: string; catatan: string; janji: string; kunci: string; kodeTemplate: string | null }): Promise<Hasil> {
  const h = HASIL_KONTAK.find((x) => x.id === i?.hasil);
  if (!h || !adalahUuid(i.kasus) || !adalahUuid(i.kunci) || !SALURAN.some((s) => s.id === i.saluran) || typeof i.catatan !== "string" || (i.kodeTemplate !== null && !KODE.test(i.kodeTemplate))) return tidakLengkap;
  if (h.id === "janji_datang" && !TGL.test(i.janji)) return { ok: false, pesan: "Isi tanggal janji datang." };
  return panggil("followup_catat_kontak", {
    p_kasus: i.kasus, p_saluran: i.saluran, p_hasil: h.id, p_jenis: h.jenis, p_catatan: i.catatan.trim().slice(0, 500) || null,
    p_janji: h.id === "janji_datang" ? i.janji : null, p_kode_template: i.kodeTemplate, p_request_key: i.kunci,
  });
}

export async function izinSetAksi(i: { customer: string; status: string; sumber: string; catatan: string }): Promise<Hasil> {
  if (!adalahUuid(i?.customer) || !["izin", "stop", "belum_ada"].includes(i.status) || typeof i.sumber !== "string" || typeof i.catatan !== "string") return tidakLengkap;
  return panggil("followup_izin_set", { p_customer: i.customer, p_status: i.status, p_sumber: i.sumber.trim().slice(0, 80), p_catatan: i.catatan.trim().slice(0, 500) || null });
}

export async function cariPelangganAksi(cari: string): Promise<Hasil<{ baris: { id: string; nama: string; hp: string | null; izin: string }[] }>> {
  if (typeof cari !== "string") return tidakLengkap;
  return panggil("followup_cari_pelanggan", { p_cari: cari.trim().slice(0, 60) }, false);
}

export async function templateSimpanAksi(i: { kode: string; teks: string; aktif: boolean }): Promise<Hasil> {
  if (!KODE.test(i?.kode ?? "") || typeof i.teks !== "string" || i.teks.length > 1300 || typeof i.aktif !== "boolean") return tidakLengkap;
  return panggil("followup_template_simpan", { p_kode: i.kode, p_teks: i.teks, p_aktif: i.aktif });
}

export async function templatePratinjauAksi(i: { kode: string; teks: string; cabang: string | null }): Promise<Hasil<{ teks: string; variabel_asing: string[]; ada_stop: boolean; panjang: number }>> {
  if (!KODE.test(i?.kode ?? "") || typeof i.teks !== "string" || i.teks.length > 1300 || (i.cabang !== null && !adalahUuid(i.cabang))) return tidakLengkap;
  return panggil("followup_template_pratinjau", { p_kode: i.kode, p_teks: i.teks, p_cabang: i.cabang }, false);
}

export async function templateRiwayatAksi(kode: string): Promise<Hasil<{ baris: { versi: number; teks: string; aktif: boolean; waktu: string; oleh: string | null }[] }>> {
  if (!KODE.test(kode ?? "")) return tidakLengkap;
  return panggil("followup_template_riwayat_daftar", { p_kode: kode }, false);
}

export async function sinkronDatangAksi(): Promise<Hasil> { return panggil("followup_sinkron_datang", {}); }

export async function setelanAksi(i: { aktif?: boolean; izinWajib?: boolean }): Promise<Hasil> {
  if ((i?.aktif !== undefined && typeof i.aktif !== "boolean") || (i?.izinWajib !== undefined && typeof i.izinWajib !== "boolean")) return tidakLengkap;
  return panggil("followup_atur", { p_aktif: i.aktif ?? null, p_izin_wajib: i.izinWajib ?? null });
}

export async function petugasAturAksi(i: { user: string; aktif: boolean; catatan: string }): Promise<Hasil> {
  if (!adalahUuid(i?.user) || typeof i.aktif !== "boolean" || typeof i.catatan !== "string") return tidakLengkap;
  return panggil("followup_petugas_atur", { p_user: i.user, p_aktif: i.aktif, p_catatan: i.catatan.trim().slice(0, 200) || null });
}

export async function cabangAturAksi(i: { cabang: string; aktif: boolean; kontrol: boolean | null }): Promise<Hasil> {
  if (!adalahUuid(i?.cabang) || typeof i.aktif !== "boolean" || (i.kontrol !== null && typeof i.kontrol !== "boolean")) return tidakLengkap;
  return panggil("followup_cabang_atur", { p_cabang: i.cabang, p_aktif: i.aktif, p_situs: null, p_kontrol: i.kontrol });
}

export async function aturanSetAksi(i: { kunci: string; nilai: number | null; teks: string | null }): Promise<Hasil> {
  if (!/^[a-z0-9_]{2,40}$/.test(i?.kunci ?? "") || (i.nilai !== null && !Number.isFinite(i.nilai)) || (i.teks !== null && (typeof i.teks !== "string" || i.teks.length > 300))) return tidakLengkap;
  return panggil("followup_aturan_set", { p_kunci: i.kunci, p_nilai: i.nilai, p_teks: i.teks });
}
