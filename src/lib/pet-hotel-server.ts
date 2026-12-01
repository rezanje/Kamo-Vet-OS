// Pembacaan server untuk Pet Hotel: papan, detail tamu, laporan, tautan berkas. Semua lewat fungsi database (gerbang peran + cabang di sana);
// hasil dicek bentuknya, galat jadi PetHotelError dengan pesan ramah (gagal tertutup: tidak ada data "kosong" palsu).
import type { createClient } from "@/lib/supabase/server";
import { BATAS, adalahStatusSlot, pesanGalatPetHotel, tanggalSah, tanggalWIB, type Detail, type Laporan, type Papan, type SesiDetail } from "@/lib/pet-hotel";

type Db = Awaited<ReturnType<typeof createClient>>;

export class PetHotelError extends Error {}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function muatPapan(db: Db, opsi: { cabang?: string | null; tanggal?: string | null } = {}): Promise<Papan> {
  const tanggal = opsi.tanggal && tanggalSah(opsi.tanggal) ? opsi.tanggal : tanggalWIB(new Date());
  const { data, error } = await db.rpc("pet_hotel_board", { p_branch: opsi.cabang || null, p_tanggal: tanggal });
  if (error) throw new PetHotelError(pesanGalatPetHotel(error));
  if (!obj(data) || !Array.isArray(data.tamu) || !obj(data.ringkas)) throw new PetHotelError("Papan Pet Hotel belum dapat dibaca. Muat ulang halaman.");
  const papan = data as unknown as Papan;
  for (const t of papan.tamu) {
    if (!Array.isArray(t.slots) || t.slots.some((s) => !adalahStatusSlot(s.status))) throw new PetHotelError("Jadwal feeding tidak terbaca utuh. Muat ulang halaman.");
  }
  return papan;
}

export async function muatDetail(db: Db, stayId: string): Promise<Detail | null> {
  const { data, error } = await db.rpc("pet_hotel_stay_detail", { p_stay_id: stayId });
  if (error) {
    if (/PET_HOTEL_TIPE|ACCESS_DENIED/.test(error.message ?? "")) return null;   // bukan tamu pet hotel / bukan cabang pengguna: halaman 404
    throw new PetHotelError(pesanGalatPetHotel(error));
  }
  if (!obj(data) || !obj(data.stay) || !Array.isArray(data.sesi) || !Array.isArray(data.slots)) throw new PetHotelError("Detail tamu belum dapat dibaca. Muat ulang halaman.");
  return data as unknown as Detail;
}

export async function muatLaporan(db: Db, dari: string, sampai: string, cabang?: string | null): Promise<Laporan> {
  const { data, error } = await db.rpc("pet_hotel_report", { p_dari: dari, p_sampai: sampai, p_branch: cabang || null });
  if (error) throw new PetHotelError(pesanGalatPetHotel(error));
  if (!obj(data) || !Array.isArray(data.per_cabang) || !Array.isArray(data.per_hari)) throw new PetHotelError("Laporan Pet Hotel belum dapat dibaca. Muat ulang halaman.");
  return data as unknown as Laporan;
}

/** Tautan bertanda tangan untuk berkas (bucket privat). Gagal membuat tautan = berkas itu tanpa tautan (halaman tetap tampil). */
export async function tautanBerkas(db: Db, paths: string[], detik = 3600): Promise<Map<string, string>> {
  const hasil = new Map<string, string>();
  const unik = [...new Set(paths)];
  if (!unik.length) return hasil;
  try {
    const { data } = await db.storage.from(BATAS.bucket).createSignedUrls(unik, detik);
    for (const row of data ?? []) if (row.path && row.signedUrl) hasil.set(row.path, row.signedUrl);
  } catch { /* tanpa tautan; metadata tetap tampil */ }
  return hasil;
}

export function semuaMedia(sesi: SesiDetail[]) {
  return sesi.flatMap((s) => s.media.map((m) => ({ ...m, sesi: s })));
}

export function rentangLaporan(dari: string | undefined, sampai: string | undefined, hariIni: string = tanggalWIB(new Date())): { dari: string; sampai: string } {
  const geser = (tgl: string, n: number) => new Date(new Date(`${tgl}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
  let s = sampai && tanggalSah(sampai) ? sampai : hariIni;
  let d = dari && tanggalSah(dari) ? dari : geser(s, -13);
  if (d > s) [d, s] = [s, d];
  if ((new Date(`${s}T00:00:00Z`).getTime() - new Date(`${d}T00:00:00Z`).getTime()) / 86400000 >= 93) d = geser(s, -92);
  return { dari: d, sampai: s };
}
