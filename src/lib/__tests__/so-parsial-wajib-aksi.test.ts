import { beforeEach, describe, expect, it, vi } from "vitest";

// Aksi tutup shift (kasir dan backoffice) dengan SO parsial wajib: Owner/Admin tanpa SO -> alasan dicatat SEBELUM menutup; kasir -> tidak ada langkah alasan, pesan database dipetakan.
const fx = vi.hoisted(() => ({ keputusan: "BOLEH" as string, rpc: [] as { fn: string; args: Record<string, unknown> }[], rpcGalat: null as string | null,
  tutup: [] as unknown[], tutupHasil: { ok: true } as { ok: true } | { ok: false; error: string },
  shift: { id: "shift-1", shift_type: "petshop", opened_by: "u1", branch_id: "b1", opening_balance: 0, status: "open" } as Record<string, unknown> }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT:${u}`); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  rpc: async (fn: string, args: Record<string, unknown>) => { fx.rpc.push({ fn, args });
    if (fn === "so_parsial_wajib_cek") return { data: { keputusan: fx.keputusan, berlaku: true, wajib: fx.keputusan !== "BOLEH", ada_so: false, punya_penjualan: true, peran_admin: fx.keputusan === "ALASAN_WAJIB", pencarian_gagal: false }, error: null };
    if (fn === "so_parsial_wajib_catat_alasan") return fx.rpcGalat ? { data: null, error: { code: "42501", message: fx.rpcGalat } } : { data: { perlu: true }, error: null };
    if (fn === "atur_so_parsial_wajib") return fx.rpcGalat ? { data: null, error: { code: "42501", message: fx.rpcGalat } } : { data: {}, error: null };
    return { data: null, error: null }; } }) }));
vi.mock("@/lib/tutup-shift", async () => ({ bacaShift: async () => fx.shift, tutupShift: async (_c: unknown, a: unknown) => { fx.tutup.push(a); return fx.tutupHasil; }, hitungShift: async () => ({ expected: 0, breakdown: {} }), PESAN_LACI_ORANG_LAIN: "x", pesanPenjagaLaci: (m: string) => m.replace(/^[A-Z_]+:\s*/, "") }));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({}) }));
vi.mock("@/lib/jurnal-guard", () => ({ cekPeriode: async () => null }));

import { tutupShiftKasir } from "@/app/kasir/actions";
import { aturSoParsialWajib, closeShift } from "@/app/(app)/pos/shift/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const jalan = async (fn: (f: FormData) => Promise<void>, f: FormData) => { try { await fn(f); return "TIDAK REDIRECT"; } catch (e) { return (e as Error).message; } };
const catat = () => fx.rpc.filter((c) => c.fn === "so_parsial_wajib_catat_alasan");

beforeEach(() => { fx.keputusan = "BOLEH"; fx.rpc = []; fx.rpcGalat = null; fx.tutup = []; fx.tutupHasil = { ok: true }; });

describe.each([["kasir /kasir/tutup", tutupShiftKasir, "/kasir/tutup/shift-1?success=closed", "/kasir/tutup?error="], ["backoffice /pos/shift", closeShift, "/pos/shift?success=close", "/pos/shift?error="]] as const)("%s", (_n, aksi, sukses, galat) => {
  it("SO sudah ada / tidak berlaku (BOLEH): tutup biasa, TANPA alasan dan tanpa mencatat apa pun", async () => {
    expect(await jalan(aksi, form({ shiftId: "shift-1", closing_balance: "0" }))).toContain(sukses);
    expect(fx.tutup).toHaveLength(1); expect(catat()).toEqual([]);
  });
  it("Owner/Admin tanpa SO + alasan sah: alasan dicatat dulu, lalu shift ditutup", async () => {
    fx.keputusan = "ALASAN_WAJIB";
    expect(await jalan(aksi, form({ shiftId: "shift-1", closing_balance: "0", alasan_so: "Toko ramai, SO belum sempat dibuat" }))).toContain(sukses);
    expect(catat()).toEqual([{ fn: "so_parsial_wajib_catat_alasan", args: { p_shift_id: "shift-1", p_alasan: "Toko ramai, SO belum sempat dibuat" } }]);
    expect(fx.tutup).toHaveLength(1);
  });
  it("Owner/Admin tanpa SO dan TANPA alasan: tidak ditutup, tidak mencatat", async () => {
    fx.keputusan = "ALASAN_WAJIB";
    expect(await jalan(aksi, form({ shiftId: "shift-1", closing_balance: "0" }))).toContain(galat);
    expect(fx.tutup).toEqual([]); expect(catat()).toEqual([]);
  });
  it("pencatat alasan ditolak database: tidak ditutup", async () => {
    fx.keputusan = "ALASAN_WAJIB"; fx.rpcGalat = "SO_PARSIAL_ALASAN_DITOLAK: hanya Owner/Admin";
    expect(await jalan(aksi, form({ shiftId: "shift-1", closing_balance: "0", alasan_so: "alasan yang cukup panjang" }))).toContain(galat);
    expect(fx.tutup).toEqual([]);
  });
  it("kasir tanpa SO (BLOKIR): tidak ada langkah alasan; penolakan database sampai ke layar sebagai satu kalimat", async () => {
    fx.keputusan = "BLOKIR"; fx.tutupHasil = { ok: false, error: "Buat SO parsial hari ini dulu" };
    const r = await jalan(aksi, form({ shiftId: "shift-1", closing_balance: "0", alasan_so: "kasir menulis alasan pun tidak dicatat" }));
    expect(r).toContain(galat + encodeURIComponent("Buat SO parsial hari ini dulu"));
    expect(catat()).toEqual([]);
  });
});

describe("aturSoParsialWajib", () => {
  it("menyalakan: kirim waktu sekarang + alasan; mematikan: null; tanpa alasan tidak memanggil database", async () => {
    expect(await jalan(aturSoParsialWajib, form({ aksi: "nyalakan", alasan: "Mulai berlaku atas perintah Andri" }))).toContain("success=so-on");
    const on = fx.rpc.find((c) => c.fn === "atur_so_parsial_wajib")!;
    expect(on.args.p_alasan).toBe("Mulai berlaku atas perintah Andri"); expect(typeof on.args.p_berlaku_mulai).toBe("string");
    fx.rpc = [];
    expect(await jalan(aturSoParsialWajib, form({ aksi: "matikan", alasan: "Dimatikan sementara" }))).toContain("success=so-off");
    expect(fx.rpc[0].args.p_berlaku_mulai).toBeNull();
    fx.rpc = [];
    expect(await jalan(aturSoParsialWajib, form({ aksi: "nyalakan", alasan: "x" }))).toContain("error=");
    expect(fx.rpc).toEqual([]);
  });
  it("database menolak (bukan Owner/Admin) -> pesan tanpa kode, tidak mengaku berhasil", async () => {
    fx.rpcGalat = "SO_PARSIAL_ATUR_DITOLAK: hanya Owner/Admin yang boleh mengubah aturan SO parsial wajib";
    const r = await jalan(aturSoParsialWajib, form({ aksi: "nyalakan", alasan: "coba coba" }));
    expect(r).toContain("error="); expect(r).not.toContain("success=");
  });
});
