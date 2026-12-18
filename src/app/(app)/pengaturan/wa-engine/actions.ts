"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/master-guard";
import { jalankanWaEngine } from "@/lib/wa-engine";

const BACK = "/pengaturan/wa-engine";
const KEYS = [
  "post_grooming_enabled", "post_treatment_enabled", "vaccination_due_enabled",
  "vaccination_overdue_enabled", "lapsed_enabled", "owner_birthday_enabled", "pet_birthday_enabled",
] as const;

export async function simpanWaSettings(formData: FormData) {
  const supabase = await assertRole(BACK, "pengaturan WA", ["OWNER", "ADMIN", "ADMIN_UMUM"]);
  const payload: Record<string, boolean | string> = {
    is_enabled: formData.get("is_enabled") === "on",
    rip_enabled: formData.get("rip_enabled") === "on",
    updated_at: new Date().toISOString(),
  };
  for (const key of KEYS) payload[key] = formData.get(key) === "on";
  const { error } = await supabase.from("wa_engine_settings").upsert({ id: true, ...payload }, { onConflict: "id" });
  if (error) redirect(`${BACK}?error=${encodeURIComponent("Pengaturan WA belum tersimpan")}`);
  revalidatePath(BACK);
  redirect(`${BACK}?success=settings`);
}

export async function jalankanWaManual() {
  // Hanya MENYIAPKAN daftar di Antrian Kirim; tidak ada pesan yang keluar dari tombol ini.
  const supabase = await assertRole(BACK, "penyiapan daftar WA", ["OWNER", "ADMIN", "ADMIN_UMUM"]);
  let hasil;
  try {
    hasil = await jalankanWaEngine(supabase);
  } catch (error) {
    redirect(`${BACK}?error=${encodeURIComponent(error instanceof Error ? error.message : "Pemeriksaan WA belum bisa diselesaikan. Periksa riwayat sebelum mencoba lagi.")}`);
  }
  revalidatePath(BACK);
  redirect(`${BACK}?success=run&created=${hasil.disiapkan}&held=${hasil.ditahan}&dup=${hasil.duplikat}`);
}
