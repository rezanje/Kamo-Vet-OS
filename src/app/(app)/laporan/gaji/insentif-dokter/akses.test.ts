import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "OWNER", aktif: true, user: true, boleh: true }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: state.user ? { id: "u" } : null }, error: null }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: state.role, is_active: state.aktif }, error: null }) }) }) }),
}) }));
vi.mock("@/lib/akses-akun", () => ({
  bacaAkses: async () => ({ rules: [], rulesError: null }),
  aturanEfektif: () => [],
}));
vi.mock("@/lib/akses", () => ({ bolehBukaPath: () => state.boleh }));

import { periksaAksesInsentifDokter } from "./akses";

beforeEach(() => { state.role = "OWNER"; state.aktif = true; state.user = true; state.boleh = true; });

it("OWNER dan FINANCE aktif dengan izin menu boleh", async () => {
  expect((await periksaAksesInsentifDokter()).ok).toBe(true);
  state.role = "FINANCE";
  expect((await periksaAksesInsentifDokter()).ok).toBe(true);
});
it.each(["ADMIN", "DOCTOR", "STAFF", "ADMIN_ONLINE"])("%s ditolak walau izin menu ada", async (role) => {
  state.role = role;
  expect(await periksaAksesInsentifDokter()).toMatchObject({ ok: false, status: 403 });
});
it("FINANCE tanpa izin menu, akun nonaktif, atau tanpa sesi ditolak", async () => {
  state.role = "FINANCE"; state.boleh = false;
  expect(await periksaAksesInsentifDokter()).toMatchObject({ ok: false, status: 403 });
  state.boleh = true; state.aktif = false;
  expect(await periksaAksesInsentifDokter()).toMatchObject({ ok: false, status: 403 });
  state.aktif = true; state.user = false;
  expect(await periksaAksesInsentifDokter()).toMatchObject({ ok: false, status: 401 });
});
