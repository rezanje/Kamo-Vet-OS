import { beforeEach, describe, expect, it, vi } from "vitest";

// Info ringan Grooming Loyalti untuk layar kasir (m1, review 2): server action ASLI dengan Supabase diganti.
// Gagal apa pun (belum login, galat RPC, fungsi belum ada, jawaban asing, program mati) = {aktif:false}: layar tidak memanggil rencana sama sekali.
const s = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null, rpc: [] as string[], jawab: { data: { aktif: true, item_hitung: ["a", "b"] }, error: null } as { data: unknown; error: unknown }, lempar: false }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user } }) },
    rpc: async (name: string) => { s.rpc.push(name); if (s.lempar) throw new Error("putus"); return s.jawab; },
  }),
}));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({ id: "cabang" }) }));
vi.mock("@/lib/tutup-shift", () => ({ bacaShift: async () => null, tutupShift: async () => null }));
vi.mock("@/lib/jurnal-guard", () => ({ cekPeriode: async () => null }));
import { infoLoyaltiKasir } from "@/app/kasir/actions";

beforeEach(() => { s.user = { id: "u1" }; s.rpc = []; s.lempar = false; s.jawab = { data: { aktif: true, item_hitung: ["a", "b"] }, error: null }; });

describe("infoLoyaltiKasir", () => {
  it("program hidup: aktif dan daftar item yang dihitung (hanya teks)", async () => {
    s.jawab = { data: { aktif: true, item_hitung: ["a", 7, "b", null] }, error: null };
    expect(await infoLoyaltiKasir()).toEqual({ aktif: true, itemHitung: ["a", "b"] });
    expect(s.rpc).toEqual(["loyalti_grooming_info"]);
  });
  it("belum login: tidak memanggil database", async () => { s.user = null; expect(await infoLoyaltiKasir()).toEqual({ aktif: false, itemHitung: [] }); expect(s.rpc).toEqual([]); });
  it("program mati, galat RPC, jawaban asing, dan pengecualian jaringan semuanya = mati", async () => {
    s.jawab = { data: { aktif: false }, error: null }; expect((await infoLoyaltiKasir()).aktif).toBe(false);
    s.jawab = { data: { aktif: true, item_hitung: ["a"] }, error: { code: "PGRST202" } }; expect((await infoLoyaltiKasir()).aktif).toBe(false);
    s.jawab = { data: "aktif", error: null }; expect((await infoLoyaltiKasir()).aktif).toBe(false);
    s.jawab = { data: null, error: null }; expect((await infoLoyaltiKasir()).aktif).toBe(false);
    s.lempar = true; expect(await infoLoyaltiKasir()).toEqual({ aktif: false, itemHitung: [] });
  });
  it("aktif tetapi item_hitung bukan daftar = daftar kosong", async () => { s.jawab = { data: { aktif: true, item_hitung: "x" }, error: null }; expect(await infoLoyaltiKasir()).toEqual({ aktif: true, itemHitung: [] }); });
});
