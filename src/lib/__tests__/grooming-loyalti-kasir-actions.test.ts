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
    expect(st.dipakai).toEqual([]);
  });
  it.each(["", "abc", 123 as unknown as string, "x".repeat(40)])("masukan tidak valid (%j): kosong tanpa kueri", async (id) => {
    expect(await kodeLoyaltiPemilikKasir(id)).toEqual({ vouchers: [], kodeKampanye: [] });
    expect(st.dipakai).toEqual([]);
  });
  it("login + id sah: membaca voucher dan kode milik pelanggan itu saja", async () => {
    expect(await kodeLoyaltiPemilikKasir(UUID)).toEqual({ vouchers: [], kodeKampanye: [] });
    expect(st.dipakai).toContain("vouchers");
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
    expect(await potonganKodeLoyaltiCabang("LYLV-AAAAAAAAAAAA", UUID, UUID, lines)).toEqual({ potongan: 60000 });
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
