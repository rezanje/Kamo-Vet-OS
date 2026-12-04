import type { SupabaseClient } from "@supabase/supabase-js";
import { calonPetugas, type CalonPetugas, type PetugasInfo } from "@/lib/opname-petugas";
import { PetugasPanelView } from "@/components/PetugasPanelView";
import { aturWajibPetugas, cabutPetugas, tugaskanPetugas } from "@/app/(app)/pos/opname/petugas-actions";

// Panel petugas untuk halaman detail SO. Dibuat SINKRON (data dimuat halaman lewat muatPanelPetugas) supaya halaman tetap bisa dirender statis oleh uji.
// Data tidak terbaca (database lama / tanpa hak): info null -> panel tidak tampil; layar lama tetap utuh.
export type DataPanel = { calon: CalonPetugas[]; kategori: { id: string; name: string }[] };

/** Calon petugas dan kategori untuk formulir tambah. Hanya dimuat bila akun boleh mengatur dan SO masih Terbuka (selain itu tidak diperlukan). */
export async function muatPanelPetugas(db: Pick<SupabaseClient, "rpc" | "from">, info: PetugasInfo | null, warehouseId: string, terbuka: boolean): Promise<DataPanel> {
  if (!info || !info.boleh_atur || !terbuka) return { calon: [], kategori: [] };
  const calon = await calonPetugas(db, warehouseId);
  let kategori: { id: string; name: string }[] = [];
  try {
    const { data } = await db.from("item_categories").select("id,name").order("name").limit(500);
    kategori = (data ?? []) as { id: string; name: string }[];
  } catch { kategori = []; }
  return { calon, kategori };
}

export function PetugasPanel({
  orderId, terbuka, kembali, info, calon, kategori, nomor,
}: { orderId: string; terbuka: boolean; kembali: "pos" | "kasir"; info: PetugasInfo | null } & DataPanel & { nomor?: string }) {
  if (!info) return null;
  return <PetugasPanelView info={info} orderId={orderId} terbuka={terbuka} kembali={kembali} calon={calon} kategori={kategori}
    tugaskan={tugaskanPetugas} cabut={cabutPetugas} atur={aturWajibPetugas} nomor={nomor} />;
}
