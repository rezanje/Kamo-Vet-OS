"use server";

// Antrian Kirim WA: setiap tindakan di sini adalah klik manusia yang masuk (sesi pengguna). Hak, jeda, kuota, jam kirim, STOP
// diputuskan database (fungsi wa_antrian_*); aksi ini hanya meneruskan dan menerjemahkan galat. Tidak ada pengiriman otomatis.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { alasanBaris, labelJadwal, pesanGalatAntrian, type Pratinjau } from "@/lib/wa-antrian";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type HasilAksi = { ok: boolean; pesan: string; pratinjau?: Pratinjau };

async function klien() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user ? supabase : null;
}
const segar = () => revalidatePath("/pengaturan/wa-engine");
const MASUK: HasilAksi = { ok: false, pesan: "Sesi habis. Masuk lagi." };

/** SATU klik = SATU pesan dijadwalkan (bukan dikirim langsung): jadwal ditentukan database. */
export async function tekanSatuAksi(id: string): Promise<HasilAksi> {
  if (!UUID.test(String(id))) return { ok: false, pesan: "Pesan tidak valid." };
  const supabase = await klien(); if (!supabase) return MASUK;
  const { data, error } = await supabase.rpc("wa_antrian_tekan", { p_id: id });
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  if (!data?.ok) return { ok: false, pesan: `Tidak dijadwalkan: ${alasanBaris(data?.kode)}.` };
  segar();
  return { ok: true, pesan: `Dijadwalkan ${labelJadwal(data.dijadwalkan_pada)}.` };
}

/** Pratinjau untuk dialog konfirmasi (tidak menyimpan apa pun). */
export async function pratinjauAksi(ids: string[]): Promise<HasilAksi> {
  const unik = [...new Set((ids ?? []).map(String))];
  if (!unik.length || unik.length > 100 || !unik.every((i) => UUID.test(i))) return { ok: false, pesan: "Pilih 1 sampai 100 pesan." };
  const supabase = await klien(); if (!supabase) return MASUK;
  const { data, error } = await supabase.rpc("wa_antrian_pratinjau", { p_ids: unik });
  if (error || !data) return { ok: false, pesan: pesanGalatAntrian(error) };
  return { ok: true, pesan: "", pratinjau: data as Pratinjau };
}

/** Kirim yang dicentang: jumlah yang dikonfirmasi harus sama dengan yang dipilih (dicek database). */
export async function tekanBanyakAksi(ids: string[], jumlah: number): Promise<HasilAksi> {
  const unik = [...new Set((ids ?? []).map(String))];
  if (!unik.length || unik.length > 100 || !unik.every((i) => UUID.test(i)) || jumlah !== unik.length) return { ok: false, pesan: "Jumlah pesan yang dikonfirmasi tidak sama dengan yang dipilih. Muat ulang lalu coba lagi." };
  const supabase = await klien(); if (!supabase) return MASUK;
  const { data, error } = await supabase.rpc("wa_antrian_tekan_banyak", { p_ids: unik, p_jumlah: jumlah });
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  const hasil = (data?.hasil ?? []) as { ok: boolean; kode: string }[];
  const ok = hasil.filter((h) => h.ok).length;
  segar();
  const gagal = hasil.filter((h) => !h.ok);
  return { ok: ok > 0, pesan: `${ok} pesan dijadwalkan.${gagal.length ? ` ${gagal.length} tidak ikut: ${[...new Set(gagal.map((g) => alasanBaris(g.kode)))].join("; ")}.` : ""}` };
}

export async function batalAksi(id: string, alasan: string): Promise<HasilAksi> {
  if (!UUID.test(String(id))) return { ok: false, pesan: "Pesan tidak valid." };
  const supabase = await klien(); if (!supabase) return MASUK;
  const { error } = await supabase.rpc("wa_antrian_batal", { p_id: id, p_alasan: String(alasan ?? "").slice(0, 300) });
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  segar();
  return { ok: true, pesan: "Pesan dibatalkan." };
}

export async function hentikanAksi(alasan: string): Promise<HasilAksi> {
  const supabase = await klien(); if (!supabase) return MASUK;
  const { error } = await supabase.rpc("wa_antrian_hentikan", { p_alasan: String(alasan ?? "").slice(0, 300) });
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  segar();
  return { ok: true, pesan: "Pengiriman WA dihentikan. Pesan yang menunggu tidak akan terkirim sampai dilanjutkan." };
}

export async function lanjutkanAksi(): Promise<HasilAksi> {
  const supabase = await klien(); if (!supabase) return MASUK;
  const { error } = await supabase.rpc("wa_antrian_lanjutkan");
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  segar();
  return { ok: true, pesan: "Pengiriman WA dilanjutkan sesuai jadwal." };
}

const KUNCI = ["kuota_harian_bawaan", "jeda_min_menit", "jeda_maks_menit", "jam_mulai", "jam_selesai"] as const;
/** Ubah angka pembatas (Owner/Admin, dicek database). Hanya angka bulat dari daftar kunci yang dikenal. */
export async function aturAksi(perubahan: Partial<Record<(typeof KUNCI)[number], number>>): Promise<HasilAksi> {
  const bersih: Record<string, number> = {};
  for (const k of KUNCI) { const v = perubahan?.[k]; if (v !== undefined) { if (!Number.isInteger(v)) return { ok: false, pesan: "Isi angka bulat." }; bersih[k] = v; } }
  if (!Object.keys(bersih).length) return { ok: false, pesan: "Tidak ada perubahan." };
  const supabase = await klien(); if (!supabase) return MASUK;
  const { error } = await supabase.rpc("wa_antrian_atur", { p_perubahan: bersih });
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  segar();
  return { ok: true, pesan: "Batas kirim tersimpan (tercatat siapa dan kapan)." };
}

export async function aturKuotaNomorAksi(senderId: string, kuota: number | null): Promise<HasilAksi> {
  if (!UUID.test(String(senderId)) || (kuota !== null && !Number.isInteger(kuota))) return { ok: false, pesan: "Isian tidak valid." };
  const supabase = await klien(); if (!supabase) return MASUK;
  const { error } = await supabase.rpc("wa_pengirim_atur_kuota", { p_sender: senderId, p_kuota: kuota });
  if (error) return { ok: false, pesan: pesanGalatAntrian(error) };
  segar();
  return { ok: true, pesan: "Kuota nomor tersimpan (tercatat siapa dan kapan)." };
}
