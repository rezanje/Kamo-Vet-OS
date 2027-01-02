import { describe, expect, it, vi } from "vitest";

vi.mock("../komisi-data", () => ({ komisiPeriode: async () => ({ hasil: [], baris: [], barisHitung: [] }) }));
import { kumpulkanDataGaji } from "../payroll-data";
import { CONFIG_AWAL, type ConfigProrata } from "../penggajian/config";
import { tampilkanSlip, type PayrollBaris } from "../penggajian/tampilan";

// November 2026: 30 hari, Minggu tanggal 1, 8, 15, 22, 29 = 25 hari kerja (pola 6 hari).
const P = "2026-11", tgl = (d: number) => `${P}-${String(d).padStart(2, "0")}`, SEMUA = Array.from({ length: 30 }, (_, i) => i + 1);
const minggu = (d: number) => d % 7 === 1;
type Baris = Record<string, unknown>;
type Opsi = { gaji?: number; cara?: string; nominal?: number; jadwal?: number[]; libur?: (d: number) => boolean; hadir?: number[]; masuk?: string; prorata?: ConfigProrata; tabel?: Record<string, Baris[]> };

async function slip(o: Opsi = {}) {
  const libur = o.libur ?? minggu;
  const tables: Record<string, Baris[]> = {
    payroll_settings: [{ id: true, telat_mulai_menit: 1, telat_blok_menit: 5, telat_nominal_per_blok: 0, telat_maks: 0, bolos_cara: o.cara ?? "prorata", bolos_per_hari: o.nominal ?? 0, lembur_per_jam: 0 }],
    payroll_config: o.prorata ? [{ kunci: "prorata", nilai: o.prorata }] : [],
    employees: [{ id: "e", nama: "UJI", jabatan: null, status: "Aktif", tgl_masuk: o.masuk ?? null }],
    employee_base_salaries: [{ employee_id: "e", gaji_pokok: o.gaji ?? 2_500_000 }],
    employee_schedules: (o.jadwal ?? SEMUA).map((d) => ({ id: `j${d}`, employee_id: "e", tanggal: tgl(d), shift_id: libur(d) ? "off" : "s1", work_shifts: { nama: "UJI", branch_id: null, is_libur: libur(d), jam_masuk: libur(d) ? null : "08:00", jam_pulang: null } })),
    attendance: (o.hadir ?? []).map((d) => ({ id: `a${d}`, employee_id: "e", tanggal: tgl(d), jam_masuk: "08:00", jam_pulang: null, branch_id: null })),
    ...o.tabel,
  };
  const client = { from(table: string) {
    let rows = tables[table] ?? [];
    const saring = (f: (r: Baris) => boolean) => { rows = rows.filter(f); return q; };
    const q = {
      select: () => q, order: () => q,
      eq: (k: string, v: unknown) => saring((r) => r[k] === v), in: (k: string, v: string[]) => saring((r) => v.includes(String(r[k]))), is: (k: string, v: null) => saring((r) => r[k] == v),
      gte: (k: string, v: string) => saring((r) => String(r[k]) >= v), lte: (k: string, v: string) => saring((r) => String(r[k]) <= v),
      then: (ok: (v: unknown) => unknown) => ok({ data: rows, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      range: async (a: number, b: number) => ({ data: rows.slice(a, b + 1), count: rows.length, error: null }),
    };
    return q;
  } };
  const [b] = await kumpulkanDataGaji(client, P);
  return { ...b.rincian, hitung: b.rincianHitung, teks: (b.rincianHitung.peringatan ?? []).map((p) => p.teks).join(" | "), blokir: b.rincianHitung.peringatan?.some((p) => p.blokir) ?? false };
}
const kerja = SEMUA.filter((d) => !minggu(d)), kecuali = (...x: number[]) => kerja.filter((d) => !x.includes(d));
const prorataAktif = (x: Partial<ConfigProrata["profil"][number]> = {}): ConfigProrata => ({ aktif: true, profil: [{ ...CONFIG_AWAL.prorata.profil[0], ...x }] });

describe("potongan bolos prorata", () => {
  it("gaji pokok ÷ hari kerja terjadwal × hari bolos, dan rumusnya tampil di slip", async () => {
    const r = await slip({ hadir: kecuali(3, 4) });
    expect(r).toMatchObject({ hariKerja: 25, hariBolos: 2, potonganBolos: 200_000, total: 2_300_000 });
    expect(r.teks).toBe("");
    const t = tampilkanSlip({ potongan_bolos: r.potonganBolos, hari_bolos: r.hariBolos, rincian_hitung: r.hitung } as unknown as PayrollBaris);
    expect(t.potongan[0].keterangan).toBe("2 hari × Rp 100.000 (gaji pokok ÷ 25 hari kerja)");
  });
  it("nominal tetap tetap jalan seperti dulu", async () => {
    const r = await slip({ cara: "nominal", nominal: 150_000, hadir: kecuali(3, 4) });
    expect(r.potonganBolos).toBe(300_000); expect(r.hitung.bolosProrata).toBeUndefined();
    expect((await slip({ cara: "nominal", hadir: [] })).potonganBolos).toBe(0);
  });
  it("jadwal cuma sedikit: pembaginya tetap sebulan, bukan jumlah jadwalnya", async () => {
    const r = await slip({ jadwal: [2, 3], hadir: [2] });
    expect(r).toMatchObject({ hariBolos: 1, potonganBolos: 100_000 });
  });
  it("tanpa jadwal: tidak ada potongan, tidak ada pembagian nol", async () => {
    expect(await slip({ jadwal: [] })).toMatchObject({ hariBolos: 0, potonganBolos: 0, total: 2_500_000 });
    expect(await slip({ libur: () => true })).toMatchObject({ hariBolos: 0, potonganBolos: 0, total: 2_500_000 });
  });
  it("bolos sebulan penuh memotong tepat gaji pokok walau pembagiannya tidak bulat, dan diperingatkan", async () => {
    const r = await slip({ gaji: 2_000_001 });
    expect(r).toMatchObject({ hariBolos: 25, potonganBolos: 2_000_001, total: 0 });
    expect(r.teks).toContain("Tidak ada satu pun absen masuk"); expect(r.blokir).toBe(false);
  });
  it("pembulatan hanya sekali di akhir", async () => {
    expect((await slip({ gaji: 1_000_010, hadir: kecuali(3, 4, 5) })).potonganBolos).toBe(120_001);
  });
  it("jadwal tanpa hari libur diperingatkan", async () => {
    const r = await slip({ libur: () => false, hadir: kerja });
    expect(r).toMatchObject({ hariBolos: 5, potonganBolos: Math.round((2_500_000 / 30) * 5) });
    expect(r.teks).toContain("tidak punya hari libur sama sekali, jadi gaji pokoknya dibagi 30 hari");
    // Libur diisi 4 hari: pembaginya langsung 26 dan peringatannya hilang.
    const off = [1, 8, 15, 22], benar = await slip({ gaji: 2_600_000, libur: (d) => off.includes(d), hadir: SEMUA.filter((d) => !off.includes(d) && d !== 3) });
    expect(benar).toMatchObject({ hariKerja: 26, hariBolos: 1, potonganBolos: 100_000, teks: "" });
  });
  it("cuti disetujui tidak dipotong dan tetap masuk pembagi; tanggal alfa dipotong", async () => {
    const cuti = { id: "c", employee_id: "e", jenis: "Cuti", tanggal_mulai: tgl(3), tanggal_selesai: tgl(4), status: "Disetujui" };
    expect((await slip({ hadir: kecuali(3, 4), tabel: { leave_requests: [{ ...cuti, tanggal_alfa: [] }] } })).potonganBolos).toBe(0);
    expect((await slip({ hadir: kecuali(3, 4), tabel: { leave_requests: [{ ...cuti, tanggal_alfa: [tgl(4)] }] } })).potonganBolos).toBe(100_000);
  });
  it.each([["hari_kerja"], ["hari_kalender"]] as const)("masuk tengah bulan (pro rata %s): tidak terpotong dua kali", async (basis) => {
    const o = { masuk: tgl(16), prorata: prorataAktif({ basis }) }, sejak = kerja.filter((d) => d >= 16);
    const penuh = await slip({ ...o, hadir: sejak });
    expect(penuh.potonganBolos).toBe(0); expect(penuh.gajiPokok).toBeLessThan(2_500_000);
    const satu = await slip({ ...o, hadir: sejak.slice(1) });
    expect(satu.potonganBolos).toBe(Math.round(penuh.gajiPokok / sejak.length));
    if (basis === "hari_kerja") expect(satu.potonganBolos).toBe(100_000);
    expect(await slip(o)).toMatchObject({ potonganBolos: penuh.gajiPokok, total: 0 });
  });
  it("pola 5 hari kerja dari pengaturan Pro Rata dipakai untuk tanggal tanpa jadwal", async () => {
    // 21 hari Senin s/d Jumat di November 2026.
    expect((await slip({ gaji: 2_100_000, jadwal: [2, 3], hadir: [2], prorata: prorataAktif({ mingguKerja: 5 }) })).potonganBolos).toBe(100_000);
  });
  it("shift yang dibayar per kehadiran tidak dipotong lagi", async () => {
    const komponen = { nama: "UJI Duduk", tipe: "tunjangan", nominal: 0, is_active: true, calculation_basis: "fixed", sales_source: "semua", sales_scope: "employee", rate_percent: 0, tipe_komponen: "kehadiran", aturan: { cara: "shift", shift: [{ id: "s1", nama: "UJI", nominal: 120_000 }], lokasi: [] } };
    const tabel = { employee_salary_components: [{ id: "k", employee_id: "e", component_id: "k", nominal: null, rate_percent_override: null, salary_components: komponen }] };
    const r = await slip({ hadir: kecuali(3), tabel });
    expect(r).toMatchObject({ hariBolos: 1, hariBolosPerShift: 1, potonganBolos: 0 }); expect(r.hitung.bolosPerShift).toBe(1);
  });
  it("gaji pokok yang diketik HR di slip jadi dasar potongannya", async () => {
    const r = await slip({ hadir: kecuali(3), tabel: { payroll_overrides: [{ id: "o", employee_id: "e", periode: P, kunci: "gaji_pokok", pengali: null, nominal: 5_000_000, catatan: null }] } });
    expect(r.potonganBolos).toBe(200_000);
  });
  it("gaji pokok Rp 0: potongan 0", async () => {
    expect(await slip({ gaji: 0 })).toMatchObject({ potonganBolos: 0, total: 0 });
  });
});
