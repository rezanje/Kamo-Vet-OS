import { describe, expect, it, vi } from "vitest";
import { muatRingkasanTransaksi } from "../ringkasan-transaksi-server";

const CAB = "11111111-1111-4111-8111-111111111111";
const CAB_LAIN = "22222222-2222-4222-8222-222222222222";

const hasil = (ubah: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null,
  kanal: { POS: { trx: 1, omzet: 100 }, Online: { trx: 0, omzet: 0 }, Klinik: { trx: 1, omzet: 200 }, Grosir: { trx: 0, omzet: 0 } },
  trx: 2, omzet: 300, trx_berpemilik: 2, omzet_berpemilik: 300, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0,
  pelanggan_unik: 1, pelanggan_baru: 1, pelanggan_lama: 0, kunjungan_klinik: 1, kunjungan_hewan: 1, top: [],
  ...ubah,
});

function klien(rpc: (nama: string, args: Record<string, unknown>) => unknown, cabang = [{ id: CAB, name: "Kamo Ciawi" }]) {
  const panggilan: { nama: string; args: Record<string, unknown> }[] = [];
  const query = { select: () => query, eq: () => query, order: async () => ({ data: cabang, error: null }) };
  return {
    panggilan,
    supabase: {
      from: () => query,
      rpc: async (nama: string, args: Record<string, unknown>) => { panggilan.push({ nama, args }); return rpc(nama, args); },
    },
  };
}

describe("muatRingkasanTransaksi", () => {
  it("peran tanpa hak omzet: kartu null dan database TIDAK dipanggil", async () => {
    for (const role of ["STAFF", "DOCTOR", "ADMIN_ONLINE", null]) {
      const k = klien(() => ({ data: hasil(), error: null }));
      expect(await muatRingkasanTransaksi(k.supabase, role, { hariIni: "2026-11-30" })).toBeNull();
      expect(k.panggilan).toHaveLength(0);
    }
  });

  it("bulan ini: tiga panggilan (periode, pembanding sama-tanggal, hari ini) dengan tanggal yang benar dan cabang kosong", async () => {
    const k = klien(() => ({ data: hasil(), error: null }));
    const kartu = await muatRingkasanTransaksi(k.supabase, "OWNER", { hariIni: "2026-11-30" });
    expect(kartu && kartu.galat === undefined && kartu.sekarang.trx).toBe(2);
    expect(k.panggilan.map((p) => [p.nama, p.args.p_dari, p.args.p_sampai, p.args.p_cabang])).toEqual([
      ["dashboard_ringkasan_transaksi", "2026-11-01", "2026-11-30", null],
      ["dashboard_ringkasan_transaksi", "2026-10-01", "2026-10-30", null],
      ["dashboard_ringkasan_transaksi", "2026-11-30", "2026-11-30", null],
    ]);
  });

  it("periode hari ini: dua panggilan saja (tanpa baris 'hari ini' ganda)", async () => {
    const k = klien(() => ({ data: hasil(), error: null }));
    const kartu = await muatRingkasanTransaksi(k.supabase, "FINANCE", { periode: "hari-ini", hariIni: "2026-11-30" });
    expect(k.panggilan).toHaveLength(2);
    expect(kartu && kartu.galat === undefined && kartu.hariIni).toBeNull();
  });

  it("filter cabang valid diteruskan; cabang asing/bukan uuid/di luar daftar jatuh ke Semua cabang", async () => {
    const a = klien(() => ({ data: hasil(), error: null }));
    await muatRingkasanTransaksi(a.supabase, "ADMIN", { cabang: CAB, hariIni: "2026-11-30" });
    expect(a.panggilan.every((p) => p.args.p_cabang === CAB)).toBe(true);
    for (const asing of [CAB_LAIN, "bukan-uuid", "", "1; drop table sales"]) {
      const b = klien(() => ({ data: hasil(), error: null }));
      const kartu = await muatRingkasanTransaksi(b.supabase, "ADMIN", { cabang: asing, hariIni: "2026-11-30" });
      expect(b.panggilan.every((p) => p.args.p_cabang === null)).toBe(true);
      expect(kartu && kartu.cabang).toBe("");
    }
  });

  it("fungsi belum terpasang (PGRST202): kartu disembunyikan, tidak menjatuhkan halaman", async () => {
    const k = klien(() => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.dashboard_ringkasan_transaksi" } }));
    expect(await muatRingkasanTransaksi(k.supabase, "OWNER", { hariIni: "2026-11-30" })).toBeNull();
  });

  it("galat lain (mis. batas waktu 8 dtk): keterangan sopan, tanpa melempar", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const k = klien(() => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }));
    const kartu = await muatRingkasanTransaksi(k.supabase, "OWNER", { hariIni: "2026-11-30" });
    expect(kartu && kartu.galat).toMatch(/terlalu lama/);
    const k2 = klien(() => ({ data: { trx: 1 }, error: null }));
    const kartu2 = await muatRingkasanTransaksi(k2.supabase, "OWNER", { hariIni: "2026-11-30" });
    expect(kartu2 && kartu2.galat).toMatch(/belum dapat dihitung/);
    spy.mockRestore();
  });

  it("pembanding / hari ini yang gagal tidak menjatuhkan kartu; selisih saja yang hilang", async () => {
    let n = 0;
    const k = klien(() => (++n === 1 ? { data: hasil(), error: null } : { data: null, error: { code: "57014", message: "timeout" } }));
    const kartu = await muatRingkasanTransaksi(k.supabase, "OWNER", { hariIni: "2026-11-30" });
    expect(kartu && kartu.galat === undefined && [kartu.sebelum, kartu.hariIni]).toEqual([null, null]);
  });

  it("klien tanpa rpc (pembaca lama / uji lain): kartu null", async () => {
    expect(await muatRingkasanTransaksi({ from: () => ({}) }, "OWNER", { hariIni: "2026-11-30" })).toBeNull();
  });
});
