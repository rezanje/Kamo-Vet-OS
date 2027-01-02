"use server";
// Kandang & catat cepat. Semua penulisan lewat fungsi database (hak peran, cabang, dan anti dobel isi ditegakkan di sana).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adalahUuid } from "@/lib/pet-hotel";
import { parsePeruntukan, pesanGalatKandang, TOMBOL_KETUK, uraikanNomorKandang } from "@/lib/kandang";

const PAPAN = "/klinik/rawat-inap/kandang";
const ATUR = `${PAPAN}/atur`;
const isi = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const ke = (href: string, q: Record<string, string>): never => {
  const [jalur, jangkar] = href.split("#");
  redirect(`${jalur}${jalur.includes("?") ? "&" : "?"}${new URLSearchParams(q)}${jangkar ? `#${jangkar}` : ""}`);
};
const segarkan = (stayId?: string) => {
  for (const p of [PAPAN, "/klinik/rawat-inap", "/klinik/pet-hotel", ...(stayId ? [`/klinik/rawat-inap/${stayId}`, `/klinik/pet-hotel/${stayId}`] : [])]) revalidatePath(p);
};

export async function tambahKandang(formData: FormData) {
  const branchId = isi(formData, "branch_id");
  const back = adalahUuid(branchId) ? `${ATUR}?cabang=${branchId}` : ATUR;
  const peruntukan = parsePeruntukan(isi(formData, "peruntukan"));
  if (!adalahUuid(branchId)) return ke(ATUR, { error: "Pilih cabang dulu." });
  if (!peruntukan) return ke(back, { error: "Pilih peruntukan kandang." });
  const urai = uraikanNomorKandang(isi(formData, "nomor"));
  if (!urai.ok) return ke(back, { error: urai.error });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("clinic_cage_add", { p_branch_id: branchId, p_codes: urai.codes, p_peruntukan: peruntukan });
  if (error) return ke(back, { error: pesanGalatKandang(error) });
  segarkan(); revalidatePath(ATUR);
  ke(back, { success: `${Number(data)} kandang ditambahkan.` });
}

export async function ubahKandang(formData: FormData) {
  const branchId = isi(formData, "branch_id"), cageId = isi(formData, "cage_id");
  const back = adalahUuid(branchId) ? `${ATUR}?cabang=${branchId}` : ATUR;
  const peruntukan = parsePeruntukan(isi(formData, "peruntukan"));
  if (!adalahUuid(cageId) || !peruntukan) return ke(back, { error: "Muat ulang halaman lalu coba lagi." });
  const supabase = await createClient();
  const { error } = await supabase.rpc("clinic_cage_update", {
    p_cage_id: cageId, p_code: isi(formData, "code"), p_peruntukan: peruntukan, p_catatan: isi(formData, "catatan") || null, p_active: isi(formData, "aktif") === "1",
  });
  if (error) return ke(back, { error: pesanGalatKandang(error) });
  segarkan(); revalidatePath(ATUR);
  ke(back, { success: `Kandang ${isi(formData, "code")} tersimpan.` });
}

/** Pilih, pindah, atau kosongkan kandang satu pasien. */
export async function pilihKandang(formData: FormData) {
  const stayId = isi(formData, "stayId"), cageId = isi(formData, "kandang_id"), kosongkan = isi(formData, "kosongkan") === "1";
  const minta = isi(formData, "kembali");
  const back = /^\/klinik\/(rawat-inap|pet-hotel)(\/[A-Za-z0-9-]+)?(\?cabang=[0-9a-f-]{36})?$/.test(minta) ? minta : PAPAN;
  if (!adalahUuid(stayId) || (!kosongkan && !adalahUuid(cageId))) return ke(back, { error: "Pilih kandang dulu." });
  const supabase = await createClient();
  const { error } = await supabase.rpc("clinic_cage_assign", { p_stay_id: stayId, p_cage_id: kosongkan ? null : cageId, p_berbagi: isi(formData, "kandang_berbagi") === "1" });
  if (error) return ke(back, { error: pesanGalatKandang(error) });
  segarkan(stayId);
  ke(back, { success: kosongkan ? "kandang-kosong" : "kandang" });
}

/** Catat cepat: galat dikembalikan sebagai nilai supaya pilihan di layar tidak hilang. */
export async function catatCepat(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const stayId = isi(formData, "stayId");
  const kenal = new Set(TOMBOL_KETUK.map((t) => t.id));
  const taps = formData.getAll("ketuk").map(String).filter((t) => kenal.has(t));
  const paramedis = isi(formData, "paramedic_id");
  if (!adalahUuid(stayId)) return { ok: false, error: "Muat ulang halaman lalu coba lagi." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("clinic_inpatient_quick_log", {
    p_stay_id: stayId, p_taps: taps, p_catatan: isi(formData, "catatan") || null, p_foto_url: isi(formData, "foto_url") || null,
    p_paramedic_id: adalahUuid(paramedis) ? paramedis : null, p_request_key: isi(formData, "request_key"),
  });
  if (error) return { ok: false, error: pesanGalatKandang(error) };
  revalidatePath(`/klinik/rawat-inap/${stayId}/cepat`); segarkan(stayId);
  return { ok: true };
}

export async function simpanCatatanMakan(formData: FormData) {
  const stayId = isi(formData, "stayId");
  if (!adalahUuid(stayId)) return ke("/klinik/rawat-inap", { error: "Pasien tidak ditemukan." });
  const back = `/klinik/rawat-inap/${stayId}/cepat`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("clinic_inpatient_feeding_note", { p_stay_id: stayId, p_catatan: isi(formData, "catatan_makan") || null });
  if (error) return ke(back, { error: pesanGalatKandang(error) });
  revalidatePath(back);
  ke(back, { success: "makan" });
}
