import { afterEach, describe, expect, it, vi } from "vitest";
import { muatTargetOmset } from "../target-omset-server";

const hasil = (ubah: Record<string, unknown> = {}) => ({
  hari: "2026-12-08", awal: "2026-12-01", periode: "2026-12", semua_cabang: true, omzet_total: 1_000_000, omzet_tanpa_cabang: 0,
  dasar: "perusahaan", target: 5_000_000, omzet_dibandingkan: 1_000_000, omzet_tanpa_target: 0,
  cabang: [{ id: "c1", nama: "Kamo Ciawi", omzet: 1_000_000, trx: 10, target: null }],
  ...ubah,
});

function klien(rpc: (nama: string, args: Record<string, unknown>) => unknown) {
  const panggilan: { nama: string; args: Record<string, unknown> }[] = [];
  return { panggilan, supabase: { rpc: async (nama: string, args: Record<string, unknown>) => { panggilan.push({ nama, args }); return rpc(nama, args); } } };
}

afterEach(() => vi.restoreAllMocks());

describe("muatTargetOmset", () => {
  it("peran tanpa hak omzet (Admin Online, staf, dokter, tanpa peran): null dan database TIDAK dipanggil", async () => {
    for (const role of ["ADMIN_ONLINE", "STAFF", "DOCTOR", "", null, undefined]) {
      const k = klien(() => ({ data: hasil(), error: null }));
      expect(await muatTargetOmset(k.supabase, role, "2026-12-08")).toBeNull();
      expect(k.panggilan).toHaveLength(0);
    }
  });

  it("peran berhak: SATU panggilan fungsi dengan tanggal WIB hari ini; angka dibaca; tautan isi target menurut peran", async () => {
    for (const [role, bolehIsi] of [["OWNER", true], ["ADMIN", true], ["ADMIN_UMUM", false], ["FINANCE", false]] as const) {
      const k = klien(() => ({ data: hasil(), error: null }));
      const kartu = await muatTargetOmset(k.supabase, role, "2026-12-08");
      expect(k.panggilan).toEqual([{ nama: "dashboard_target_omset", args: { p_hari: "2026-12-08" } }]);
      expect(kartu && kartu.galat === undefined && kartu.data.target).toBe(5_000_000);
      expect(kartu && kartu.galat === undefined && kartu.bolehIsi).toBe(bolehIsi);
    }
  });

  it("fungsi belum terpasang (aplikasi dipasang sebelum database): kartu disembunyikan, tanpa galat", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const code of ["PGRST202", "42883"]) {
      const k = klien(() => ({ data: null, error: { code, message: "Could not find the function public.dashboard_target_omset(p_hari) in the schema cache" } }));
      expect(await muatTargetOmset(k.supabase, "OWNER", "2026-12-08")).toBeNull();
    }
    expect(log).not.toHaveBeenCalled();
  });

  it("galat lain / waktu habis / hasil tidak lengkap / exception: kartu berisi keterangan, Dashboard tidak jatuh", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await muatTargetOmset(klien(() => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } })).supabase, "OWNER", "2026-12-08");
    expect(a && a.galat).toContain("terlalu lama");
    const b = await muatTargetOmset(klien(() => ({ data: null, error: { code: "42501", message: "DASHBOARD_TARGET_PERAN" } })).supabase, "FINANCE", "2026-12-08");
    expect(b && b.galat).toContain("belum dapat dihitung");
    const c = await muatTargetOmset(klien(() => ({ data: hasil({ omzet_total: "abc" }), error: null })).supabase, "OWNER", "2026-12-08");
    expect(c && c.galat).toContain("belum dapat dihitung");
    const d = await muatTargetOmset(klien(() => { throw new Error("jaringan putus"); }).supabase, "OWNER", "2026-12-08");
    expect(d && d.galat).toContain("belum dapat dihitung");
    // klien tanpa rpc (test double lama): kartu tidak ada, bukan exception
    expect(await muatTargetOmset({ from: () => ({}) }, "OWNER", "2026-12-08")).toBeNull();
  });
});
