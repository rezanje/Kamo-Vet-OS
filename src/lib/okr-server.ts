import "server-only";
import { createClient } from "@/lib/supabase/server";
import { bacaBulan, bacaDetail, bacaKatalog, pesanOkr, type Akses, type BulanOkr, type DetailOkr, type MetrikKatalog, type TugasSaya, type UnitOkr } from "@/lib/okr";

// Pembaca data OKR. Semua lewat RPC SECURITY DEFINER (hak ditegakkan database: okr.lihat / okr.kelola; Admin Online ditolak).
type Supabase = Awaited<ReturnType<typeof createClient>>;
export class OkrError extends Error {}
const gagal = (m: string): never => { throw new OkrError(pesanOkr(m)); };

export async function muatAkses(supabase: Supabase): Promise<Akses> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { lihat: false, kelola: false, peran: null };
  const { data, error } = await supabase.rpc("okr_akses");
  if (error) return { lihat: false, kelola: false, peran: null };
  const a = (data ?? {}) as { lihat?: boolean; kelola?: boolean; peran?: string | null };
  return { lihat: a.lihat === true, kelola: a.kelola === true, peran: a.peran ?? null };
}

export async function muatBulan(supabase: Supabase, bulan: string, unit: UnitOkr | null, arsip = false): Promise<BulanOkr> {
  const { data, error } = await supabase.rpc("okr_bulan", { p_bulan: bulan, p_unit: unit, p_arsip: arsip });
  if (error) gagal(error.message);
  return bacaBulan(data);
}

export async function muatDaftarBulan(supabase: Supabase): Promise<{ bulan: string; objective: number; kr: number }[]> {
  const { data, error } = await supabase.rpc("okr_bulan_daftar");
  if (error) gagal(error.message);
  return ((data ?? []) as { bulan: string; objective: number; kr: number }[]).map((b) => ({ bulan: String(b.bulan).slice(0, 10), objective: Number(b.objective), kr: Number(b.kr) }));
}

export async function muatDetail(supabase: Supabase, tipe: "objective" | "kr", id: string): Promise<DetailOkr> {
  const { data, error } = await supabase.rpc("okr_detail", { p_tipe: tipe, p_id: id });
  if (error) gagal(error.message);
  return bacaDetail(data);
}

export async function muatKatalog(supabase: Supabase): Promise<MetrikKatalog[]> {
  const { data, error } = await supabase.rpc("okr_metrik_katalog");
  if (error) gagal(error.message);
  return bacaKatalog(data);
}

export async function muatTugasSaya(supabase: Supabase): Promise<TugasSaya[]> {
  const { data, error } = await supabase.rpc("okr_tugas_saya");
  if (error) return [];
  return ((data ?? []) as TugasSaya[]).map((t) => ({ ...t, bulan: String(t.bulan).slice(0, 10) }));
}

export async function muatPic(supabase: Supabase): Promise<{ id: string; nama: string; peran: string }[]> {
  const { data, error } = await supabase.rpc("okr_pic_pilihan");
  if (error) return [];
  return (data ?? []) as { id: string; nama: string; peran: string }[];
}

/** Cabang aktif yang boleh dipilih akun ini (RLS branches). */
export async function muatCabang(supabase: Supabase): Promise<{ id: string; code: string; name: string }[]> {
  const { data } = await supabase.from("branches").select("id, code, name").eq("is_active", true).order("code");
  return (data ?? []) as { id: string; code: string; name: string }[];
}

/** Jalankan pemuatan data; galat database dikembalikan sebagai pesan (JSX tidak boleh dibangun di dalam try/catch). */
export async function coba<T>(fn: () => Promise<T>, bawaan: string): Promise<{ ok: true; v: T } | { ok: false; pesan: string }> {
  try { return { ok: true, v: await fn() }; } catch (e) { return { ok: false, pesan: e instanceof OkrError ? e.message : bawaan }; }
}
