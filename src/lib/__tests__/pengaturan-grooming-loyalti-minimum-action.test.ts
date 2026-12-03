import { beforeEach, describe, expect, it, vi } from "vitest";

// Putaran 3 (M-3): program tidak boleh diaktifkan tanpa nilai minimum per stempel (stempel receh dapat ditimbun). Layar menolak lebih dulu; database juga menolak (LG_MINIMUM_WAJIB).
const s = vi.hoisted(() => ({ rpc: [] as { name: string; args: Record<string, unknown> }[], balas: [] as { data: unknown; error: unknown }[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error(`REDIRECT:${url}`), { url }); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async (name: string, args: Record<string, unknown>) => { s.rpc.push({ name, args }); return s.balas.shift() ?? { data: { ulang: false }, error: null }; } }),
}));
import { simpanGroomingLoyalti } from "@/app/(app)/pengaturan/grooming-loyalti/actions";

const U1 = "11111111-1111-4111-8111-111111111111";
function form(over: Record<string, string> = {}, aktif = true) {
  const f = new FormData();
  f.set("kunci", "kunci-uji-0001"); f.set("ambang", "6"); f.set("kedaluwarsa_hari", "180"); f.set("tanggal_mulai", "2026-12-04");
  f.append("item_hitung", U1); f.append("item_gratis", U1);
  if (aktif) f.set("aktif", "on");
  for (const [k, v] of Object.entries(over)) f.set(k, v);
  return f;
}
const url = async (f: FormData) => { try { await simpanGroomingLoyalti(f); } catch (e) { return (e as { url?: string }).url ?? String(e); } return ""; };
beforeEach(() => { s.rpc = []; s.balas = []; });

describe("simpanGroomingLoyalti: nilai minimum wajib saat aktif", () => {
  it("aktif tanpa minimum (kosong atau 0) ditolak di layar dan RPC tidak dipanggil", async () => {
    for (const v of ["", "0"]) {
      s.rpc = [];
      const u = decodeURIComponent(await url(form({ nilai_min_stempel: v })));
      expect(u).toContain("error="); expect(u).toContain("wajib lebih dari 0"); expect(s.rpc).toHaveLength(0);
    }
  });
  it("aktif dengan minimum > 0 memanggil RPC dengan nilai itu", async () => {
    const u = await url(form({ nilai_min_stempel: "20.000" }));
    expect(u).toContain("success=1"); expect(s.rpc).toHaveLength(1);
    expect(s.rpc[0].name).toBe("loyalti_grooming_simpan");
    expect((s.rpc[0].args.p_data as Record<string, unknown>).nilai_min_stempel).toBe(20000);
    expect((s.rpc[0].args.p_data as Record<string, unknown>).aktif).toBe(true);
  });
  it("mematikan program dengan minimum 0 tetap boleh", async () => {
    const u = await url(form({ nilai_min_stempel: "0" }, false));
    expect(u).toContain("success=1"); expect((s.rpc[0].args.p_data as Record<string, unknown>).aktif).toBe(false);
  });
  it("galat database LG_MINIMUM_WAJIB tampil sebagai kalimat yang jelas (bukan pesan umum)", async () => {
    s.balas = [{ data: null, error: { message: "LG_MINIMUM_WAJIB: nilai minimum per stempel (Rp) wajib lebih dari 0 agar program boleh aktif" } }];
    const u = decodeURIComponent(await url(form({ nilai_min_stempel: "1" })));
    expect(u).toContain("wajib lebih dari 0"); expect(u).not.toContain("Gagal menyimpan");
  });
});
