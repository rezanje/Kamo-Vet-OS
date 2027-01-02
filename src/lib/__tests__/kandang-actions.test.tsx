// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Kandang } from "@/lib/kandang";

const f = vi.hoisted(() => ({ calls: [] as { name: string; args: Record<string, unknown> }[], gagal: {} as Record<string, { code?: string; message: string }> }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(`REDIRECT ${href}`); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  rpc: async (name: string, args: Record<string, unknown>) => { f.calls.push({ name, args }); return f.gagal[name] ? { data: null, error: f.gagal[name] } : { data: name === "clinic_cage_add" ? 2 : "stay", error: null }; },
}) }));
import { admitInpatient } from "@/app/(app)/klinik/rawat-inap/actions";
import { catatCepat, pilihKandang, tambahKandang } from "@/app/(app)/klinik/rawat-inap/kandang/actions";
import { TipeDanKandang } from "@/components/kandang/PilihKandang";

vi.stubGlobal("React", React);
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const S = "f1000000-0000-4000-8000-000000000001", K = "a1000000-0000-4000-8000-000000000001", K2 = "a1000000-0000-4000-8000-000000000002", B = "b1000000-0000-4000-8000-000000000001";
const form = (v: Record<string, string>) => { const d = new FormData(); for (const [k, x] of Object.entries(v)) d.set(k, x); return d; };
const ke = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return decodeURIComponent((e as Error).message).replace(/\+/g, " "); } };
beforeEach(() => { f.calls = []; f.gagal = {}; });

describe("masuk rawat inap + kandang", () => {
  const masuk = { visitId: "v", treatment_plan: "Infus", request_key: "k", stay_type: "sakit" };
  it("kandang dipasang setelah pasien masuk", async () => {
    expect(await ke(admitInpatient(form({ ...masuk, kandang_id: K, kandang_berbagi: "1" })))).toMatch(/rawat-inap\/stay\?success=admit(?!.*kandang)/);
    expect(f.calls[1]).toEqual({ name: "clinic_cage_assign", args: { p_stay_id: "stay", p_cage_id: K, p_berbagi: true } });
  });
  it("kandang keburu terisi: pasien tetap masuk, staf diminta memilih ulang", async () => {
    f.gagal.clinic_cage_assign = { message: "KANDANG_TERISI: x" };
    expect(await ke(admitInpatient(form({ ...masuk, kandang_id: K })))).toContain("success=admit&kandang=gagal");
  });
  it.each(["", "nanti"])("tanpa kandang (%j) tidak memanggil apa pun", async (v) => {
    await ke(admitInpatient(form({ ...masuk, kandang_id: v })));
    expect(f.calls).toHaveLength(1);
  });
  it("pasien gagal masuk: kandang tidak disentuh", async () => {
    f.gagal.clinic_admit_inpatient_typed = { message: "ditolak" };
    await ke(admitInpatient(form({ ...masuk, kandang_id: K })));
    expect(f.calls).toHaveLength(1);
  });
});

describe("aksi kandang", () => {
  it("menambah rentang nomor", async () => {
    expect(await ke(tambahKandang(form({ branch_id: B, nomor: "R1-R2", peruntukan: "ranap" })))).toContain("2 kandang ditambahkan");
    expect(f.calls[0].args).toEqual({ p_branch_id: B, p_codes: ["R1", "R2"], p_peruntukan: "ranap" });
  });
  it("pindah, kosongkan, dan tujuan kembali tidak bisa dibelokkan ke luar", async () => {
    expect(await ke(pilihKandang(form({ stayId: S, kandang_id: K, kembali: `/klinik/pet-hotel/${S}` })))).toBe(`REDIRECT /klinik/pet-hotel/${S}?success=kandang`);
    expect(await ke(pilihKandang(form({ stayId: S, kosongkan: "1", kembali: "https://jahat.test" })))).toBe("REDIRECT /klinik/rawat-inap/kandang?success=kandang-kosong");
    expect(f.calls[1].args.p_cage_id).toBeNull();
    expect(await ke(pilihKandang(form({ stayId: S, kembali: "x" })))).toContain("Pilih kandang dulu");
    expect(f.calls).toHaveLength(2);
  });
  it("catat cepat mengembalikan galat sebagai nilai dan membuang tombol tak dikenal", async () => {
    const d = form({ stayId: S, request_key: "kunci-12345", catatan: " " }); d.append("ketuk", "pipis"); d.append("ketuk", "aneh");
    expect(await catatCepat(d)).toEqual({ ok: true });
    expect(f.calls[0].args).toMatchObject({ p_taps: ["pipis"], p_catatan: null, p_paramedic_id: null });
    f.gagal.clinic_inpatient_quick_log = { message: "KANDANG_PULANG: pasien sudah pulang" };
    expect(await catatCepat(d)).toEqual({ ok: false, error: "Pasien sudah pulang." });
  });
});

describe("pilihan di formulir masuk", () => {
  const k = (id: string, code: string, isi: string[] = []): Kandang => ({ id, branch_id: B, branch_name: "B", code, peruntukan: "semua", catatan: null, is_active: true,
    penghuni: isi.map((n) => ({ stay_id: n, branch_id: B, branch_name: "B", stay_type: "sakit", condition_status: "stabil", admitted_at: "2026-12-31T00:00:00Z", pet_name: n, species: null, owner_name: null })) });
  const render = async (kandang: Kandang[] | null) => { const host = document.createElement("div"); document.body.append(host); const root = createRoot(host); await act(async () => root.render(<form><TipeDanKandang kandang={kandang} branchId={B} /></form>)); return host.querySelector("form")!; };
  it("kandang terisi wajib dicentang berbagi; isian draf yang dipulihkan ikut terbaca", async () => {
    const el = await render([k(K, "R1"), k(K2, "R2", ["Mochi"])]);
    const pilih = el.querySelector<HTMLSelectElement>('[name="kandang_id"]')!;
    expect(pilih.required).toBe(true); expect(el.querySelector('[name="kandang_berbagi"]')).toBeNull();
    await act(async () => { pilih.value = K2; pilih.dispatchEvent(new Event("vetos:numeric-sync")); });
    expect(el.querySelector<HTMLInputElement>('[name="kandang_berbagi"]')!.required).toBe(true);
    expect(el.textContent).toContain("Memang berbagi kandang dengan Mochi"); expect(el.checkValidity()).toBe(false);
    await act(async () => { pilih.value = K; pilih.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(el.checkValidity()).toBe(true); expect(new FormData(el).get("kandang_id")).toBe(K);
  });
  it("fitur belum terpasang atau daftar kosong: formulir lama tetap jalan", async () => {
    for (const x of [null, []]) { const el = await render(x); expect(el.querySelector('[name="kandang_id"]')).toBeNull(); expect(el.checkValidity()).toBe(true); expect(new FormData(el).get("stay_type")).toBe("sakit"); }
  });
});
