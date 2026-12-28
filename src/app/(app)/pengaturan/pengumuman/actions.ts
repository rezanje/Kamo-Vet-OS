"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertMasterAdmin } from "@/lib/master-guard";
import { periksaPengumuman } from "@/lib/pengumuman";

const BACK = "/pengaturan/pengumuman";
export type SimpanPengumumanState = { salah: string } | null;

function pesanGalat(e: { message?: string | null }): string {
  const m = /\bPENGUMUMAN_[A-Z_]+:\s*([^\n]+)/.exec(String(e.message ?? ""));
  return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : "Pengumuman gagal disimpan. Coba lagi.";
}

/** Salah isi dikembalikan sebagai pesan (bukan pindah halaman) supaya langkah yang sudah diketik tidak hilang. */
export async function simpanPengumuman(_lama: SimpanPengumumanState, formData: FormData): Promise<SimpanPengumumanState> {
  const supabase = await assertMasterAdmin(BACK, "pengumuman fitur");
  const hasil = periksaPengumuman({
    judul: String(formData.get("judul") ?? ""), isi: String(formData.get("isi") ?? ""),
    peran: formData.getAll("peran").map(String), langkah: String(formData.get("langkah") ?? ""), aktif: formData.get("aktif") === "1",
  });
  if ("salah" in hasil) return hasil;
  const { judul, isi, peran, langkah, aktif } = hasil.data;
  const { data: id, error } = await supabase.rpc("simpan_pengumuman_fitur", {
    p_id: String(formData.get("id") ?? "") || null, p_judul: judul, p_isi: isi, p_peran: peran, p_langkah: langkah, p_aktif: aktif,
  });
  if (error) return { salah: pesanGalat(error) };
  revalidatePath(BACK);
  redirect(`${BACK}?success=${aktif ? "tampil" : "simpan"}&tersimpan=${id}`);
}
