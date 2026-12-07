import { beforeEach, describe, expect, it, vi } from "vitest";

// Tombol Sinkronkan di laporan Grooming Loyalti (m3, review 2): membuka laporan TIDAK menulis; hanya tombol ini memanggil sinkron massal.
const s = vi.hoisted(() => ({ rpc: [] as { name: string; args: Record<string, unknown> }[], balas: [] as { data: unknown; error: unknown }[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error(`REDIRECT:${url}`), { url }); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async (name: string, args: Record<string, unknown>) => { s.rpc.push({ name, args }); return s.balas.shift() ?? { data: { pemilik_diproses: 0, pemilik_tersisa: 0 }, error: null }; } }),
}));
import { sinkronkanGroomingLoyalti } from "@/app/(app)/crm/grooming-loyalti/laporan/actions";

const form = () => { const f = new FormData(); f.set("dari", "2026-11-01"); f.set("sampai", "2026-11-30"); return f; };
const url = async () => { try { await sinkronkanGroomingLoyalti(form()); } catch (e) { return (e as { url?: string }).url ?? String(e); } return ""; };
beforeEach(() => { s.rpc = []; s.balas = []; });

describe("sinkronkanGroomingLoyalti", () => {
  it("memanggil sinkron massal berulang sampai tidak ada sisa, lalu kembali ke laporan dengan jumlah", async () => {
    s.balas = [{ data: { pemilik_diproses: 100, pemilik_tersisa: 40 }, error: null }, { data: { pemilik_diproses: 40, pemilik_tersisa: 0 }, error: null }];
    const u = await url();
    expect(s.rpc.map((r) => r.name)).toEqual(["loyalti_grooming_sinkron_massal", "loyalti_grooming_sinkron_massal"]);
    expect(s.rpc[0].args).toEqual({ p_maks: 100 });
    expect(u).toContain("/crm/grooming-loyalti/laporan?dari=2026-11-01&sampai=2026-11-30"); expect(u).toContain("sinkron=140"); expect(u).not.toContain("sisa=");
  });
  it("berhenti setelah 6 putaran dan melaporkan sisa", async () => {
    s.balas = Array.from({ length: 10 }, () => ({ data: { pemilik_diproses: 100, pemilik_tersisa: 900 }, error: null }));
    const u = await url();
    expect(s.rpc).toHaveLength(6); expect(u).toContain("sinkron=600"); expect(u).toContain("sisa=900");
  });
  it("akses ditolak = pesan peran; galat lain = pesan umum (tanpa galat mentah)", async () => {
    s.balas = [{ data: null, error: { message: "LG_AKSES: sinkron" } }];
    expect(decodeURIComponent(await url())).toContain("Hanya Owner, Admin, Admin Umum, dan Finance");
    s.balas = [{ data: null, error: { message: "relation x does not exist" } }];
    const u2 = decodeURIComponent(await url()); expect(u2).toContain("Sinkron gagal"); expect(u2).not.toContain("relation");
  });
});
