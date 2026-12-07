"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const BASE = "/crm/grooming-loyalti/laporan";

/** Tombol Sinkronkan (m3, review 2): mencatat dokumen lunas yang belum tercatat. Membuka laporan TIDAK menulis apa pun; ini satu-satunya jalur tulis dari layar laporan. */
export async function sinkronkanGroomingLoyalti(formData: FormData) {
  const dari = String(formData.get("dari") ?? ""), sampai = String(formData.get("sampai") ?? "");
  const kembali = `${BASE}?dari=${encodeURIComponent(dari)}&sampai=${encodeURIComponent(sampai)}&tampil=1`;
  const supabase = await createClient();
  let tersisa = 1, diproses = 0;
  for (let putaran = 0; putaran < 6 && tersisa > 0; putaran++) {
    const { data, error } = await supabase.rpc("loyalti_grooming_sinkron_massal", { p_maks: 100 });
    if (error || !data) return redirect(`${kembali}&galat=${encodeURIComponent(/LG_AKSES/.test(error?.message ?? "") ? "Hanya Owner, Admin, Admin Umum, dan Finance yang boleh menyinkronkan." : "Sinkron gagal. Coba lagi sebentar.")}`);
    tersisa = Number((data as { pemilik_tersisa?: unknown }).pemilik_tersisa ?? 0) || 0;
    diproses += Number((data as { pemilik_diproses?: unknown }).pemilik_diproses ?? 0) || 0;
  }
  revalidatePath(BASE);
  redirect(`${kembali}&sinkron=${diproses}${tersisa > 0 ? `&sisa=${tersisa}` : ""}`);
}
