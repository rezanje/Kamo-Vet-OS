// Karyawan & shift yang tampil di papan jadwal satu cabang (atau semua cabang). Dipakai halaman /hris/jadwal dan aksi
// "Salin dari bulan lalu" supaya yang disalin persis yang terlihat di papan.
import { keadaanPenugasan, type PenugasanPeriode } from "./employee-assignment";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export const SEMUA_CABANG = "semua";

export type KaryawanJadwal = { id: string; nama: string; jabatan: string | null };
export type ShiftJadwalCabang = {
  id: string; nama: string; warna: string; is_libur: boolean; jam_masuk: string | null; jam_pulang: string | null;
  branch_id: string | null; is_active: boolean;
};
export type SelJadwalTersimpan = { employee_id: string; tanggal: string; shift_id: string };

export async function bacaPapanJadwal(supabase: AnyClient, cabang: string, hariIni: string): Promise<{
  karyawan: KaryawanJadwal[];
  shifts: ShiftJadwalCabang[];        // aktif, SEMUA cabang: karyawan bisa jaga di beberapa cabang
  shiftNonaktif: ShiftJadwalCabang[]; // hanya untuk membaca jadwal lama yang masih memakainya
  gagal: boolean;
}> {
  const semua = cabang === SEMUA_CABANG;
  const [{ data: empData, error: e1 }, { data: shiftData, error: e2 }, { data: assignmentData, error: e3 }] = await Promise.all([
    supabase.from("employees").select("id, nama, jabatan, branch_id").eq("status", "Aktif")
      .is("trashed_at", null).order("nama"),
    supabase.from("work_shifts").select("id, nama, warna, is_libur, jam_masuk, jam_pulang, branch_id, is_active")
      .order("is_libur").order("jam_masuk"),
    semua
      ? { data: [], error: null }
      : supabase.from("employee_branch_assignments").select("employee_id, effective_date, end_date").eq("branch_id", cabang),
  ]);

  // Satu orang + cabang hanya punya satu baris penugasan (primary key), jadi Map cukup.
  const penugasan = new Map(((assignmentData ?? []) as (PenugasanPeriode & { employee_id: string })[])
    .map((a) => [a.employee_id, keadaanPenugasan(a, hariIni)]));
  // Tampil bila sedang ditugaskan di sini ATAU ini cabang asalnya. Pengecualian: penugasan yang sudah
  // diakhiri di cabang ini tidak boleh hidup lagi lewat employees.branch_id yang belum diperbarui.
  const karyawan = ((empData ?? []) as (KaryawanJadwal & { branch_id?: string | null })[])
    .filter((e) => semua || penugasan.get(e.id) === "berjalan"
      || (e.branch_id === cabang && penugasan.get(e.id) !== "berakhir"))
    .map(({ id, nama, jabatan }) => ({ id, nama, jabatan }));
  const shift = (shiftData ?? []) as ShiftJadwalCabang[];
  return {
    karyawan,
    shifts: shift.filter((s) => s.is_active),
    shiftNonaktif: shift.filter((s) => !s.is_active),
    gagal: !!(e1 || e2 || e3),
  };
}

// Jadwal tersimpan untuk sekumpulan karyawan. Per 20 karyawan (20 × 37 hari < batas 1.000 baris per
// permintaan) supaya cabang besar / semua cabang tidak terpotong diam-diam. null = gagal dibaca.
export async function bacaSelJadwal(
  supabase: AnyClient, ids: string[], dari: string, sampai: string,
): Promise<SelJadwalTersimpan[] | null> {
  const potongan: string[][] = [];
  for (let i = 0; i < ids.length; i += 20) potongan.push(ids.slice(i, i + 20));
  const hasil = await Promise.all(potongan.map((p) =>
    supabase.from("employee_schedules").select("employee_id, tanggal, shift_id")
      .in("employee_id", p).gte("tanggal", dari).lte("tanggal", sampai)));
  if (hasil.some((h) => h.error)) return null;
  return hasil.flatMap((h) => (h.data ?? []) as SelJadwalTersimpan[]);
}
