"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/master-guard";
import { kekuranganAturan, type AturanBlast } from "@/lib/wa-tagihan";
import { jalankanBlastTagihan } from "@/lib/wa-tagihan-server";

const BACK = "/pengaturan/wa-engine?tab=tagihan";
const PERAN = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"];
const gagal = (pesan: string): never => redirect(`${BACK}&error=${encodeURIComponent(pesan)}`);

/** Angka bulat dalam rentang; kosong = null (belum diisi). */
function angka(formData: FormData, nama: string, min: number, max: number, label: string): number | null {
  const teks = String(formData.get(nama) ?? "").trim();
  if (!teks) return null;
  const n = Number(teks);
  if (!Number.isInteger(n) || n < min || n > max) gagal(`${label} harus angka bulat ${min}–${max}.`);
  return n;
}

export async function simpanAturanBlast(formData: FormData) {
  const supabase = await assertRole(BACK, "pengaturan blast tagihan", PERAN);
  const { data: { user } } = await supabase.auth.getUser();
  const template = String(formData.get("template") ?? "").trim() || null;
  if (template && (template.length < 10 || template.length > 2000)) gagal("Template pesan 10–2000 karakter.");
  const minimalTeks = String(formData.get("min_amount") ?? "").trim();
  const min_amount = minimalTeks ? Number(minimalTeks) : null;
  if (min_amount !== null && (!Number.isFinite(min_amount) || min_amount < 0 || min_amount > 1_000_000_000_000)) gagal("Nominal minimal tidak valid.");
  const send_weekdays = formData.getAll("send_weekdays").map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 7);
  const aturan: AturanBlast = {
    is_enabled: formData.get("is_enabled") === "on",
    template,
    min_days_overdue: angka(formData, "min_days_overdue", 0, 3650, "Umur tagihan minimal"),
    repeat_every_days: angka(formData, "repeat_every_days", 1, 365, "Ulangi tiap"),
    max_reminders: angka(formData, "max_reminders", 1, 100, "Maksimal pengingat"),
    send_weekdays: send_weekdays.length ? [...new Set(send_weekdays)].sort() : null,
    min_amount,
    include_clinic: formData.get("include_clinic") === "on",
    include_inpatient: formData.get("include_inpatient") === "on",
    include_reseller: formData.get("include_reseller") === "on",
  };
  const kurang = kekuranganAturan(aturan);
  if (aturan.is_enabled && kurang.length) gagal(`Belum bisa diaktifkan, lengkapi dulu: ${kurang.join(", ")}.`);
  const { error } = await supabase.from("wa_billing_settings").upsert({ id: true, ...aturan, updated_at: new Date().toISOString(), updated_by: user?.id ?? null }, { onConflict: "id" });
  if (error) gagal("Pengaturan blast tagihan belum tersimpan.");
  revalidatePath("/pengaturan/wa-engine");
  redirect(`${BACK}&success=aturan`);
}

export async function simpanRekeningCabang(formData: FormData) {
  const supabase = await assertRole(BACK, "rekening cabang", PERAN);
  const { data: { user } } = await supabase.auth.getUser();
  const branch_id = String(formData.get("branch_id") ?? "").trim();
  const bank = String(formData.get("bank") ?? "").trim();
  const account_no = String(formData.get("account_no") ?? "").trim();
  const account_name = String(formData.get("account_name") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;
  if (!/^[0-9a-f-]{36}$/i.test(branch_id)) gagal("Pilih cabang.");
  if (bank.length < 2 || bank.length > 60) gagal("Nama bank 2–60 karakter.");
  if (!/^[0-9 .-]{5,40}$/.test(account_no)) gagal("Nomor rekening hanya angka (boleh spasi, titik, strip), 5–40 karakter.");
  if (account_name.length < 2 || account_name.length > 120) gagal("Atas nama rekening 2–120 karakter.");
  if (note && note.length > 300) gagal("Catatan maksimal 300 karakter.");
  const { error } = await supabase.from("wa_billing_accounts").upsert({ branch_id, bank, account_no, account_name, note, updated_at: new Date().toISOString(), updated_by: user?.id ?? null }, { onConflict: "branch_id" });
  if (error) gagal("Rekening cabang belum tersimpan.");
  revalidatePath("/pengaturan/wa-engine");
  redirect(`${BACK}&success=rekening`);
}

export async function hapusRekeningCabang(formData: FormData) {
  const supabase = await assertRole(BACK, "rekening cabang", PERAN);
  const branch_id = String(formData.get("branch_id") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(branch_id)) gagal("Cabang tidak valid.");
  const { error } = await supabase.from("wa_billing_accounts").delete().eq("branch_id", branch_id);
  if (error) gagal("Rekening cabang belum terhapus.");
  revalidatePath("/pengaturan/wa-engine");
  redirect(`${BACK}&success=rekening-hapus`);
}

/** Siapkan daftar sekarang (bukan menunggu jadwal): HANYA menyiapkan draf di Antrian Kirim. Tetap ditolak bila saklar mati atau aturan belum lengkap. */
export async function jalankanBlastManual() {
  const supabase = await assertRole(BACK, "pengiriman blast tagihan", PERAN);
  let hasil;
  try { hasil = await jalankanBlastTagihan(supabase); }
  catch (error) { gagal(error instanceof Error ? error.message : "Blast tagihan belum bisa diselesaikan. Periksa riwayat sebelum mencoba lagi."); }
  if (!hasil!.enabled) gagal("Blast tagihan masih MATI. Aktifkan dulu di pengaturan di atas.");
  if (hasil!.kurang.length) gagal(`Aturan belum lengkap: ${hasil!.kurang.join(", ")}.`);
  if (hasil!.bukanHariKirim) gagal("Hari ini bukan hari kirim yang dipilih.");
  revalidatePath("/pengaturan/wa-engine");
  redirect(`${BACK}&success=kirim&created=${hasil!.disiapkan}&held=${hasil!.ditahan}&skip=${hasil!.lewati.length}`);
}
