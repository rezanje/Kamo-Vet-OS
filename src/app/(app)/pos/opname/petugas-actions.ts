"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fungsiBelumAda, pesanPetugas, urai } from "@/lib/opname-petugas";

// Penugasan petugas SO (akun pengguna). Hak menugaskan dipegang database (opname_tugaskan / opname_cabut_tugas / opname_petugas_wajib):
// Owner, Admin, Admin Umum, atau pembuat SO, dan hanya untuk SO berstatus Terbuka. Aksi di sini hanya meneruskan dan menampilkan pesannya.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const basis = (formData: FormData) => (String(formData.get("kembali") ?? "") === "kasir" ? "/kasir/opname" : "/pos/opname");
const GAGAL_UMUM = "Perubahan petugas belum dapat dipastikan. Muat ulang dan periksa daftar petugas sebelum mencoba lagi.";

function pesanGalat(error: { code?: string | null; message?: string | null }): string {
  if (fungsiBelumAda(error)) return "Fitur petugas SO belum aktif di database. Hubungi admin sistem.";
  return pesanPetugas(error.message) ?? GAGAL_UMUM;
}
function segarkan(orderId: string) {
  for (const path of ["/pos/opname", "/kasir/opname", `/pos/opname/${orderId}`, `/kasir/opname/${orderId}`]) revalidatePath(path);
}

/** Tambah satu atau beberapa petugas ke SO yang sudah ada. Entri `petugas` = "<akun>" atau "<akun>|<kategori>". */
export async function tugaskanPetugas(formData: FormData) {
  const orderId = String(formData.get("order_id") ?? "");
  const back = `${basis(formData)}/${encodeURIComponent(orderId)}`;
  const fail = (m: string): never => redirect(`${back}?error=${encodeURIComponent(m)}`);
  if (!UUID.test(orderId)) fail("Perintah opname tidak valid.");
  const pilihan = urai(formData.getAll("petugas"));
  if (!pilihan.length) fail("Pilih minimal satu akun petugas.");
  const supabase = await createClient();
  let berhasil = 0; const gagal: string[] = [];
  for (const p of pilihan) {
    const { error } = await supabase.rpc("opname_tugaskan", { p_order: orderId, p_user: p.userId, p_category: p.categoryId });
    if (error) gagal.push(pesanGalat(error)); else berhasil += 1;
  }
  segarkan(orderId);
  if (gagal.length) fail(`${berhasil} petugas ditambahkan, ${gagal.length} gagal: ${[...new Set(gagal)].join(" ")}`);
  redirect(`${back}?success=${encodeURIComponent(`${berhasil} petugas ditambahkan.`)}`);
}

export async function cabutPetugas(formData: FormData) {
  const orderId = String(formData.get("order_id") ?? "");
  const petugasId = String(formData.get("petugas_id") ?? "");
  const alasan = String(formData.get("alasan") ?? "").trim().slice(0, 300);
  const back = `${basis(formData)}/${encodeURIComponent(orderId)}`;
  const fail = (m: string): never => redirect(`${back}?error=${encodeURIComponent(m)}`);
  if (!UUID.test(orderId) || !UUID.test(petugasId)) fail("Penugasan tidak valid.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("opname_cabut_tugas", { p_id: petugasId, p_alasan: alasan || null });
  segarkan(orderId);
  if (error) fail(pesanGalat(error));
  redirect(`${back}?success=${encodeURIComponent("Penugasan dicabut; riwayatnya tetap tersimpan.")}`);
}

/** Sakelar "wajib petugas" per SO (bawaan mati). */
export async function aturWajibPetugas(formData: FormData) {
  const orderId = String(formData.get("order_id") ?? "");
  const wajib = String(formData.get("wajib") ?? "") === "1";
  const back = `${basis(formData)}/${encodeURIComponent(orderId)}`;
  const fail = (m: string): never => redirect(`${back}?error=${encodeURIComponent(m)}`);
  if (!UUID.test(orderId)) fail("Perintah opname tidak valid.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("opname_petugas_wajib", { p_order: orderId, p_wajib: wajib });
  segarkan(orderId);
  if (error) fail(pesanGalat(error));
  redirect(`${back}?success=${encodeURIComponent(wajib ? "Wajib petugas dinyalakan: hanya petugas yang ditugaskan (dan Owner) yang bisa mengunci hitungan." : "Wajib petugas dimatikan.")}`);
}
