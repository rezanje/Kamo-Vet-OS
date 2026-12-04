import { beforeEach, describe, expect, it, vi } from "vitest";

// V1: masa berlaku KODE voucher dapat diatur (kosong = sampai akhir masa kartu). Layar memvalidasi; database memvalidasi ulang.
const s = vi.hoisted(() => ({ rpc: [] as { name: string; args: Record<string, unknown> }[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error(`REDIRECT:${url}`), { url }); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async (name: string, args: Record<string, unknown>) => { s.rpc.push({ name, args }); return { data: { ulang: false }, error: null }; } }) }));
import { simpanGroomingLoyalti } from "@/app/(app)/pengaturan/grooming-loyalti/actions";

const U1 = "11111111-1111-4111-8111-111111111111";
function form(over: Record<string, string> = {}) {
  const f = new FormData();
  f.set("kunci", "kunci-uji-0001"); f.set("ambang", "6"); f.set("kedaluwarsa_hari", "180"); f.set("tanggal_mulai", "2026-12-04"); f.set("nilai_min_stempel", "20000");
  f.append("item_hitung", U1); f.append("item_gratis", U1); f.set("aktif", "on");
  for (const [k, v] of Object.entries(over)) f.set(k, v);
  return f;
}
const url = async (f: FormData) => { try { await simpanGroomingLoyalti(f); } catch (e) { return (e as { url?: string }).url ?? String(e); } return ""; };
beforeEach(() => { s.rpc = []; });

describe("simpanGroomingLoyalti: masa berlaku kode voucher", () => {
  it("kosong = null (sampai akhir masa kartu)", async () => {
    expect(await url(form())).toContain("success=1");
    expect((s.rpc[0].args.p_data as Record<string, unknown>).voucher_hari).toBeNull();
  });
  it("angka sah diteruskan", async () => {
    expect(await url(form({ voucher_hari: "45" }))).toContain("success=1");
    expect((s.rpc[0].args.p_data as Record<string, unknown>).voucher_hari).toBe(45);
  });
  it.each(["0", "-3", "3651", "2.5", "abc"])("nilai %s ditolak di layar tanpa memanggil database", async (v) => {
    const u = decodeURIComponent(await url(form({ voucher_hari: v })));
    expect(u).toContain("error="); expect(u).toContain("kode voucher"); expect(s.rpc).toHaveLength(0);
  });
});
