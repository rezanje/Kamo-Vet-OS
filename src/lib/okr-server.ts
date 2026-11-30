// Pembaca & penulis OKR (server). Baca tabel lewat RLS (okr_boleh), angka otomatis lewat SATU panggilan dashboard_ringkasan_transaksi
// per bulan, tulis lewat fungsi okr_simpan / okr_hapus. Galat tidak menjatuhkan halaman.
import { fungsiBelumAda } from "./laporan-struk-kasir";
import {
  bacaKr, bacaObjective, bacaTugas, bolehOkr, hitungBaris, rentangBulan,
  type BarisKr, type BarisObjective, type BarisTugas, type RentangBulan, type Terhitung,
} from "./okr";
import { bacaRingkasan, bolehLihatRingkasan, FUNGSI_RINGKASAN, type Ringkasan } from "./ringkasan-transaksi";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type ObjectiveTerhitung = BarisObjective & { hitung: Terhitung };
export type KrTerhitung = BarisKr & { hitung: Terhitung; objective: BarisObjective | null };
export type TugasLengkap = BarisTugas & { kr: BarisKr | null };

export type DataOkr = {
  tahun: number; bulan: number; rentang: RentangBulan;
  objectives: ObjectiveTerhitung[];
  krs: KrTerhitung[];
  tugas: TugasLengkap[];
  /** Ada baris bersumber otomatis di bulan ini. */
  adaOtomatis: boolean;
  /** Keterangan bila angka otomatis tidak bisa dihitung (angka manual dipakai sebagai cadangan). */
  catatanOtomatis: string | null;
};

export class OkrError extends Error {}

const KOLOM_OBJ = "id, tahun, bulan, unit, objective, nilai_awal, target, nilai_manual, sumber, urutan";
const KOLOM_KR = "id, objective_id, unit, key_result, nilai_awal, target, nilai_manual, sumber, urutan";
const KOLOM_TUGAS = "id, tahun, bulan, key_result_id, kode_kr_lama, tugas, pic, status, tenggat, tenggat_teks, laporan, tautan, urutan";

export async function periksaSesiOkr(supabase: AnyClient): Promise<{ ok: true; role: string } | { ok: false }> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false };
  const { data: profile } = await supabase.from("profiles").select("role, is_active").eq("id", user.id).maybeSingle();
  const role = String(profile?.role ?? "");
  if (!profile?.is_active || !bolehOkr(role)) return { ok: false };
  return { ok: true, role };
}

async function muatRingkasan(supabase: AnyClient, role: string, rentang: RentangBulan): Promise<{ r: Ringkasan | null; catatan: string | null }> {
  if (rentang.status === "belum") return { r: null, catatan: "Bulan ini belum mulai; angka otomatis muncul setelah tanggal 1." };
  if (!bolehLihatRingkasan(role)) return { r: null, catatan: "Peran ini tidak melihat omzet; angka otomatis diganti angka manual." };
  try {
    const { data, error } = await supabase.rpc(FUNGSI_RINGKASAN, { p_dari: rentang.dari, p_sampai: rentang.sampai, p_cabang: null });
    if (error) {
      if (fungsiBelumAda(error, FUNGSI_RINGKASAN)) return { r: null, catatan: "Hitungan otomatis belum terpasang; angka manual dipakai." };
      throw error;
    }
    return { r: bacaRingkasan(data), catatan: null };
  } catch (error) {
    console.error("[okr] angka otomatis gagal dihitung", error);
    const kode = (error as { code?: string })?.code;
    return {
      r: null,
      catatan: kode === "57014" ? "Hitungan otomatis terlalu lama; angka manual dipakai sementara. Coba muat ulang." : "Angka otomatis belum dapat dihitung; angka manual dipakai sementara. Coba muat ulang.",
    };
  }
}

/** Satu bulan OKR lengkap: objective, key result, tugas, angka otomatis. */
export async function muatOkr(supabase: AnyClient, role: string, tahun: number, bulan: number, hariIni: string): Promise<DataOkr> {
  const rentang = rentangBulan(tahun, bulan, hariIni);
  const [o, t] = await Promise.all([
    supabase.from("okr_objectives").select(KOLOM_OBJ).eq("tahun", tahun).eq("bulan", bulan).order("urutan").order("unit"),
    supabase.from("okr_tasks").select(KOLOM_TUGAS).eq("tahun", tahun).eq("bulan", bulan).order("tenggat", { ascending: true, nullsFirst: false }).order("urutan"),
  ]);
  if (o.error) throw new OkrError(`OKR belum dapat dibaca: ${o.error.message}`);
  if (t.error) throw new OkrError(`Tugas OKR belum dapat dibaca: ${t.error.message}`);
  const objectives = ((o.data ?? []) as Record<string, unknown>[]).map(bacaObjective);
  const idObj = objectives.map((x) => x.id);
  let krRaw: Record<string, unknown>[] = [];
  if (idObj.length) {
    const k = await supabase.from("okr_key_results").select(KOLOM_KR).in("objective_id", idObj).order("urutan");
    if (k.error) throw new OkrError(`Key result belum dapat dibaca: ${k.error.message}`);
    krRaw = (k.data ?? []) as Record<string, unknown>[];
  }
  const krs0 = krRaw.map(bacaKr);
  const adaOtomatis = objectives.some((x) => x.sumber !== "manual") || krs0.some((x) => x.sumber !== "manual");
  const { r, catatan } = adaOtomatis ? await muatRingkasan(supabase, role, rentang) : { r: null, catatan: null };

  const objById = new Map(objectives.map((x) => [x.id, x]));
  const krById = new Map(krs0.map((x) => [x.id, x]));
  // KR diurutkan mengikuti urutan objective-nya.
  const posObj = new Map(objectives.map((x, i) => [x.id, i]));
  const krs = krs0
    .map((k) => ({ ...k, hitung: hitungBaris(k, r, rentang), objective: objById.get(k.objective_id) ?? null }))
    .sort((a, b) => (posObj.get(a.objective_id) ?? 0) - (posObj.get(b.objective_id) ?? 0) || a.urutan - b.urutan);
  return {
    tahun, bulan, rentang,
    objectives: objectives.map((x) => ({ ...x, hitung: hitungBaris(x, r, rentang) })),
    krs,
    tugas: ((t.data ?? []) as Record<string, unknown>[]).map(bacaTugas).map((x) => ({ ...x, kr: x.key_result_id ? krById.get(x.key_result_id) ?? null : null })),
    adaOtomatis,
    catatanOtomatis: adaOtomatis ? catatan : null,
  };
}

/** Bulan-bulan yang punya OKR (untuk pilihan cepat). */
export async function muatDaftarBulan(supabase: AnyClient): Promise<{ tahun: number; bulan: number }[]> {
  const { data, error } = await supabase.from("okr_objectives").select("tahun, bulan").order("tahun", { ascending: false }).order("bulan", { ascending: false }).limit(1000);
  if (error || !Array.isArray(data)) return [];
  const kunci = new Set<string>();
  const hasil: { tahun: number; bulan: number }[] = [];
  for (const r of data as { tahun: number; bulan: number }[]) {
    const k = `${r.tahun}-${r.bulan}`;
    if (!kunci.has(k)) { kunci.add(k); hasil.push({ tahun: Number(r.tahun), bulan: Number(r.bulan) }); }
  }
  return hasil;
}

/** Pesan galat fungsi tulis untuk orang (kode OKR_* dibuang). */
export function pesanGalatOkr(error: { message?: string; code?: string } | null | undefined): string {
  const m = String(error?.message ?? "");
  const cocok = /OKR_[A-Z_]+:\s*([\s\S]+)$/.exec(m);
  if (cocok) return cocok[1].trim();
  if (/ADMIN_ONLINE/.test(m)) return "Akun Admin Online tidak bisa membuka OKR.";
  if (error?.code === "42501") return "Akun ini tidak berhak mengubah OKR.";
  return "Perubahan belum tersimpan. Coba lagi.";
}

export type JenisOkr = "objective" | "kr" | "tugas";

export async function simpanOkr(supabase: AnyClient, jenis: JenisOkr, id: string | null, data: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; pesan: string }> {
  const { data: hasil, error } = await supabase.rpc("okr_simpan", { p_jenis: jenis, p_id: id, p_data: data });
  if (error) return { ok: false, pesan: pesanGalatOkr(error) };
  return { ok: true, id: String(hasil) };
}

export async function hapusOkr(supabase: AnyClient, jenis: JenisOkr, id: string): Promise<{ ok: true } | { ok: false; pesan: string }> {
  const { error } = await supabase.rpc("okr_hapus", { p_jenis: jenis, p_id: id });
  if (error) return { ok: false, pesan: pesanGalatOkr(error) };
  return { ok: true };
}
