import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ updates: [] as Record<string, unknown>[], jurnal: [] as { lines: { code: string; debit: number; credit: number }[] }[], tersimpan: true }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(u); } }));
vi.mock("@/lib/posting", () => ({ postJournal: async (_: unknown, j: (typeof h.jurnal)[number]) => { h.jurnal.push(j); } }));
vi.mock("@/lib/kas-akun", () => ({ kodeAkunBayar: async () => "120002" }));
vi.mock("@/lib/jurnal-guard", () => ({ cekPeriode: async () => null, jurnalTersimpan: async () => h.tersimpan }));
vi.mock("@/lib/master-guard", () => {
  const baris = { id: "k1", jumlah: 500_000, status: "Menunggu", employee_id: "e", employees: { nama: "UJI", branch_id: null } };
  const q: Record<string, unknown> = {
    select: () => q, eq: () => q, maybeSingle: async () => ({ data: baris }),
    update: (x: Record<string, unknown>) => { h.updates.push(x); return q; },
    then: (ok: (v: unknown) => unknown) => ok({ data: [{ id: "k1" }], error: null }),
  };
  const s = { from: () => q, auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } };
  return { assertPayrollOwner: async () => s, assertHrisManager: async () => s };
});

import { setujuiKasbon } from "@/app/(app)/hris/pengajuan/actions";
const form = () => { const f = new FormData(); f.set("id", "k1"); f.set("tenor_bulan", "2"); return f; };
beforeEach(() => { h.updates = []; h.jurnal = []; h.tersimpan = true; });

it("kasbon yang disetujui masuk ke Kasbon Karyawan, bukan Kasbon Selisih Closing, dan akunnya dicatat", async () => {
  await expect(setujuiKasbon(form())).rejects.toThrow("success=kasbon");
  expect(h.updates).toEqual([expect.objectContaining({ status: "Disetujui", akun_piutang: "182011" })]);
  expect(h.jurnal[0].lines).toEqual([{ code: "182011", debit: 500_000, credit: 0 }, { code: "120002", debit: 0, credit: 500_000 }]);
});

it("jurnal gagal: pencairan dan catatan akunnya dibatalkan", async () => {
  h.tersimpan = false;
  await expect(setujuiKasbon(form())).rejects.toThrow("error=");
  expect(h.updates.at(-1)).toMatchObject({ status: "Menunggu", akun_piutang: null });
});
