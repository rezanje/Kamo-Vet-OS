import { beforeEach, describe, expect, it, vi } from "vitest";

// Server action layar kasir/POS/klinik untuk kode loyalti: wajib login; hanya kode milik pelanggan yang diminta; masukan aneh = kosong tanpa menyentuh database.
const st = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null, dipakai: [] as string[], rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: st.user } }) },
    rpc: st.rpc,
    from: (t: string) => {
      st.dipakai.push(t);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "like", "not", "order", "limit", "range"]) q[m] = () => q;
      q.then = (res: (v: unknown) => unknown) => res({ data: [], count: 0, error: null });
      return q;
    },
  }),
}));
import { kodeLoyaltiPemilikKasir, potonganKodeLoyaltiCabang } from "@/app/kasir/loyalti-actions";

const UUID = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { st.user = { id: "u1" }; st.dipakai = []; st.rpc.mockReset(); });

describe("kodeLoyaltiPemilikKasir", () => {
  it("tidak login: kosong, database tidak disentuh", async () => {
    st.user = null;
    expect(await kodeLoyaltiPemilikKasir(UUID)).toEqual({ vouchers: [], kodeKampanye: [] });
    expect(st.dipakai).toEqual([]); expect(st.rpc).not.toHaveBeenCalled();
  });
  it.each(["", "abc", 123 as unknown as string, "x".repeat(40)])("masukan tidak valid (%j): kosong tanpa kueri", async (id) => {
    expect(await kodeLoyaltiPemilikKasir(id)).toEqual({ vouchers: [], kodeKampanye: [] });
    expect(st.dipakai).toEqual([]); expect(st.rpc).not.toHaveBeenCalled();
  });
  it("login + id sah: membaca voucher dan kode milik pelanggan itu saja lewat RPC (bukan select tabel; RLS)", async () => {
    st.rpc.mockResolvedValue({ data: [], error: null });
    expect(await kodeLoyaltiPemilikKasir(UUID)).toEqual({ vouchers: [], kodeKampanye: [] });
    expect(st.dipakai).toEqual([]);
    expect(st.rpc).toHaveBeenCalledWith("loyalti_grooming_kode_pemilik", { p_customer: UUID, p_kode: null });
  });
  it("jawaban RPC diterjemahkan ke voucher + kode kampanye layar", async () => {
    st.rpc.mockResolvedValue({ data: [{ voucher: { id: "v1", code: "LYLV-AAAAAAAAAAAA", tipe: "nominal", nilai: "120000.00", is_active: true, valid_from: "2026-12-01", valid_until: "2027-05-30", max_potongan: null, min_belanja: "0", boleh_gabung_promo: true, customer_id: UUID, category_id: null },
      kampanye: { code: "LYL-AAAA-AAAA", voucher_code: "LYLV-AAAAAAAAAAAA", promo_id: null, is_active: true, max_uses: 1 } }], error: null });
    const r = await kodeLoyaltiPemilikKasir(UUID);
    expect(r.vouchers.map((v) => [v.code, v.nilai, v.min_belanja, v.max_potongan, v.customer_id])).toEqual([["LYLV-AAAAAAAAAAAA", 120000, 0, null, UUID]]);
    expect(r.kodeKampanye).toEqual([{ code: "LYL-AAAA-AAAA", voucher_code: "LYLV-AAAAAAAAAAAA", promo_id: null, is_active: true, max_uses: 1 }]);
  });
});

describe("potonganKodeLoyaltiCabang", () => {
  const lines = [{ item_id: "i1", qty: 1, harga: 100000, promo: 0 }];
  it("tidak login / masukan salah: null tanpa RPC", async () => {
    st.user = null;
    expect(await potonganKodeLoyaltiCabang("LYLV-AAAAAAAAAAAA", UUID, UUID, lines)).toBeNull();
    st.user = { id: "u1" };
    expect(await potonganKodeLoyaltiCabang("LYLV-AAAAAAAAAAAA", UUID, UUID, [])).toBeNull();
    expect(await potonganKodeLoyaltiCabang("LYLV-AAAAAAAAAAAA", UUID, UUID, Array.from({ length: 201 }, () => lines[0]))).toBeNull();
    expect(st.rpc).not.toHaveBeenCalled();
  });
  it("login: jawaban database dipakai apa adanya; kode biasa: nol RPC", async () => {
    st.rpc.mockResolvedValue({ data: { loyalti: true, kode: "LYL-AAAA-AAAA", customer_id: UUID, potongan: 60000, baris: "1" }, error: null });
    expect(await potonganKodeLoyaltiCabang("LYLV-AAAAAAAAAAAA", UUID, UUID, lines)).toEqual({ potongan: 60000, baris: 0 });   // baris = indeks 0-based pada daftar terkirim (voucher berdiri sendiri: layar mengeluarkan baris itu dari promo/golongan)
    expect(st.rpc).toHaveBeenCalledWith("loyalti_grooming_potongan", expect.objectContaining({ p_customer: UUID, p_branch: UUID }));
    st.rpc.mockClear();
    expect(await potonganKodeLoyaltiCabang("HEMAT10", UUID, UUID, lines)).toBeNull();
    expect(st.rpc).not.toHaveBeenCalled();
  });
  it("RPC galat: null (layar menampilkan 0, database tetap yang memutuskan)", async () => {
    st.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "LG_AKSES" } });
    expect(await potonganKodeLoyaltiCabang("LYLV-AAAAAAAAAAAA", UUID, UUID, lines)).toBeNull();
  });
});
