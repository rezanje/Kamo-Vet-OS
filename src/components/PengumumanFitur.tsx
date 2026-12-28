import { aturanEfektif, bacaAkses } from "@/lib/akses-akun";
import type { AturanTersimpan } from "@/lib/akses";
import { bacaLangkah, bisaMenjalankan, type Pengumuman } from "@/lib/pengumuman";
import { createClient } from "@/lib/supabase/server";
import { PengumumanBanner } from "./PengumumanBanner";

/**
 * Banner fitur baru + pemutar walkthrough. Dibungkus <Suspense> oleh pemanggil supaya halaman tidak menunggu bacaan ini.
 * Peran disaring database; di sini tinggal membuang pengumuman yang halamannya tidak bisa dibuka akun ini.
 * Gagal baca (termasuk fungsi belum terpasang) = tidak ada banner, aplikasi tetap jalan.
 */
export async function PengumumanFitur({ userId, akses }: { userId: string; akses?: { role: string; aturan: AturanTersimpan } }) {
  return <PengumumanBanner userId={userId} daftar={await bacaPengumumanSaya(userId, akses)} />;
}

export async function bacaPengumumanSaya(userId: string, akses?: { role: string; aturan: AturanTersimpan }): Promise<Pengumuman[]> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("pengumuman_fitur_saya");
    if (error || !Array.isArray(data) || data.length === 0) return [];
    const daftar = (data as Pengumuman[]).map(({ id, judul, isi, langkah }) => ({ id, judul, isi, langkah: bacaLangkah(langkah) }));
    let hak = akses;
    if (!hak) {
      const [{ data: profil }, aturan] = await Promise.all([
        supabase.from("profiles").select("role").eq("id", userId).maybeSingle(), bacaAkses(supabase),
      ]);
      if (!profil || aturan.rulesError) return [];
      hak = { role: profil.role, aturan: aturanEfektif(profil.role, aturan) };
    }
    return daftar.filter((p) => bisaMenjalankan(p, hak.role, hak.aturan));
  } catch {
    return [];
  }
}
