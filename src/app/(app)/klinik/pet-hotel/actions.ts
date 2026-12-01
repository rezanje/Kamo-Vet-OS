"use server";
// Aksi Pet Hotel. Semua penulisan lewat fungsi database (gerbang peran + cabang + idempoten di sana); di sini hanya
// membaca formulir, memeriksa bentuknya, dan memetakan galat ke pesan ramah. Penagihan tidak disentuh.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  BATAS, adalahUuid, bacaFormCheckin, bacaFormVisit, pesanBagiPemilik, pesanGalatPetHotel, tanggalPendekWIB, tautanWa, tanggalWIB,
  validasiCheckin, validasiVisit, waktuDariInput,
} from "@/lib/pet-hotel";
import { muatDetail, tautanBerkas } from "@/lib/pet-hotel-server";

const dasar = (id: string) => `/klinik/pet-hotel/${adalahUuid(id) ? id : ""}`;
const gagal = (href: string, pesan: string): never => redirect(`${href}${href.includes("?") ? "&" : "?"}error=${encodeURIComponent(pesan)}`);
const segarkan = (id: string) => { for (const p of ["/klinik/pet-hotel", dasar(id), `/klinik/rawat-inap/${id}`, "/klinik/rawat-inap"]) revalidatePath(p); };

/** Check-in: simpan rencana (buat, atau ubah dengan alasan). */
export async function simpanCheckin(formData: FormData) {
  const stayId = String(formData.get("stayId") ?? "");
  const requestKey = String(formData.get("requestKey") ?? "").trim();
  const alasan = String(formData.get("alasan") ?? "").trim();
  const form = `${dasar(stayId)}/checkin`;
  if (!adalahUuid(stayId) || requestKey.length < 8) gagal(form, "Formulir check-in tidak lengkap. Muat ulang halaman.");
  const masukan = bacaFormCheckin(formData);
  const cek = validasiCheckin(masukan);
  if (!cek.ok) return gagal(form, cek.error);
  const rencana = { ...cek.data, tgl_masuk: String(formData.get("tgl_masuk") ?? "").trim() || undefined };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pet_hotel_checkin_save", { p_stay_id: stayId, p_plan: rencana, p_alasan: alasan || null, p_request_key: requestKey });
  if (error) return gagal(form, pesanGalatPetHotel(error));
  segarkan(stayId);
  redirect(`${dasar(stayId)}?success=checkin`);
}

/**
 * Catat Visit (dipanggil dari form klien setelah berkas diunggah ke bucket privat). Mengembalikan galat sebagai nilai
 * (form tetap terbuka, foto yang sudah terpilih tidak hilang); berhasil = pindah ke halaman tamu.
 */
export async function catatVisit(formData: FormData): Promise<{ error: string }> {
  const stayId = String(formData.get("stayId") ?? "");
  const requestKey = String(formData.get("requestKey") ?? "").trim();
  if (!adalahUuid(stayId) || requestKey.length < 8) return { error: "Formulir visit tidak lengkap. Muat ulang halaman." };
  const masukan = bacaFormVisit(formData);
  const cek = validasiVisit(masukan);
  if (!cek.ok) return { error: cek.error };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pet_hotel_session_save", {
    p_stay_id: stayId, p_tanggal: cek.data.tanggal, p_slot: cek.data.slot, p_session: cek.data.session, p_media: cek.data.media, p_request_key: requestKey,
  });
  if (error) return { error: pesanGalatPetHotel(error) };
  segarkan(stayId);
  redirect(`${dasar(stayId)}?success=${masukan.status === "dilewati" ? "dilewati" : "visit"}`);
}

/** Koreksi visit: alasan wajib; snapshot sebelum diubah ada di database. */
export async function koreksiVisit(formData: FormData) {
  const stayId = String(formData.get("stayId") ?? "");
  const sesiId = String(formData.get("sesiId") ?? "");
  const alasan = String(formData.get("alasan") ?? "").trim();
  const requestKey = String(formData.get("requestKey") ?? "").trim();
  const balik = dasar(stayId);
  if (!adalahUuid(stayId) || !adalahUuid(sesiId) || requestKey.length < 8) return gagal(balik, "Formulir koreksi tidak lengkap. Muat ulang halaman.");
  if (alasan.length < 3 || alasan.length > 500) return gagal(balik, "Isi alasan koreksi (3 sampai 500 huruf).");
  const patch: Record<string, string | null> = {};
  for (const k of ["kondisi", "makan_habis", "minum", "bab", "bak", "jenis"]) {
    const v = String(formData.get(k) ?? "").trim();
    if (v) patch[k] = v;
  }
  for (const k of ["catatan", "porsi"]) if (formData.has(k)) patch[k] = String(formData.get(k) ?? "").trim() || null;
  const pid = String(formData.get("paramedic_id") ?? "").trim();
  if (pid) patch.paramedic_id = pid;
  const waktu = waktuDariInput(String(formData.get("waktu") ?? ""));
  if (waktu) patch.waktu = waktu;
  const status = String(formData.get("status") ?? "").trim();
  if (status === "selesai" || status === "dilewati") patch.status = status;
  const supabase = await createClient();
  const { error } = await supabase.rpc("pet_hotel_session_edit", { p_session_id: sesiId, p_patch: patch, p_alasan: alasan, p_request_key: requestKey });
  if (error) return gagal(balik, pesanGalatPetHotel(error));
  segarkan(stayId);
  redirect(`${balik}?success=koreksi`);
}

export async function sembunyikanMedia(formData: FormData) {
  const stayId = String(formData.get("stayId") ?? "");
  const mediaId = String(formData.get("mediaId") ?? "");
  const alasan = String(formData.get("alasan") ?? "").trim();
  const balik = `${dasar(stayId)}/galeri`;
  if (!adalahUuid(stayId) || !adalahUuid(mediaId)) return gagal(balik, "Berkas tidak valid. Muat ulang halaman.");
  if (alasan.length < 3 || alasan.length > 500) return gagal(balik, "Isi alasan menyembunyikan (3 sampai 500 huruf).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("pet_hotel_media_hide", { p_media_id: mediaId, p_alasan: alasan });
  if (error) return gagal(balik, pesanGalatPetHotel(error));
  segarkan(stayId);
  redirect(`${balik}?success=sembunyi`);
}

/** Pindah ke rawat inap sakit (rawat inap yang sama; riwayat tetap). Hanya dokter/admin/owner (database memutuskan). */
export async function pindahKeSakit(formData: FormData) {
  const stayId = String(formData.get("stayId") ?? "");
  const alasan = String(formData.get("alasan") ?? "").trim();
  const requestKey = String(formData.get("requestKey") ?? "").trim();
  const balik = dasar(stayId);
  if (!adalahUuid(stayId) || requestKey.length < 8) return gagal(balik, "Formulir tidak lengkap. Muat ulang halaman.");
  if (alasan.length < 3 || alasan.length > 500) return gagal(balik, "Isi alasan pindah ke rawat inap sakit (3 sampai 500 huruf).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("pet_hotel_escalate", { p_stay_id: stayId, p_alasan: alasan, p_request_key: requestKey });
  if (error) return gagal(balik, pesanGalatPetHotel(error));
  segarkan(stayId);
  redirect(`/klinik/rawat-inap/${stayId}?success=eskalasi`);
}

export type HasilBagi = { ok: true; wa: string | null; pesan: string; tautan: string[]; kadaluarsa: string } | { ok: false; error: string };

/**
 * Siapkan pesan WhatsApp berisi tautan privat berumur 1/3/7 hari. TIDAK mengirim apa pun: staf yang menekan tautan wa.me dan Kirim.
 * Pembagian dicatat di database (siapa, kapan, berkas apa, kadaluarsa) sebelum tautan dibuat.
 */
export async function siapkanBagi(stayId: string, mediaIds: string[], hari: number, requestKey: string): Promise<HasilBagi> {
  if (!adalahUuid(stayId) || !mediaIds.length || !mediaIds.every(adalahUuid)) return { ok: false, error: "Pilih foto/video yang akan dibagikan." };
  if (mediaIds.length > BATAS.bagiMaks) return { ok: false, error: `Pilih paling banyak ${BATAS.bagiMaks} foto/video per pesan.` };
  if (!(BATAS.bagiHari as readonly number[]).includes(hari)) return { ok: false, error: "Pilih masa berlaku tautan 1, 3, atau 7 hari." };
  if (String(requestKey ?? "").trim().length < 8) return { ok: false, error: "Muat ulang halaman lalu coba lagi." };
  const supabase = await createClient();
  const detail = await muatDetail(supabase, stayId).catch(() => null);
  if (!detail) return { ok: false, error: "Tamu tidak ditemukan atau tidak dapat diakses." };
  const media = detail.sesi.flatMap((s) => s.media).filter((m) => !m.hidden && mediaIds.includes(m.id));
  if (media.length !== new Set(mediaIds).size) return { ok: false, error: "Ada foto/video yang tidak ditemukan atau sudah disembunyikan." };
  const { data: catat, error } = await supabase.rpc("pet_hotel_share_record", { p_stay_id: stayId, p_media_ids: [...new Set(mediaIds)], p_hari: hari, p_request_key: requestKey });
  if (error) return { ok: false, error: pesanGalatPetHotel(error) };
  const kadaluarsa = String((catat as { expires_at?: string } | null)?.expires_at ?? "");
  const urut = mediaIds.map((id) => media.find((m) => m.id === id)!).filter(Boolean);
  const tautan = await tautanBerkas(supabase, urut.map((m) => m.path), hari * 86400);
  const daftar = urut.map((m) => tautan.get(m.path)).filter((x): x is string => !!x);
  if (daftar.length !== urut.length) return { ok: false, error: "Tautan belum dapat dibuat. Coba lagi sebentar lagi." };
  // Nomor HP pemilik dibaca di server dan hanya dipakai membentuk tautan wa.me; tidak dikirim ke layar.
  const { data: rec } = await supabase.from("inpatient_records").select("visits(customers(phone))").eq("id", stayId).maybeSingle();
  const visit = Array.isArray(rec?.visits) ? rec?.visits[0] : rec?.visits;
  const cust = Array.isArray((visit as { customers?: unknown } | null)?.customers) ? ((visit as { customers: { phone?: string }[] }).customers[0]) : (visit as { customers?: { phone?: string } } | null)?.customers;
  const sampai = kadaluarsa ? tanggalPendekWIB(tanggalWIB(kadaluarsa)) : "";
  const pesan = pesanBagiPemilik({ namaHewan: detail.stay.pet_name ?? "hewan kesayangan Kakak", namaPemilik: detail.stay.owner_name, cabang: detail.stay.branch_name, tautan: daftar, hari, kadaluarsa: sampai });
  revalidatePath(`${dasar(stayId)}/galeri`);
  return { ok: true, wa: tautanWa(cust?.phone, pesan), pesan, tautan: daftar, kadaluarsa: sampai };
}
