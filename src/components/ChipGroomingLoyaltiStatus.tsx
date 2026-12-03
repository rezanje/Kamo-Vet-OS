import { createClient } from "@/lib/supabase/server";
import { bacaStatusLoyalti } from "@/lib/grooming-loyalti-server";
import { chipLoyalti, LOYALTI_NONAKTIF } from "@/lib/grooming-loyalti";
import { ChipGroomingLoyalti } from "./ChipGroomingLoyalti";

/** Chip status kartu loyalti pemilik (server). Mati / gagal baca = tidak tampil apa pun. */
export async function ChipGroomingLoyaltiStatus({ customerId }: { customerId: string }) {
  const supabase = await createClient();
  const s = await bacaStatusLoyalti(supabase, customerId);
  if (!s.aktif) return null;
  const chip = chipLoyalti({ ...LOYALTI_NONAKTIF, aktif: true, ambang: s.ambang, stempel: s.stempel, ke: s.ke, berhak: s.berhak, kartuMulai: s.kartuMulai, kartuBerakhir: s.kartuBerakhir });
  return <ChipGroomingLoyalti chip={chip} testId="chip-grooming-loyalti-klinik" />;
}
