import { beforeEach, describe, expect, it, vi } from "vitest";

// Aksi server "Batalkan transaksi tertunda" di layar tutup shift.
const fx = vi.hoisted(() => ({ user: { id: "kasir-a" } as { id: string } | null, shift: { id: "shift-1", shift_type: "petshop", opened_by: "kasir-a", branch_id: "b1", opening_balance: 0, status: "open" } as Record<string, unknown> | null,
  hasil: { ok: true } as { ok: true } | { ok: false; error: string }, batal: [] as unknown[], reval: [] as string[], noStruk: "POS-20261216-0073-RDGF" }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { fx.reval.push(p); } }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT:${u}`); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: fx.user } }) } }) }));
vi.mock("@/lib/tutup-shift", () => ({ bacaShift: async () => fx.shift, tutupShift: async () => ({ ok: true }) }));
vi.mock("@/lib/transaksi-tertunda", () => ({ batalkanTransaksiTertunda: async (_c: unknown, a: unknown) => { fx.batal.push(a); return fx.hasil; } }));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({}) }));
vi.mock("@/lib/jurnal-guard", () => ({ cekPeriode: async () => null }));

import { batalkanTransaksiTertundaKasir } from "@/app/kasir/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const redirectKe = async (f: FormData) => { try { await batalkanTransaksiTertundaKasir(f); return "TIDAK REDIRECT"; } catch (e) { return (e as Error).message; } };

beforeEach(() => {
  fx.user = { id: "kasir-a" }; fx.batal = []; fx.reval = [];
  fx.shift = { id: "shift-1", shift_type: "petshop", opened_by: "kasir-a", branch_id: "b1", opening_balance: 0, status: "open" };
  fx.hasil = { ok: true };
});

describe("batalkanTransaksiTertundaKasir", () => {
  it("belum login -> /login, tidak menghapus apa pun", async () => {
    fx.user = null;
    expect(await redirectKe(form({ saleId: "s1", shiftId: "shift-1" }))).toBe("REDIRECT:/login");
    expect(fx.batal).toEqual([]);
  });

  it("shift bukan milik kasir ini -> ditolak, tidak menghapus", async () => {
    fx.shift = { ...fx.shift, opened_by: "kasir-lain" };
    expect(await redirectKe(form({ saleId: "s1", shiftId: "shift-1" }))).toContain("REDIRECT:/kasir/tutup?error=");
    expect(fx.batal).toEqual([]);
  });

  it("shift sudah tertutup -> ditolak", async () => {
    fx.shift = { ...fx.shift, status: "closed" };
    expect(await redirectKe(form({ saleId: "s1", shiftId: "shift-1" }))).toContain("REDIRECT:/kasir/tutup?error=");
    expect(fx.batal).toEqual([]);
  });

  it("berhasil -> kembali ke layar tutup shift dengan pesan sukses; id, shift, kasir diteruskan ke pustaka", async () => {
    const r = await redirectKe(form({ saleId: "s1", shiftId: "shift-1" }));
    expect(r).toMatch(/^REDIRECT:\/kasir\/tutup\?ok=/);
    expect(fx.reval).toContain("/kasir/tutup");
    expect(fx.batal).toHaveLength(1);
    expect(fx.batal[0]).toMatchObject({ saleId: "s1", shiftId: "shift-1", cashierId: "kasir-a" });
  });

  it("ditolak pustaka -> pesan galat tampil di layar tutup shift", async () => {
    fx.hasil = { ok: false, error: "Transaksi tidak dapat dibatalkan." };
    expect(await redirectKe(form({ saleId: "s1", shiftId: "shift-1" }))).toBe(`REDIRECT:/kasir/tutup?error=${encodeURIComponent("Transaksi tidak dapat dibatalkan.")}`);
  });
});
