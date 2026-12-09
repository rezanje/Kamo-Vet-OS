import { createClient } from "@/lib/supabase/server";
import { pesanGalat, type Status } from "@/lib/followup-pipeline";
import type { NaskahLama } from "@/lib/marketing-followup";

// Pembaca server tipis: SEMUA keputusan hak ada di fungsi database (peran, roster petugas, cabang, flag). Halaman hanya menampilkan jawabannya.
type Klien = Awaited<ReturnType<typeof createClient>>;
export type Muat<T> = { ok: true; data: T } | { ok: false; pesan: string; kode: string };

export async function muat<T>(supabase: Klien, fn: string, args: Record<string, unknown> = {}): Promise<Muat<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const kode = /(FU_[A-Z0-9_]+)/.exec(String(error.message ?? ""))?.[1] ?? String(error.code ?? "");
    return { ok: false, pesan: pesanGalat(error), kode };
  }
  return { ok: true, data: data as T };
}

export async function muatStatus(supabase: Klien): Promise<Muat<Status>> { return muat<Status>(supabase, "followup_status"); }

/** Penjaga halaman: tidak berhak / menu masih mati -> pesan jelas (bukan halaman kosong). */
export function pesanAkses(s: Status | null): string | null {
  if (!s || !s.level) return "Halaman ini hanya untuk Owner, Admin Umum, Admin pusat, dan petugas follow-up yang ditunjuk. Minta Owner menambahkan Anda di Pengaturan.";
  if (!s.aktif) return s.level === "owner" || s.level === "admin_umum" ? "Menu Pipeline Follow-up belum dinyalakan. Owner menyalakannya di tab Pengaturan." : "Menu Pipeline Follow-up belum dinyalakan oleh Owner.";
  return null;
}

/** Naskah untuk tombol WhatsApp halaman CRM > Follow up pelanggan yang lama. Gagal apa pun (fungsi belum terpasang, tidak berhak, galat jaringan) = null: halaman memakai teks bawaan lama. */
export async function muatNaskahLama(supabase: Klien): Promise<NaskahLama | null> {
  try {
    const { data, error } = await supabase.rpc("followup_template_lama");
    if (error || !data || typeof data !== "object") return null;
    return data as NaskahLama;
  } catch { return null; }
}
