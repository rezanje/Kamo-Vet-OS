import { describe, expect, it, vi, beforeEach } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

import { muatHitungLangsung } from "./hitung-langsung-actions";

const ID = "00000000-0000-4000-8000-000000000001";
const JAWAB = {
  versi: 1, order_id: ID, no_opname: "OPO.1", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "x",
  barang: [{ item_id: ID, stok: -83, harga_jual: 9500, beli: 0, valid: true, nilai_lapisan: 0, sur: 6100 }],
};

describe("muatHitungLangsung (server action tipis; hak diputuskan DATABASE)", () => {
  beforeEach(() => rpc.mockReset());
  it("id bukan uuid: ditolak tanpa memanggil database", async () => {
    expect(await muatHitungLangsung("1; drop table x")).toMatchObject({ ok: false, ditolak: true });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("memanggil opname_hitung_langsung dengan p_order_id dan membaca jawaban (stok minus tetap ada)", async () => {
    rpc.mockResolvedValue({ data: JAWAB, error: null });
    const r = await muatHitungLangsung(ID);
    expect(rpc).toHaveBeenCalledWith("opname_hitung_langsung", { p_order_id: ID });
    expect(r.ok && r.data.barang[0].stok).toBe(-83);
  });
  it("42501 (bukan petugas SO itu / cabang lain / Admin Online) dan fungsi belum terpasang dan SO sudah selesai: 'ditolak' (layar kembali ke tampilan tanpa angka sistem)", async () => {
    for (const code of ["42501", "PGRST202", "42883", "P0001"]) {
      rpc.mockResolvedValueOnce({ data: null, error: { code, message: "x" } });
      expect(await muatHitungLangsung(ID)).toMatchObject({ ok: false, ditolak: true });
    }
  });
  it("galat sementara (jaringan/timeout): tidak 'ditolak', layar mencoba lagi; jawaban rusak tidak diterima", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await muatHitungLangsung(ID)).toMatchObject({ ok: false, ditolak: false });
    rpc.mockResolvedValueOnce({ data: { versi: 99 }, error: null });
    expect(await muatHitungLangsung(ID)).toMatchObject({ ok: false, ditolak: false });
    rpc.mockRejectedValueOnce(new Error("boom"));
    expect(await muatHitungLangsung(ID)).toMatchObject({ ok: false, ditolak: false });
  });
});
