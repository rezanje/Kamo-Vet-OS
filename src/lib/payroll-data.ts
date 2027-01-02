// Pengumpul data penggajian: menarik jadwal, absensi, cuti, lembur, komponen,
// kasbon, dan reimburse untuk satu periode lalu menyusunnya jadi input hitungan.
// Dipisah dari server action supaya layar "Hitung" dan "Sahkan" memakai sumber
// angka yang sama persis.

import { bacaGajiPokok } from "./employee-salary";
import type { HariJadwal, InputGaji, RincianGaji } from "./payroll";
import { getAturanGaji } from "./payroll-aturan";
import { komisiPeriode } from "./komisi-data";
import { tanggalTertutupCuti, type CutiDisetujui } from "./cuti";
import { assertServiceAttributionReady } from "./commission-readiness";
import { readCompleteList } from "./checked-list";
import { hitungKomponenOmzet, type TurnoverComponent } from "./payroll-turnover";
import { insentifMinusDinolkan, komisiUntukSlip, komponenInsentifDokter, type InsentifGaji } from "./insentif-dokter-gaji";
import { bacaPayrollConfig } from "./penggajian/config";
import { hariBekerja, hitungProrata, profilProrata, tarifBolosProrata } from "./penggajian/prorata";
import { hitungKomponenSlip, susunSlip, tanggalDibayarPerShift, type BarisManual, type BarisRincian, type Isian, type ProfilGaji, type RincianHitung } from "./penggajian/susun-slip";
import { rentangSlip } from "./penggajian/tanggal";
import { hariIniWIB } from "./tanggal";
import { komponenEfektif, type BarisKaryawan, type BarisTemplate, type KomponenMaster } from "./payslip-template";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type BarisGaji = {
  employeeId: string;
  nama: string;
  jabatan: string | null;
  rincian: RincianGaji;
  componentBreakdown: BarisRincian[];
  rincianHitung: RincianHitung;
  /** Insentif dokter periode ini (0 bila bukan dokter berkategori); sudah termasuk di rincian.tunjangan. */
  insentifDokter: number;
  /** Komisi Penjual dokter berkategori insentif yang TIDAK dibayar (default tidak dobel). */
  komisiDilewati: number;
  /** Insentif minus yang dinolkan (tidak memotong gaji). */
  insentifMinus: number;
  /** Cicilan periode ini per kasbon — satu karyawan bisa punya lebih dari satu utang. */
  cicilanKasbon: { id?: string; jumlah: number }[];
  reimburseIds: string[];
};

type KaryawanDir = { id: string; nama: string; jabatan: string | null; branch_id: string | null; departemen?: string | null; tgl_masuk?: string | null };
const KOLOM_KARYAWAN = "id, nama, jabatan, branch_id, departemen, tgl_masuk";

export const akhirBulan = (periode: string): string => {
  const [thn, bln] = periode.split("-").map(Number);
  return `${periode}-${String(new Date(thn, bln, 0).getDate()).padStart(2, "0")}`;
};

/** Payroll must never turn a failed or truncated source read into a zero amount. */
async function readEmployeeRows(ids: string[], label: string, query: (batch: string[]) => AnyClient) {
  const rows: { id: string }[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    const ordered = query(ids.slice(start, start + 100)).order("id");
    rows.push(...await readCompleteList<{ id: string }>((from, to) => ordered.range(from, to), label, { maxRows: null }));
  }
  return rows;
}

export async function kumpulkanDataGaji(
  supabase: AnyClient,
  periode: string,
  penyesuaianPer: Map<string, number> = new Map(),
  /** Hasil insentifDokterUntukGaji untuk periode yang sama; layar penggajian selalu mengisinya. */
  insentifDokterPer: ReadonlyMap<string, InsentifGaji> = new Map(),
  /** Batasi ke karyawan tertentu (menghitung ulang satu slip setelah isiannya diubah). */
  hanya?: ReadonlySet<string>,
): Promise<BarisGaji[]> {
  const akhir = akhirBulan(periode);

  const [aturan, karyawanAktif, komisi] = await Promise.all([
    getAturanGaji(supabase),
    readCompleteList<KaryawanDir>((from, to) => supabase
      .from("employees").select(KOLOM_KARYAWAN, { count: "exact" })
      .eq("status", "Aktif").order("id").range(from, to), "Karyawan penggajian", { maxRows: null }),
    komisiPeriode(supabase, periode),
  ]);
  assertServiceAttributionReady(komisi.baris ?? []);
  const [config, profilData, templateData] = await Promise.all([
    bacaPayrollConfig(supabase),
    readCompleteList<ProfilGaji & { id: string }>((from, to) => supabase.from("employee_payroll_profiles")
      .select("id:employee_id, employee_id, ptkp, wp_luar_negeri, ikut_kesehatan, ikut_ketenagakerjaan, ikut_pensiun, bpjs_ump_provinsi, bpjs_basis_lain, tgl_berhenti", { count: "exact" })
      .order("employee_id").range(from, to), "Data payroll karyawan", { maxRows: null }),
    readCompleteList<{ id: string; nama: string; tanggal_mulai: number; cutoff_hari: number | null }>((from, to) => supabase.from("payslip_templates")
      .select("id, nama, tanggal_mulai, cutoff_hari", { count: "exact" }).order("id").range(from, to), "Slip gaji", { maxRows: null }),
  ]);
  const komisiPer = new Map(komisi.hasil.map((h) => [h.employeeId, h.komisi]));
  const profilPer = new Map(profilData.map((p) => [p.employee_id, p]));
  const templateMeta = new Map(templateData.map((t) => [t.id, t]));
  // Periode slip boleh mulai bulan lalu (mis. 26 s/d 25): sumber dibaca dari tanggal paling awal, lalu disaring per karyawan.
  const awal = templateData.reduce((min, t) => { const a = rentangSlip(periode, t.tanggal_mulai).awal; return a < min ? a : min; }, `${periode}-01`);
  // Berhenti di tengah periode: karyawan sudah Nonaktif tetapi gaji pro ratanya masih harus dibayar (hanya bila Pro Rata aktif).
  const berhentiIds = config.prorata?.aktif
    ? profilData.filter((p) => p.tgl_berhenti && p.tgl_berhenti >= awal && p.tgl_berhenti <= akhir).map((p) => p.employee_id) : [];
  const karyawanBerhenti = berhentiIds.length
    ? await readEmployeeRows(berhentiIds, "Karyawan berhenti", batch => supabase.from("employees")
      .select(KOLOM_KARYAWAN, { count: "exact" }).in("id", batch)) as KaryawanDir[] : [];
  const dirPer = new Map([...karyawanAktif, ...karyawanBerhenti].map((k) => [k.id, k]));
  const karyawanDir = [...dirPer.values()].filter((k) => !hanya || hanya.has(k.id));
  if (karyawanDir.length === 0) return [];
  const gajiPer = await bacaGajiPokok(supabase, karyawanDir.map((k) => k.id));
  const karyawan = karyawanDir.map((k) => ({ ...k, gaji_pokok: gajiPer.get(k.id) ?? 0 }));
  karyawan.sort((a, b) => a.nama.localeCompare(b.nama, "id-ID") || a.id.localeCompare(b.id));

  const ids = karyawan.map((k) => k.id);

  const KOMPONEN = "nama, tipe, nominal, is_active, calculation_basis, sales_source, sales_scope, rate_percent, tipe_komponen, kena_pajak, aturan";
  const [
    jadwalData, absenData, cutiData,
    lemburData, kompData, kasbonData, reimData, templateLinkData,
    isianData, manualData, perubahanData, slipLainData,
  ] = await Promise.all([
    readEmployeeRows(ids, "Jadwal penggajian", batch => supabase.from("employee_schedules")
      .select("id, employee_id, tanggal, shift_id, work_shifts(nama, branch_id, is_libur, jam_masuk, jam_pulang)", { count: "exact" })
      .in("employee_id", batch).gte("tanggal", awal).lte("tanggal", akhir)),
    readEmployeeRows(ids, "Absensi penggajian", batch => supabase.from("attendance")
      .select("id, employee_id, tanggal, jam_masuk, jam_pulang, branch_id", { count: "exact" })
      .in("employee_id", batch).gte("tanggal", awal).lte("tanggal", akhir)),
    readEmployeeRows(ids, "Cuti penggajian", batch => supabase.from("leave_requests")
      .select("id, employee_id, jenis, tanggal_mulai, tanggal_selesai, tanggal_alfa, status", { count: "exact" })
      .in("employee_id", batch).eq("status", "Disetujui")),
    readEmployeeRows(ids, "Lembur penggajian", batch => supabase.from("overtime_requests")
      .select("id, employee_id, tanggal, jam", { count: "exact" })
      .in("employee_id", batch).eq("status", "Disetujui").gte("tanggal", awal).lte("tanggal", akhir)),
    readEmployeeRows(ids, "Komponen penggajian", batch => supabase.from("employee_salary_components")
      .select(`id, employee_id, component_id, nominal, rate_percent_override, salary_components(${KOMPONEN})`, { count: "exact" })
      .in("employee_id", batch)),
    readEmployeeRows(ids, "Kasbon penggajian", batch => supabase.from("cash_advances")
      .select("id, employee_id, jumlah, tenor_bulan, cash_advance_installments(jumlah)", { count: "exact" })
      .in("employee_id", batch).eq("status", "Disetujui")),
    // Reimburse yang sudah disetujui tapi belum pernah ikut dibayar di periode mana pun.
    readEmployeeRows(ids, "Reimburse penggajian", batch => supabase.from("reimbursements")
      .select("id, employee_id, jumlah", { count: "exact" })
      .in("employee_id", batch).eq("status", "Disetujui").is("paid_periode", null)),
    // H02: one payslip template per employee (optional).
    readEmployeeRows(ids, "Template slip penggajian", batch => supabase.from("employee_payslip_templates")
      .select("id, employee_id, template_id", { count: "exact" })
      .in("employee_id", batch)),
    // Isian HR di slip periode ini; tidak hilang saat dihitung ulang.
    readEmployeeRows(ids, "Isian slip", batch => supabase.from("payroll_overrides")
      .select("id, employee_id, kunci, pengali, nominal, catatan", { count: "exact" })
      .in("employee_id", batch).eq("periode", periode)),
    readEmployeeRows(ids, "Komponen manual slip", batch => supabase.from("payroll_manual_lines")
      .select("id, employee_id, tipe, nama, nominal, kena_pajak, catatan", { count: "exact" })
      .in("employee_id", batch).eq("periode", periode)),
    config.prorata?.aktif ? readEmployeeRows(ids, "Perubahan gaji", batch => supabase.from("payroll_salary_changes")
      .select("id, employee_id, berlaku, gaji_lama", { count: "exact" })
      .in("employee_id", batch).gte("berlaku", awal).lte("berlaku", akhir)) : Promise.resolve([]),
    // THR/bonus di bulan yang sama digabung ke bruto PPh 21 bulan itu.
    config.pajak?.aktif ? readEmployeeRows(ids, "Slip tidak tetap", batch => supabase.from("payroll_run_slips")
      .select("id, employee_id, bruto_pajak, payroll_runs!inner(periode)", { count: "exact" })
      .in("employee_id", batch).eq("payroll_runs.periode", periode)) : Promise.resolve([]),
  ]);

  type Shift = { nama?: string; branch_id?: string | null; is_libur: boolean; jam_masuk: string | null; jam_pulang?: string | null };
  type ShiftRel = Shift | Shift[] | null;
  const satu = <T,>(r: T | T[] | null): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

  // H02: slip (template) karyawan menentukan rentang tanggal periodenya.
  const templatePer = new Map((templateLinkData as unknown as { employee_id: string; template_id: string }[])
    .map((row) => [row.employee_id, row.template_id]));
  const kelompokPer = <T extends { employee_id: string }>(rows: unknown) => {
    const m = new Map<string, T[]>();
    for (const r of rows as T[]) { const a = m.get(r.employee_id); if (a) a.push(r); else m.set(r.employee_id, [r]); }
    return m;
  };
  const isianPer = kelompokPer<Isian & { employee_id: string }>(isianData);
  const manualPer = kelompokPer<BarisManual & { employee_id: string }>(manualData);
  const perubahanPer = kelompokPer<{ employee_id: string; berlaku: string; gaji_lama: number }>(perubahanData);
  const slipLainPer = kelompokPer<{ employee_id: string; bruto_pajak: number }>(slipLainData);
  const rentangPer = new Map(karyawan.map((k) => {
    const r = rentangSlip(periode, templateMeta.get(templatePer.get(k.id) ?? "")?.tanggal_mulai ?? 1);
    const berhenti = profilPer.get(k.id)?.tgl_berhenti ?? null;
    // Hanya hari yang masih/ sudah bekerja yang dihitung hadir atau bolos (saat Pro Rata aktif).
    const aturanProrata = config.prorata?.aktif ? profilProrata(config.prorata, { id: k.id, jabatan: k.jabatan, departemen: k.departemen ?? null }) : null;
    const bekerja = aturanProrata ? hariBekerja(aturanProrata, r.awal, r.akhir, k.tgl_masuk ?? null, berhenti) : () => true;
    return [k.id, { ...r, berhenti, bekerja, aturanProrata, dalam: (t: string) => t >= r.awal && t <= r.akhir }];
  }));

  const jadwalPer = new Map<string, (HariJadwal & { jamPulang: string | null; shiftId: string | null; shiftNama: string | null; shiftBranchId: string | null })[]>();
  for (const j of jadwalData as unknown as { employee_id: string; tanggal: string; shift_id?: string; work_shifts: ShiftRel }[]) {
    if (!rentangPer.get(j.employee_id)!.dalam(j.tanggal)) continue;
    const s = satu(j.work_shifts);
    if (!s) throw new Error("Shift jadwal penggajian belum dapat diverifikasi. Coba muat ulang.");
    const arr = jadwalPer.get(j.employee_id) ?? [];
    arr.push({ tanggal: j.tanggal, isLibur: !!s?.is_libur, jamMasuk: s?.jam_masuk ?? null, jamPulang: s?.jam_pulang ?? null, shiftId: j.shift_id ?? null, shiftNama: s.nama ?? null, shiftBranchId: s.branch_id ?? null });
    jadwalPer.set(j.employee_id, arr);
  }

  const absenPer = new Map<string, { tanggal: string; jamMasuk: string | null; jamPulang: string | null; branchId: string | null }[]>();
  for (const a of absenData as unknown as { employee_id: string; tanggal: string; jam_masuk: string | null; jam_pulang?: string | null; branch_id?: string | null }[]) {
    if (!rentangPer.get(a.employee_id)!.dalam(a.tanggal)) continue;
    const arr = absenPer.get(a.employee_id) ?? [];
    arr.push({ tanggal: a.tanggal, jamMasuk: a.jam_masuk, jamPulang: a.jam_pulang ?? null, branchId: a.branch_id ?? null });
    absenPer.set(a.employee_id, arr);
  }

  const cutiPer = new Map<string, string[]>();
  // Izin tanpa jatah cukup menyimpan tanggal_alfa: tanggal itu tetap bolos (potong gaji).
  for (const c of cutiData as unknown as CutiDisetujui[]) {
    const arr = cutiPer.get(c.employee_id) ?? [];
    arr.push(...tanggalTertutupCuti(c));
    cutiPer.set(c.employee_id, arr);
  }

  const lemburPer = new Map<string, { tanggal: string; jam: number }[]>();
  for (const l of lemburData as unknown as { employee_id: string; tanggal: string; jam: number }[]) {
    if (!rentangPer.get(l.employee_id)!.dalam(l.tanggal)) continue;
    lemburPer.set(l.employee_id, [...(lemburPer.get(l.employee_id) ?? []), { tanggal: l.tanggal, jam: Number(l.jam) }]);
  }

  // H02: template rows for the templates linked to these employees.
  const templateIds = [...new Set(templatePer.values())];
  const templateRows: { template_id: string; component_id: string; nominal: number | null; rate_percent: number | null; salary_components: KomponenMaster | KomponenMaster[] | null }[] = [];
  for (let start = 0; start < templateIds.length; start += 100) {
    const batch = templateIds.slice(start, start + 100);
    templateRows.push(...await readCompleteList<typeof templateRows[number] & { id: string }>((from, to) => supabase
      .from("payslip_template_components")
      .select(`id, template_id, component_id, nominal, rate_percent, salary_components(${KOMPONEN})`, { count: "exact" })
      .in("template_id", batch).order("id").range(from, to), "Komponen template slip", { maxRows: null }));
  }
  const masterOf = (rel: KomponenMaster | KomponenMaster[] | null): KomponenMaster => {
    const c = satu(rel);
    if (!c) throw new Error("Komponen penggajian belum dapat diverifikasi. Coba muat ulang.");
    return c;
  };
  const templateKomp = new Map<string, BarisTemplate[]>();
  for (const row of templateRows) {
    const arr = templateKomp.get(row.template_id) ?? [];
    arr.push({ component_id: row.component_id, nominal: row.nominal, rate_percent: row.rate_percent, master: masterOf(row.salary_components) });
    templateKomp.set(row.template_id, arr);
  }
  const karyawanKomp = new Map<string, BarisKaryawan[]>();
  for (const k of kompData as unknown as { employee_id: string; component_id: string; nominal: number | null; rate_percent_override: number | null; salary_components: KomponenMaster | KomponenMaster[] | null }[]) {
    const arr = karyawanKomp.get(k.employee_id) ?? [];
    arr.push({ component_id: k.component_id, nominal: k.nominal, rate_percent_override: k.rate_percent_override, master: masterOf(k.salary_components) });
    karyawanKomp.set(k.employee_id, arr);
  }

  const branchPer = new Map(karyawan.map(k => [k.id, k.branch_id]));
  const komponenKaryawan = (employeeId: string) => {
    const templateId = templatePer.get(employeeId);
    return komponenEfektif(templateId ? templateKomp.get(templateId) ?? [] : [], karyawanKomp.get(employeeId) ?? []).map((e) => {
      const c = e.master;
      // Monetary values apply only to fixed components; turnover components use their rate.
      const turnover = c.calculation_basis === "net_turnover"
        // Employee scope credits performers like commission does (split share / both full),
        // so it reads the per-actor calculation rows; branch/all scopes count each source line once.
        ? hitungKomponenOmzet(c.sales_scope === "employee" ? komisi.barisHitung ?? komisi.baris : komisi.baris, {
          source: c.sales_source as TurnoverComponent["source"], scope: c.sales_scope as TurnoverComponent["scope"],
          ratePercent: e.ratePercent,
        }, employeeId, branchPer.get(employeeId) ?? null)
        : null;
      return { ...e, turnover };
    });
  };

  // SEMUA kasbon berjalan per karyawan, bukan satu. Dulu memakai `set` di dalam
  // loop sehingga hanya kasbon terakhir yang terbaca — utang lainnya diam-diam
  // tidak pernah dipotong dari gaji.
  const kasbonPer = new Map<string, { id: string; jumlah: number; tenor: number; sudahDibayar: number }[]>();
  for (const k of (kasbonData ?? []) as {
    id: string; employee_id: string; jumlah: number; tenor_bulan: number;
    cash_advance_installments: { jumlah: number }[] | null;
  }[]) {
    const arr = kasbonPer.get(k.employee_id) ?? [];
    arr.push({
      id: k.id,
      jumlah: Number(k.jumlah),
      tenor: k.tenor_bulan,
      sudahDibayar: (k.cash_advance_installments ?? []).reduce((a, i) => a + Number(i.jumlah), 0),
    });
    kasbonPer.set(k.employee_id, arr);
  }

  const reimPer = new Map<string, { ids: string[]; total: number }>();
  for (const r of (reimData ?? []) as { id: string; employee_id: string; jumlah: number }[]) {
    const cur = reimPer.get(r.employee_id) ?? { ids: [], total: 0 };
    cur.ids.push(r.id);
    cur.total += Number(r.jumlah);
    reimPer.set(r.employee_id, cur);
  }

  const hariIni = hariIniWIB();
  return karyawan.map((k) => {
    const kasbon = kasbonPer.get(k.id) ?? [];
    const reim = reimPer.get(k.id) ?? { ids: [], total: 0 };
    const rentang = rentangPer.get(k.id)!;
    const slip = templateMeta.get(templatePer.get(k.id) ?? "");
    const profil = profilPer.get(k.id);
    const jadwalAsli = jadwalPer.get(k.id) ?? [];
    const jadwal = jadwalAsli.filter((h) => rentang.bekerja(h.tanggal));
    const absen = absenPer.get(k.id) ?? [];
    const libur = new Map(jadwalAsli.map((h) => [h.tanggal, h.isLibur]));
    const isian = new Map((isianPer.get(k.id) ?? []).map((x) => [x.kunci, x]));

    // Gaji pokok yang diketik HR di slip = angka akhir (tidak dipro rata lagi); basis BPJS/lembur tetap gaji master.
    const gajiPenuh = Number(k.gaji_pokok), gajiDiketik = isian.get("gaji_pokok")?.nominal ?? null;
    const prorata = rentang.aturanProrata && gajiDiketik === null
      ? hitungProrata({ config: rentang.aturanProrata, gajiPokok: gajiPenuh, awal: rentang.awal, akhir: rentang.akhir, masuk: k.tgl_masuk ?? null, berhenti: rentang.berhenti,
        perubahan: (perubahanPer.get(k.id) ?? []).map((p) => ({ berlaku: p.berlaku, gajiLama: Number(p.gaji_lama) })), libur })
      : null;
    const gajiPokok = gajiDiketik !== null ? Number(gajiDiketik) : prorata?.nilai ?? gajiPenuh;
    const master = komponenKaryawan(k.id);
    const komponen = hitungKomponenSlip({
      komponen: master, manual: manualPer.get(k.id) ?? [], isian, gajiPokok, jadwal, absen, akhir: rentang.akhir,
      cutoffHari: slip?.cutoff_hari ?? null, telatMulai: aturan.telat_mulai_menit,
      hariIni, utuh: !(k.tgl_masuk && k.tgl_masuk > rentang.awal) && !(rentang.berhenti && rentang.berhenti < rentang.akhir),
    });
    // Insentif dokter (laporan Insentif Dokter, periode yang sama) = satu baris tunjangan di slip.
    const insentif = komponenInsentifDokter(insentifDokterPer.get(k.id));
    if (insentif) komponen.push(insentif);

    const bolosProrata = aturan.bolos_cara === "prorata"
      ? tarifBolosProrata({ gajiPokok, awal: rentang.awal, akhir: rentang.akhir, bekerja: rentang.bekerja, libur, mingguKerja: rentang.aturanProrata?.mingguKerja ?? 6 }) : null;
    const input: Omit<InputGaji, "komponen"> = {
      gajiPokok,
      jadwal,
      absen,
      tanggalCuti: cutiPer.get(k.id) ?? [],
      hariIni,
      tanggalPerShift: tanggalDibayarPerShift(master, jadwal),
      jamLembur: (lemburPer.get(k.id) ?? []).reduce((a, l) => a + l.jam, 0),
      reimburse: reim.total,
      komisi: komisiUntukSlip(komisiPer.get(k.id) ?? 0, insentifDokterPer.get(k.id)).dibayar,
      kasbon,
      penyesuaian: penyesuaianPer.get(k.id) ?? 0,
      aturan,
      ...(bolosProrata ? { tarifBolos: bolosProrata.tarif } : {}),
    };
    const { rincian, baris, rincianHitung } = susunSlip({
      input, komponen, config, karyawan: { id: k.id, jabatan: k.jabatan, departemen: k.departemen ?? null }, profil, isian,
      gajiPenuh, prorata, hariKerjaBolos: bolosProrata?.hariKerja, lembur: lemburPer.get(k.id) ?? [], libur, periode, akhir: rentang.akhir, berhenti: rentang.berhenti,
      brutoSlipLain: (slipLainPer.get(k.id) ?? []).reduce((a, x) => a + Number(x.bruto_pajak), 0),
    });
    return {
      employeeId: k.id,
      nama: k.nama,
      jabatan: k.jabatan,
      rincian,
      componentBreakdown: baris,
      // Slip & rentangnya dicatat di slip, supaya pengelompokan periode lama tidak berubah saat karyawan pindah slip.
      rincianHitung: { ...rincianHitung, slip: { id: slip?.id ?? null, nama: slip?.nama ?? null, awal: rentang.awal, akhir: rentang.akhir } },
      insentifDokter: komponenInsentifDokter(insentifDokterPer.get(k.id))?.amount ?? 0,
      komisiDilewati: komisiUntukSlip(komisiPer.get(k.id) ?? 0, insentifDokterPer.get(k.id)).dilewati,
      insentifMinus: insentifMinusDinolkan(insentifDokterPer.get(k.id)),
      cicilanKasbon: rincian.cicilanPerKasbon,
      reimburseIds: reim.ids,
    };
  });
}
