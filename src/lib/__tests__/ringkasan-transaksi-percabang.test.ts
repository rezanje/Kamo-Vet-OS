import { describe, expect, it, vi } from "vitest";
import { muatRingkasanPerCabang } from "../ringkasan-transaksi-server";
import { mentah } from "./fixtures/ringkasan-mentah";

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

function klien(jumlahCabang: number, rpc: (args: Record<string, unknown>) => { data: unknown; error: unknown } = () => ({ data: mentah(), error: null })) {
  const cabang = Array.from({ length: jumlahCabang }, (_, i) => ({ id: id(i + 1), name: `Cabang ${i + 1}` }));
  const panggilan: Record<string, unknown>[] = [];
  let aktif = 0, puncak = 0;
  const query = { select: () => query, eq: () => query, order: async () => ({ data: cabang, error: null }) };
  return {
    cabang, panggilan, puncak: () => puncak,
    supabase: {
      from: () => query,
      rpc: async (_nama: string, args: Record<string, unknown>) => {
        panggilan.push(args); aktif++; puncak = Math.max(puncak, aktif);
        await new Promise((r) => setTimeout(r, 2));
        aktif--; return rpc(args);
      },
    },
  };
}

describe("muatRingkasanPerCabang", () => {
  it("peran tanpa hak: null dan database tidak dibaca", async () => {
    for (const role of ["STAFF", "DOCTOR", "ADMIN_ONLINE", null]) {
      const k = klien(3);
      expect(await muatRingkasanPerCabang(k.supabase, role, { hariIni: "2026-11-30" })).toBeNull();
      expect(k.panggilan).toHaveLength(0);
    }
  });

  it("satu panggilan 'Semua cabang' (+ pembanding + hari ini) ditambah satu panggilan per cabang aktif untuk periode terpilih, urut nama", async () => {
    const k = klien(5, (a) => ({ data: mentah({ trx: a.p_cabang ? Number(String(a.p_cabang)[0]) : 99 }), error: null }));
    const hasil = await muatRingkasanPerCabang(k.supabase, "OWNER", { periode: "bulan-ini", hariIni: "2026-11-30" });
    expect(hasil && hasil.galat === undefined).toBe(true);
    if (!hasil || hasil.galat !== undefined) return;
    expect(hasil.kartu.cabang).toBe("");
    expect(hasil.perCabang.map((c) => [c.nama, c.hasil.trx])).toEqual([["Cabang 1", 1], ["Cabang 2", 2], ["Cabang 3", 3], ["Cabang 4", 4], ["Cabang 5", 5]]);
    expect(hasil.kartu.sekarang.trx).toBe(99);
    const perCabang = k.panggilan.filter((p) => p.p_cabang !== null);
    expect(perCabang).toHaveLength(5);
    expect(perCabang.every((p) => p.p_dari === "2026-11-01" && p.p_sampai === "2026-11-30")).toBe(true);
    expect(k.panggilan.filter((p) => p.p_cabang === null)).toHaveLength(3);
  });

  it("filter cabang di layar tidak ikut (tidak ada parameter cabang) dan panggilan bersamaan dibatasi 6 supaya database tidak kebanjiran", async () => {
    const k = klien(23);
    const hasil = await muatRingkasanPerCabang(k.supabase, "FINANCE", { periode: "7-hari", hariIni: "2026-11-30" });
    expect(hasil && hasil.galat === undefined && hasil.perCabang.length).toBe(23);
    expect(k.puncak()).toBeLessThanOrEqual(8); // 6 cabang + panggilan pembanding/hari ini yang mendahului selesai
  });

  it("tidak ada cabang aktif terbaca: kartu tetap, perCabang kosong", async () => {
    const k = klien(0);
    const hasil = await muatRingkasanPerCabang(k.supabase, "ADMIN", { hariIni: "2026-11-30" });
    expect(hasil && hasil.galat === undefined && hasil.perCabang).toEqual([]);
  });

  it("satu cabang gagal = galat untuk seluruhnya (tidak ada hasil sebagian); timeout memberi saran periode pendek", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const k = klien(4, (a) => (a.p_cabang === id(3) ? { data: null, error: { message: "boom", code: "XX000" } } : { data: mentah(), error: null }));
    expect(await muatRingkasanPerCabang(k.supabase, "OWNER", { hariIni: "2026-11-30" })).toEqual({ galat: "Ringkasan per cabang belum dapat dihitung. Coba lagi sebentar lagi." });
    const t = klien(2, (a) => (a.p_cabang ? { data: null, error: { message: "x", code: "57014" } } : { data: mentah(), error: null }));
    expect(await muatRingkasanPerCabang(t.supabase, "OWNER", { hariIni: "2026-11-30" })).toEqual({ galat: "Perhitungan semua cabang terlalu lama. Coba periode yang lebih pendek." });
    spy.mockRestore();
  });

  it("hasil per cabang yang tidak lengkap (angka hilang) = galat, bukan nol diam-diam", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const k = klien(2, (a) => (a.p_cabang === id(2) ? { data: { ...mentah(), omzet: null }, error: null } : { data: mentah(), error: null }));
    const hasil = await muatRingkasanPerCabang(k.supabase, "OWNER", { hariIni: "2026-11-30" });
    expect(hasil && hasil.galat !== undefined).toBe(true);
    spy.mockRestore();
  });

  it("fungsi database belum ada: null (unduhan dimatikan seperti kartunya)", async () => {
    const k = klien(2, () => ({ data: null, error: { message: "Could not find the function public.dashboard_ringkasan_transaksi in the schema cache", code: "PGRST202" } }));
    expect(await muatRingkasanPerCabang(k.supabase, "OWNER", { hariIni: "2026-11-30" })).toBeNull();
  });
});
