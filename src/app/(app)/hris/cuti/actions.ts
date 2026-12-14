"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertHrisManager } from "@/lib/master-guard";
import { ajukanCutiDenganFoto } from "@/lib/cuti-unggah";
import { pesanCuti } from "@/lib/cuti";

const kembali = (q: string): never => redirect(`/hris/cuti?${q}`);
const gagal = (pesan: string): never => kembali(`error=${encodeURIComponent(pesan)}`);

// HR mengajukan atas nama karyawan: aturan & foto sama dengan pengajuan karyawan sendiri (ajukan_cuti()).
export async function ajukanCuti(formData: FormData) {
  const supabase = await assertHrisManager("/hris/cuti");
  const employeeId = String(formData.get("employee_id") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(employeeId)) gagal("Karyawan wajib dipilih");
  const hasil = await ajukanCutiDenganFoto(supabase, employeeId, formData, true);
  if (!hasil.ok) gagal(hasil.pesan);
  kembali("success=1");
}

// Setujui/tolak lewat putuskan_cuti(): jatah dipotong, izin tanpa jatah dicatat Alfa.
export async function setujuiCuti(formData: FormData) {
  await putuskan(formData, true);
}

export async function tolakCuti(formData: FormData) {
  await putuskan(formData, false);
}

async function putuskan(formData: FormData, setuju: boolean) {
  const supabase = await assertHrisManager("/hris/cuti");
  const id = String(formData.get("id") ?? "");
  const catatan = String(formData.get("catatan") ?? "").trim() || null;
  const { data, error } = await supabase.rpc("putuskan_cuti", { p_id: id, p_setuju: setuju, p_catatan: catatan });
  if (error) gagal(pesanCuti(error, "Keputusan gagal disimpan, coba lagi."));
  revalidatePath("/hris/cuti");
  revalidatePath("/hris/penggajian");
  const alfa = Number((data as { hari_alfa?: number } | null)?.hari_alfa ?? 0);
  kembali(setuju ? (alfa > 0 ? `success=alfa&n=${alfa}` : "success=setuju") : "success=tolak");
}

export async function aturJatahCuti(formData: FormData) {
  const supabase = await assertHrisManager("/hris/cuti");
  const employeeId = String(formData.get("employee_id") ?? "");
  const jatah = Number(formData.get("jatah"));
  if (!Number.isInteger(jatah) || jatah < 0 || jatah > 30) gagal("Jatah cuti tahunan 0 sampai 30 hari");
  const { error } = await supabase.rpc("atur_jatah_cuti", { p_employee_id: employeeId, p_jatah: jatah });
  if (error) gagal(pesanCuti(error, "Jatah cuti gagal disimpan, coba lagi."));
  revalidatePath("/hris/cuti");
  kembali("success=jatah#saldo");
}
