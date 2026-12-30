// Karyawan & shift yang tampil di papan jadwal satu cabang. Dipakai halaman /hris/jadwal dan aksi
// "Salin dari bulan lalu" supaya yang disalin persis yang terlihat di papan.
import { keadaanPenugasan, type PenugasanPeriode } from "./employee-assignment";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type KaryawanJadwal = { id: string; nama: string; jabatan: string | null };
export type ShiftJadwalCabang = {
  id: string; nama: string; warna: string; is_libur: boolean; jam_masuk: string | null; jam_pulang: string | null;
};

export async function bacaPapanJadwal(supabase: AnyClient, cabang: string, hariIni: string): Promise<{
  karyawan: KaryawanJadwal[]; shifts: ShiftJadwalCabang[];
}> {
  const [{ data: empData }, { data: shiftData }, { data: assignmentData }] = await Promise.all([
    supabase.from("employees").select("id, nama, jabatan, branch_id").eq("status", "Aktif")
      .is("trashed_at", null).order("nama"),
    supabase.from("work_shifts").select("id, nama, warna, is_libur, jam_masuk, jam_pulang, branch_id")
      .eq("is_active", true).or(`branch_id.is.null,branch_id.eq.${cabang}`).order("is_libur").order("jam_masuk"),
    supabase.from("employee_branch_assignments").select("employee_id, effective_date, end_date").eq("branch_id", cabang),
  ]);

  // Satu orang + cabang hanya punya satu baris penugasan (primary key), jadi Map cukup.
  const penugasan = new Map(((assignmentData ?? []) as (PenugasanPeriode & { employee_id: string })[])
    .map((a) => [a.employee_id, keadaanPenugasan(a, hariIni)]));
  // Tampil bila sedang ditugaskan di sini ATAU ini cabang asalnya. Pengecualian: penugasan yang sudah
  // diakhiri di cabang ini tidak boleh hidup lagi lewat employees.branch_id yang belum diperbarui.
  const karyawan = ((empData ?? []) as (KaryawanJadwal & { branch_id?: string | null })[])
    .filter((e) => penugasan.get(e.id) === "berjalan"
      || (e.branch_id === cabang && penugasan.get(e.id) !== "berakhir"))
    .map(({ id, nama, jabatan }) => ({ id, nama, jabatan }));
  return { karyawan, shifts: (shiftData ?? []) as ShiftJadwalCabang[] };
}
