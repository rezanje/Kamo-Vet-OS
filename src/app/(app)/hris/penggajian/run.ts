// Pembuatan isi slip tidak tetap: THR/tunjangan cuti otomatis + komponen slip, per karyawan aktif.
import { readCompleteList } from "@/lib/checked-list";
import { bacaGajiPokok } from "@/lib/employee-salary";
import { komponenEfektif, type BarisKaryawan, type BarisTemplate, type KomponenMaster } from "@/lib/payslip-template";
import { bacaPayrollConfig, type ConfigPembulatan } from "@/lib/penggajian/config";
import { barisKomponenRun, susunRun, type BarisRun } from "@/lib/penggajian/run";
import { hitungThr, hitungTunjanganCuti } from "@/lib/penggajian/thr";
import { PesanGaji } from "./hitung";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Klien = any;
const MASTER = "id, nama, tipe, nominal, is_active, calculation_basis, sales_source, sales_scope, rate_percent, tipe_komponen, kena_pajak, aturan";
const satu = <T,>(r: T | T[] | null): T => { const x = Array.isArray(r) ? r[0] : r; if (!x) throw new Error("Komponen slip tidak terbaca"); return x; };
type Kaitan = { salary_components: KomponenMaster | KomponenMaster[] | null; component_id: string; nominal: number | null };

export async function buatIsiRun(s: Klien, templateId: string, tanggal: string) {
  const { data: t, error } = await s.from("payslip_templates").select("nama, periode_tipe, isi_otomatis, is_active").eq("id", templateId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!t || t.periode_tipe !== "tidak_tetap" || !t.is_active) throw new PesanGaji("Pilih slip tidak tetap yang masih aktif");
  const [config, karyawan, isi, khusus, slipTetap, isiTetap] = await Promise.all([
    bacaPayrollConfig(s),
    readCompleteList<{ id: string; nama: string; jabatan: string | null; departemen: string | null; tgl_masuk: string | null }>((a, b) => s.from("employees")
      .select("id, nama, jabatan, departemen, tgl_masuk", { count: "exact" }).eq("status", "Aktif").order("id").range(a, b), "Karyawan", { maxRows: null }),
    readCompleteList<Kaitan & { id: string; rate_percent: number | null }>((a, b) => s.from("payslip_template_components")
      .select(`id, component_id, nominal, rate_percent, salary_components(${MASTER})`, { count: "exact" }).eq("template_id", templateId).order("id").range(a, b), "Komponen slip", { maxRows: null }),
    readCompleteList<Kaitan & { id: string; employee_id: string; rate_percent_override: number | null }>((a, b) => s.from("employee_salary_components")
      .select(`id, employee_id, component_id, nominal, rate_percent_override, salary_components(${MASTER})`, { count: "exact" }).order("id").range(a, b), "Komponen karyawan", { maxRows: null }),
    readCompleteList<{ id: string; employee_id: string; template_id: string }>((a, b) => s.from("employee_payslip_templates")
      .select("id:employee_id, employee_id, template_id", { count: "exact" }).order("employee_id").range(a, b), "Slip karyawan", { maxRows: null }),
    readCompleteList<Kaitan & { id: string; template_id: string; rate_percent: number | null }>((a, b) => s.from("payslip_template_components")
      .select(`id, template_id, component_id, nominal, rate_percent, salary_components(${MASTER})`, { count: "exact" }).order("id").range(a, b), "Komponen slip tetap", { maxRows: null }),
  ]);
  if (t.isi_otomatis === "thr" && !config.thr) throw new PesanGaji("Pengaturan THR belum disimpan. Buka Atur Slip Gaji, tab THR");
  if (t.isi_otomatis === "tunjangan_cuti" && !config.tunjangan_cuti?.aktif) throw new PesanGaji("Tunjangan cuti belum diaktifkan di Atur Slip Gaji");

  const gaji = t.isi_otomatis ? await bacaGajiPokok(s, karyawan.map((k) => k.id)) : new Map<string, number>();
  const templatePer = new Map(slipTetap.map((x) => [x.employee_id, x.template_id]));
  const kaitan = (r: Kaitan & { rate_percent?: number | null; rate_percent_override?: number | null }) => ({ component_id: r.component_id, nominal: r.nominal, master: satu(r.salary_components) });
  const isiRun: BarisTemplate[] = isi.map((r) => ({ ...kaitan(r), rate_percent: r.rate_percent }));
  const idRun = new Set(isiRun.map((r) => r.component_id));
  const milik = (emp: string): BarisKaryawan[] => khusus.filter((r) => r.employee_id === emp).map((r) => ({ ...kaitan(r), rate_percent_override: r.rate_percent_override }));

  const dilewati: string[] = [], slips: { employee_id: string; baris: BarisRun[]; bruto_pajak: number; total: number }[] = [];
  for (const k of [...karyawan].sort((a, b) => a.nama.localeCompare(b.nama, "id-ID"))) {
    const sendiri = milik(k.id), baris: BarisRun[] = [];
    if (t.isi_otomatis) {
      const bulanan = komponenEfektif(isiTetap.filter((r) => r.template_id === templatePer.get(k.id)).map((r) => ({ ...kaitan(r), rate_percent: r.rate_percent })), sendiri);
      const tunjanganTetap = bulanan.filter((e) => e.master.tipe === "tunjangan" && e.master.calculation_basis === "fixed" && (e.master.tipe_komponen ?? "tetap") === "tetap").reduce((a, e) => a + e.nominal, 0);
      const dasar = { masuk: k.tgl_masuk, tanggal, gajiPokok: Number(gaji.get(k.id) ?? 0), tunjanganTetap };
      const h = t.isi_otomatis === "thr" ? hitungThr({ config: config.thr!, karyawan: { id: k.id, jabatan: k.jabatan, departemen: k.departemen }, ...dasar }) : hitungTunjanganCuti({ config: config.tunjangan_cuti!, ...dasar });
      if (h.nilai <= 0) { dilewati.push(`${k.nama} (${dasar.gajiPokok || !k.tgl_masuk ? h.keterangan : "gaji pokok kosong"})`); continue; }
      baris.push({ id: t.isi_otomatis, nama: t.isi_otomatis === "thr" ? "Tunjangan Hari Raya" : "Tunjangan Cuti", tipe: "tunjangan", nominal: h.nilai, otomatis: h.nilai, kenaPajak: t.isi_otomatis === "thr" || config.tunjangan_cuti!.kenaPajak, asal: "auto", keterangan: h.keterangan });
    }
    try { baris.push(...komponenEfektif(isiRun, sendiri.filter((r) => idRun.has(r.component_id))).map(barisKomponenRun)); }
    catch (e) { throw new PesanGaji((e as Error).message); }
    const x = susun(baris, config.pembulatan, k.nama);
    slips.push({ employee_id: k.id, baris: x.baris, bruto_pajak: x.brutoPajak, total: x.total });
  }
  return { nama: t.nama as string, slips, dilewati: dilewati.length ? `Dilewati ${dilewati.length} orang: ${dilewati.slice(0, 8).join("; ")}${dilewati.length > 8 ? "; dan lainnya" : ""}` : "" };
}

function susun(baris: BarisRun[], bulat: ConfigPembulatan | undefined, nama = "") {
  try { return susunRun(baris, bulat); } catch (e) { throw new PesanGaji(`${nama ? `${nama}: ` : ""}${(e as Error).message}`); }
}
export async function simpanIsiRun(s: Klien, slipId: string, baris: BarisRun[], bulat: ConfigPembulatan | undefined, cek: (r: { error: { message: string } | null }) => unknown) {
  const x = susun(baris, bulat);
  cek(await s.from("payroll_run_slips").update({ baris: x.baris, bruto_pajak: x.brutoPajak, total: x.total }).eq("id", slipId));
}
