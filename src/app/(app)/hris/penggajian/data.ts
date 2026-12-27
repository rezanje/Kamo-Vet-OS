// Pembacaan data layar payroll (dashboard, kelompok slip, slip tidak tetap, ekspor).
import { readCompleteList } from "@/lib/checked-list";
import type { BarisRun } from "@/lib/penggajian/run";
import { nomorSlip, tampilkanRun, tampilkanSlip, type PayrollBaris, type SlipTampil } from "@/lib/penggajian/tampilan";
import { rentangSlip } from "@/lib/penggajian/tanggal";
import type { RincianHitung } from "@/lib/penggajian/susun-slip";
import type { ProfilIsian } from "./slip-actions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Klien = any;
type Rel<T> = T | T[] | null;
export const satu = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? r[0] ?? null : r);
type Orang = { nama: string; nik: string | null; jabatan: string | null; departemen: string | null; status: string; branches: Rel<{ name: string }> };
const ORANG = "employees(nama, nik, jabatan, departemen, status, branches!employees_branch_id_fkey(name))";
export const TANPA_SLIP = "tanpa";
export const NAMA_TANPA_SLIP = "Gaji Bulanan (tanpa slip khusus)";

export type StatusSlip = "belum" | "siap" | "dibayar";
export type Lampiran = { id: string; nama: string; ukuran: number };
export type KaryawanSlip = {
  slipId: string; employeeId: string; nomor: string; nama: string; nik: string | null; jabatan: string | null; departemen: string | null; cabang: string | null; aktif: boolean;
  grup: string; dibayar: boolean; slip: SlipTampil; catatan: string | null; profil: ProfilIsian; hitung: RincianHitung; lampiran: Lampiran[]; hadir: string | null; brutoPajak: number;
};
export type OrangGrup = { id: string; nama: string; jabatan: string | null; departemen: string | null; cabang: string | null; aktif: boolean; total: number; status: StatusSlip; perhatian: boolean };
export type Grup = { kunci: string; nama: string; jenis: "tetap" | "tidak_tetap"; awal: string; akhir: string; orang: OrangGrup[]; href: string };

type ProfilRow = { id: string; bank_nama: string | null; bank_rekening: string | null; bank_atas_nama: string | null; ptkp: string | null; wp_luar_negeri: boolean; ikut_kesehatan: boolean; ikut_ketenagakerjaan: boolean; ikut_pensiun: boolean; bpjs_ump_provinsi: string | null; bpjs_basis_lain: string | null; tgl_berhenti: string | null };
const profilDari = (employeeId: string, p?: ProfilRow): ProfilIsian => ({
  employeeId, bankNama: p?.bank_nama ?? "", bankRekening: p?.bank_rekening ?? "", bankAtasNama: p?.bank_atas_nama ?? "", ptkp: p?.ptkp ?? "", luarNegeri: p?.wp_luar_negeri ?? false,
  kesehatan: p?.ikut_kesehatan ?? true, ketenagakerjaan: p?.ikut_ketenagakerjaan ?? true, pensiun: p?.ikut_pensiun ?? true, umpProvinsi: p?.bpjs_ump_provinsi ?? "", basisLain: p?.bpjs_basis_lain ?? "", tglBerhenti: p?.tgl_berhenti ?? null,
});
export const bacaProfil = (s: Klien) => readCompleteList<ProfilRow>((a, b) => s.from("employee_payroll_profiles")
  .select("id:employee_id, bank_nama, bank_rekening, bank_atas_nama, ptkp, wp_luar_negeri, ikut_kesehatan, ikut_ketenagakerjaan, ikut_pensiun, bpjs_ump_provinsi, bpjs_basis_lain, tgl_berhenti", { count: "exact" })
  .order("employee_id").range(a, b), "Data payroll karyawan", { maxRows: null });

async function bacaLampiran(s: Klien, kolom: "payroll_id" | "run_slip_id", ids: string[]) {
  const out = new Map<string, Lampiran[]>();
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await readCompleteList<Lampiran & Record<string, string>>((a, b) => s.from("payroll_attachments").select(`id, nama, ukuran, ${kolom}`, { count: "exact" })
      .in(kolom, ids.slice(i, i + 100)).order("id").range(a, b), "Lampiran slip", { maxRows: null });
    for (const r of rows) out.set(r[kolom], [...(out.get(r[kolom]) ?? []), { id: r.id, nama: r.nama, ukuran: r.ukuran }]);
  }
  return out;
}
const urutNama = (a: KaryawanSlip, b: KaryawanSlip) => a.nama.localeCompare(b.nama, "id-ID") || a.slipId.localeCompare(b.slipId);

export async function muatSlipBulanan(s: Klien, periode: string, lengkap = true): Promise<KaryawanSlip[]> {
  const [rows, profil] = await Promise.all([
    readCompleteList<PayrollBaris & { employees: Rel<Orang> }>((a, b) => s.from("payrolls")
      .select(`id, employee_id, status, gaji_pokok, total, upah_lembur, jam_lembur, komisi, reimburse, penyesuaian, potongan_telat, potongan_bolos, menit_telat, hari_bolos, hari_kerja, hari_hadir, cicilan_kasbon, dibayar_tunai, catatan, component_breakdown, rincian_hitung, ${ORANG}`, { count: "exact" })
      .eq("periode", periode).order("id").range(a, b), "Slip gaji", { maxRows: null }),
    lengkap ? bacaProfil(s) : Promise.resolve([]),
  ]);
  const lampiran = lengkap ? await bacaLampiran(s, "payroll_id", rows.map((r) => r.id)) : new Map<string, Lampiran[]>();
  const p = new Map(profil.map((x) => [x.id, x]));
  return rows.map((r): KaryawanSlip => {
    const o = satu(r.employees), h = r.rincian_hitung ?? {};
    return { slipId: r.id, employeeId: r.employee_id, nomor: nomorSlip(periode, r.id), nama: o?.nama ?? "—", nik: o?.nik ?? null, jabatan: o?.jabatan ?? null, departemen: o?.departemen ?? null,
      cabang: satu(o?.branches ?? null)?.name ?? null, aktif: o?.status === "Aktif", grup: h.slip?.id ?? TANPA_SLIP, dibayar: r.status === "final", slip: tampilkanSlip(r), catatan: r.catatan, profil: profilDari(r.employee_id, p.get(r.employee_id)),
      hitung: h, lampiran: lampiran.get(r.id) ?? [], hadir: `${r.hari_hadir}/${r.hari_kerja} hari`, brutoPajak: h.pph?.bruto ?? 0 };
  }).sort(urutNama);
}

export type Run = { id: string; nama: string; awal: string; akhir: string; periode: string; status: "draft" | "final"; isi: string | null };
export async function muatRun(s: Klien, id: string): Promise<{ run: Run; rows: KaryawanSlip[] } | null> {
  const { data, error } = await s.from("payroll_runs").select("id, nama, awal, akhir, periode, status, payslip_templates(isi_otomatis)").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const run: Run = { ...data, isi: satu(data.payslip_templates as Rel<{ isi_otomatis: string | null }>)?.isi_otomatis ?? null };
  type R = { id: string; employee_id: string; baris: BarisRun[]; total: number; bruto_pajak: number; dibayar_tunai: number; catatan: string | null; employees: Rel<Orang> };
  const [rows, profil] = await Promise.all([
    readCompleteList<R>((a, b) => s.from("payroll_run_slips").select(`id, employee_id, baris, total, bruto_pajak, dibayar_tunai, catatan, ${ORANG}`, { count: "exact" }).eq("run_id", id).order("id").range(a, b), "Slip tidak tetap", { maxRows: null }),
    bacaProfil(s),
  ]);
  const lampiran = await bacaLampiran(s, "run_slip_id", rows.map((r) => r.id)), p = new Map(profil.map((x) => [x.id, x]));
  return { run, rows: rows.map((r): KaryawanSlip => {
    const o = satu(r.employees);
    return { slipId: r.id, employeeId: r.employee_id, nomor: nomorSlip(run.periode, r.id, "SLIPK"), nama: o?.nama ?? "—", nik: o?.nik ?? null, jabatan: o?.jabatan ?? null, departemen: o?.departemen ?? null,
      cabang: satu(o?.branches ?? null)?.name ?? null, aktif: o?.status === "Aktif", grup: id, dibayar: run.status === "final", slip: tampilkanRun(r), catatan: r.catatan, profil: profilDari(r.employee_id, p.get(r.employee_id)), hitung: {},
      lampiran: lampiran.get(r.id) ?? [], hadir: null, brutoPajak: Number(r.bruto_pajak) };
  }).sort(urutNama) };
}

export type SlipMaster = { id: string; nama: string; periode_tipe: "tetap" | "tidak_tetap"; jangka: string; tanggal_mulai: number; cutoff_hari: number | null; isi_otomatis: "thr" | "tunjangan_cuti" | null; is_active: boolean };
export const bacaSlipMaster = (s: Klien) => readCompleteList<SlipMaster>((a, b) => s.from("payslip_templates")
  .select("id, nama, periode_tipe, jangka, tanggal_mulai, cutoff_hari, isi_otomatis, is_active", { count: "exact" }).order("nama").order("id").range(a, b), "Slip gaji", { maxRows: null });
export const bacaSlipKaryawan = (s: Klien) => readCompleteList<{ id: string; template_id: string }>((a, b) => s.from("employee_payslip_templates")
  .select("id:employee_id, template_id", { count: "exact" }).order("employee_id").range(a, b), "Slip karyawan", { maxRows: null });
export type KaryawanAktif = { id: string; nama: string; nik: string | null; jabatan: string | null; departemen: string | null; tgl_masuk: string | null; branches: Rel<{ name: string }> };
export const bacaKaryawanAktif = async (s: Klien) => (await readCompleteList<KaryawanAktif>((a, b) => s.from("employees")
  .select("id, nama, nik, jabatan, departemen, tgl_masuk, branches!employees_branch_id_fkey(name)", { count: "exact" }).eq("status", "Aktif").order("id").range(a, b), "Karyawan aktif", { maxRows: null })).sort((a, b) => a.nama.localeCompare(b.nama, "id-ID"));

export async function muatDashboard(s: Klien, periode: string) {
  const [rows, slip, kaitan, aktif, runs] = await Promise.all([
    muatSlipBulanan(s, periode, false), bacaSlipMaster(s), bacaSlipKaryawan(s), bacaKaryawanAktif(s),
    readCompleteList<Run & { payroll_run_slips: { total: number; employee_id: string; employees: Rel<Orang> }[] }>((a, b) => s.from("payroll_runs")
      .select(`id, nama, awal, akhir, periode, status, payroll_run_slips(total, employee_id, ${ORANG})`, { count: "exact" })
      .eq("periode", periode).order("id").range(a, b), "Slip tidak tetap", { maxRows: null }),
  ]);
  const slipPer = new Map(kaitan.map((k) => [k.id, k.template_id])), perGrup = new Map<string, KaryawanSlip[]>();
  for (const r of rows) perGrup.set(r.grup, [...(perGrup.get(r.grup) ?? []), r]);
  const grup: Grup[] = [...perGrup].map(([kunci, isi]) => {
    const h = isi[0].hitung.slip, r = h ?? rentangSlip(periode, 1);
    return { kunci, nama: h?.nama ?? NAMA_TANPA_SLIP, jenis: "tetap", awal: r.awal, akhir: r.akhir, href: `/hris/penggajian/kelompok?periode=${periode}&grup=${kunci}`,
      orang: isi.map((x) => ({ id: x.employeeId, nama: x.nama, jabatan: x.jabatan, departemen: x.departemen, cabang: x.cabang, aktif: x.aktif, total: x.slip.total, status: x.dibayar ? "dibayar" : "siap", perhatian: !!x.hitung.peringatan?.some((p) => p.blokir) })) };
  });
  // Belum di-generate: tetap ditampilkan supaya kelihatan siapa yang belum punya slip bulan ini.
  const punya = new Set(rows.map((r) => r.employeeId)), terkunci = rows.length > 0 && rows.every((r) => r.dibayar);
  const belum = terkunci ? [] : aktif.filter((k) => !punya.has(k.id));
  for (const kunci of new Set(belum.map((k) => slipPer.get(k.id) ?? TANPA_SLIP))) {
    const m = slip.find((x) => x.id === kunci);
    grup.push({ kunci: `belum:${kunci}`, nama: m?.nama ?? NAMA_TANPA_SLIP, jenis: "tetap", ...rentangSlip(periode, m?.tanggal_mulai ?? 1), href: "",
      orang: belum.filter((k) => (slipPer.get(k.id) ?? TANPA_SLIP) === kunci).map((k) => ({ id: k.id, nama: k.nama, jabatan: k.jabatan, departemen: k.departemen, cabang: satu(k.branches)?.name ?? null, aktif: true, total: 0, status: "belum", perhatian: false })) });
  }
  for (const r of runs) grup.push({ kunci: r.id, nama: r.nama, jenis: "tidak_tetap", awal: r.awal, akhir: r.akhir, href: `/hris/penggajian/khusus/${r.id}`,
    orang: r.payroll_run_slips.map((x) => { const o = satu(x.employees); return { id: x.employee_id, nama: o?.nama ?? "—", jabatan: o?.jabatan ?? null, departemen: o?.departemen ?? null, cabang: satu(o?.branches ?? null)?.name ?? null, aktif: o?.status === "Aktif", total: Number(x.total), status: r.status === "final" ? "dibayar" : "siap", perhatian: false }; }) });
  return { grup, sudahDibuat: rows.length > 0, terkunci, slipTidakTetap: slip.filter((x) => x.periode_tipe === "tidak_tetap" && x.is_active).map((x) => ({ id: x.id, nama: x.nama })) };
}
