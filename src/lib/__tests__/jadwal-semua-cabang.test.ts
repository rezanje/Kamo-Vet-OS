// Papan jadwal: pilihan "Semua cabang", shift semua cabang, dan pembacaan jadwal di atas 1.000 baris.
import { describe, expect, it, vi } from "vitest";
import { bacaPapanJadwal, bacaSelJadwal, SEMUA_CABANG } from "../jadwal-karyawan";
vi.mock("@/app/(app)/hris/jadwal/actions", () => ({ simpanJadwal: vi.fn() }));
import { cocokCari } from "@/app/(app)/hris/jadwal/JadwalBoard";

const klien = (tabel: Record<string, { data: unknown[] | null; error: unknown }>) => ({
  from: (nama: string) => {
    const q: Record<string, unknown> = { then: (ok: (h: unknown) => unknown) => Promise.resolve(tabel[nama]).then(ok) };
    for (const m of ["select", "eq", "is", "order", "lte", "or"]) q[m] = () => q;
    return q;
  },
});
const orang = [{ id: "a", nama: "A", jabatan: null, branch_id: "x" }, { id: "b", nama: "B", jabatan: null, branch_id: null }];
const shift = [{ id: "s1", branch_id: "x", is_active: true }, { id: "s2", branch_id: "y", is_active: true }, { id: "s3", branch_id: null, is_active: false }];

describe("bacaPapanJadwal", () => {
  const tabel = { employees: { data: orang, error: null }, work_shifts: { data: shift, error: null }, employee_branch_assignments: { data: [], error: null } };
  it("Semua cabang memuat semua karyawan aktif, termasuk yang tanpa cabang", async () => {
    expect((await bacaPapanJadwal(klien(tabel), SEMUA_CABANG, "2026-12-30")).karyawan.map((k) => k.id)).toEqual(["a", "b"]);
  });
  it("satu cabang: shift cabang lain ikut tersedia, yang nonaktif dipisah", async () => {
    const p = await bacaPapanJadwal(klien(tabel), "x", "2026-12-30");
    expect(p.karyawan.map((k) => k.id)).toEqual(["a"]);
    expect(p.shifts.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(p.shiftNonaktif.map((s) => s.id)).toEqual(["s3"]);
    expect(p.gagal).toBe(false);
  });
  it("kegagalan baca dilaporkan, bukan dianggap kosong", async () => {
    expect((await bacaPapanJadwal(klien({ ...tabel, work_shifts: { data: null, error: { message: "x" } } }), "x", "2026-12-30")).gagal).toBe(true);
  });
});

describe("bacaSelJadwal", () => {
  const sumber = (gagal = false) => {
    const ukuran: number[] = [];
    return { ukuran, klien: { from: () => {
      let ids: string[] = [];
      const q = {
        select: () => q, gte: () => q, in: (_k: string, v: string[]) => { ids = v; ukuran.push(v.length); return q; },
        // Batas server: paling banyak 1.000 baris per permintaan.
        lte: async () => gagal ? { data: null, error: {} } : { error: null, data: ids.flatMap((id) =>
          Array.from({ length: 31 }, (_, i) => ({ employee_id: id, tanggal: `t${i}`, shift_id: "s" }))).slice(0, 1000) },
      };
      return q;
    } } };
  };
  const ids = Array.from({ length: 112 }, (_, i) => `e${i}`);
  it("112 karyawan × 31 hari terbaca utuh", async () => {
    const s = sumber();
    expect(await bacaSelJadwal(s.klien, ids, "a", "b")).toHaveLength(112 * 31);
    expect(Math.max(...s.ukuran)).toBeLessThanOrEqual(20);
  });
  it("gagal baca = null", async () => { expect(await bacaSelJadwal(sumber(true).klien, ids, "a", "b")).toBeNull(); });
});

describe("cocokCari", () => {
  it("semua kata harus ada, urutan & huruf besar bebas", () => {
    expect(cocokCari("pca cmgg", "VET CMGG - PCA S1", "Cimanggu")).toBe(true);
    expect(cocokCari("cmgg drh", "VET CMGG - PCA S1", null)).toBe(false);
    expect(cocokCari("  ", "apa saja")).toBe(true);
  });
});
