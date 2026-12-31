// /hris/jadwal: karyawan aktif harus tampil di papan cabang asalnya (employees.branch_id) walau baris
// penugasannya tidak ada, juga ketika karyawan LAIN sudah punya penugasan di cabang itu.
// Klien palsu menerapkan saringan yang dikirim (eq/is/lte/or), jadi yang diuji hasil papannya.
import { describe, expect, it } from "vitest";
import { bacaPapanJadwal } from "../jadwal-karyawan";
import { cocokOr } from "./helpers/postgrest-or";

const HARI_INI = "2026-12-30";
const KEMARIN = "2026-12-29";
const BESOK = "2026-12-31";
const CABANG = "cabang-surken";
const LAIN = "cabang-lain";

type Baris = Record<string, unknown>;

function klienPalsu(tabel: Record<string, Baris[]>) {
  return {
    from(nama: string) {
      let rows = [...(tabel[nama] ?? [])];
      const q = {
        select: () => q,
        order: () => q,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; },
        is: (k: string) => { rows = rows.filter((r) => r[k] == null); return q; },
        lte: (k: string, v: string) => { rows = rows.filter((r) => String(r[k]) <= v); return q; },
        or: (ekspresi: string) => { rows = rows.filter((r) => cocokOr(r, ekspresi)); return q; },
        then: (resolve: (hasil: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return q;
    },
  };
}

const orang = (id: string, branch_id: string | null, lain: Baris = {}): Baris =>
  ({ id, nama: id, jabatan: "Staf", status: "Aktif", trashed_at: null, branch_id, ...lain });
const tugas = (employee_id: string, branch_id: string, lain: Baris = {}): Baris =>
  ({ employee_id, branch_id, effective_date: KEMARIN, end_date: null, ...lain });

async function papan(employees: Baris[], employee_branch_assignments: Baris[]) {
  const { karyawan } = await bacaPapanJadwal(
    klienPalsu({ employees, employee_branch_assignments, work_shifts: [] }), CABANG, HARI_INI);
  return karyawan.map((k) => k.id);
}

describe("papan jadwal memuat karyawan cabang asal", () => {
  it("dokter tanpa penugasan sama sekali tetap tampil walau rekannya punya penugasan", async () => {
    expect(await papan([orang("dokter", CABANG), orang("rekan", LAIN)], [tugas("rekan", CABANG)]))
      .toEqual(["dokter", "rekan"]);
  });

  it("karyawan yang hanya punya penugasan bantuan di cabang lain tetap tampil di cabang asalnya", async () => {
    expect(await papan([orang("paramedis", CABANG), orang("rekan", CABANG)],
      [tugas("paramedis", LAIN), tugas("rekan", CABANG)])).toEqual(["paramedis", "rekan"]);
  });

  it("cabang asal + penugasan di cabang yang sama tidak membuat nama dobel", async () => {
    expect(await papan([orang("tetap", CABANG)], [tugas("tetap", CABANG)])).toEqual(["tetap"]);
  });

  it("cabang tanpa penugasan apa pun tetap memakai cabang asal", async () => {
    expect(await papan([orang("a", CABANG), orang("b", LAIN), orang("c", null)], [])).toEqual(["a"]);
  });

  it("penugasan yang sudah diakhiri di cabang ini tidak dihidupkan lagi oleh cabang asal yang basi", async () => {
    const employees = [orang("pindah", CABANG), orang("rekan", CABANG)];
    const akhir = tugas("pindah", CABANG, { end_date: KEMARIN });
    expect(await papan(employees, [akhir, tugas("rekan", CABANG)])).toEqual(["rekan"]);
    // Juga saat tidak ada satu pun penugasan yang masih berjalan di cabang itu.
    expect(await papan(employees, [akhir])).toEqual(["rekan"]);
  });

  it("hari terakhir penugasan masih tampil; bantuan yang berakhir atau belum mulai tidak", async () => {
    expect(await papan(
      [orang("berakhir", LAIN), orang("hari-terakhir", LAIN), orang("nanti", LAIN)],
      [tugas("berakhir", CABANG, { end_date: KEMARIN }), tugas("hari-terakhir", CABANG, { end_date: HARI_INI }),
        tugas("nanti", CABANG, { effective_date: BESOK })],
    )).toEqual(["hari-terakhir"]);
  });

  it("karyawan nonaktif dan yang ada di Sampah tidak tampil", async () => {
    expect(await papan(
      [orang("aktif", CABANG), orang("nonaktif", CABANG, { status: "Nonaktif" }),
        orang("sampah", CABANG, { trashed_at: "2026-12-01T00:00:00Z" })],
      [tugas("aktif", CABANG), tugas("sampah", CABANG)],
    )).toEqual(["aktif"]);
  });
});
