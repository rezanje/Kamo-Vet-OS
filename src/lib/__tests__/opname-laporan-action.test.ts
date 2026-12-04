import { beforeEach, expect, it, vi } from "vitest";

// Server action Simpan laporan / Ubah laporan / Batalkan laporan: hanya memanggil fungsi laporan (tidak pernah post_opname_atomic), validasi bentuk di server,
// pesan database dilepas dari kodenya, galat teknis tidak bocor, jawaban rusak ditolak.
const s = vi.hoisted(() => ({ rpcCalls: [] as { name: string; params: unknown }[], result: null as unknown, error: null as null | { code: string; message: string }, throws: false }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(decodeURIComponent(url)); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/no-dokumen", () => ({ nomorBerikutnya: async () => ({ nomor: "OPR.FICTION" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  rpc: async (name: string, params: unknown) => { s.rpcCalls.push({ name, params }); if (s.throws) throw Error("network"); return { data: s.error ? null : s.result, error: s.error }; },
  from() { const q = { select: () => q, eq: () => q, maybeSingle: () => q, then(r: (x: unknown) => unknown) { return Promise.resolve({ data: null, error: null }).then(r); } }; return q; },
}) }));
import { batalkanLaporan, simpanLaporan, ubahLaporan } from "@/app/(app)/pos/opname/actions";

const ORDER = "10000000-0000-4000-8000-000000000001";
const LAP = "10000000-0000-4000-8000-000000000009";
const ITEM = "20000000-0000-4000-8000-000000000002";
const ok = (extra: object = {}) => ({ laporan_id: LAP, no_bukti: "LSP.00001", status: "aktif", revisi: 1, ...extra });
const form = (o: Record<string, string> = {}) => { const f = new FormData(); const base: Record<string, string> = { order_id: ORDER, tanggal: "2026-12-04", fisik: JSON.stringify({ [ITEM]: 3 }), kembali: "pos", laporan_id: LAP, alasan: "salah hitung rak" }; for (const [k, v] of Object.entries({ ...base, ...o })) f.set(k, v); return f; };
const run = async (fn: (f: FormData) => Promise<void>, f: FormData) => { try { await fn(f); return ""; } catch (e) { return (e as Error).message; } };
const names = () => s.rpcCalls.map((c) => c.name);
beforeEach(() => { s.rpcCalls = []; s.result = ok(); s.error = null; s.throws = false; });

it("simpanLaporan: memanggil simpan_opname_laporan (bukan post_opname_atomic) dengan order, tanggal, hitungan; kembali ke layar asal dengan nomor bukti", async () => {
  const m = await run(simpanLaporan, form());
  expect(names()).toEqual(["simpan_opname_laporan"]);
  expect(s.rpcCalls[0].params).toEqual({ p_order_id: ORDER, p_tanggal: "2026-12-04", p_counts: { [ITEM]: 3 } });
  expect(m).toContain(`/pos/opname/${ORDER}?success=`);
  expect(m).toContain("Laporan LSP.00001 tersimpan. Stok dan jurnal tidak berubah.");
  expect(await run(simpanLaporan, form({ kembali: "kasir" }))).toContain(`/kasir/opname/${ORDER}?success=`);
});

it("simpanLaporan: sudah tersimpan (already_saved) -> kalimat jelas, bukan laporan baru", async () => {
  s.result = ok({ already_saved: true });
  expect(await run(simpanLaporan, form())).toContain("sudah tersimpan. Tidak ada laporan baru.");
});

it("simpanLaporan: bentuk salah ditolak SEBELUM memanggil database", async () => {
  for (const f of [form({ order_id: "x" }), form({ tanggal: "04-12-2026" }), form({ fisik: "bukan json" }), form({ fisik: JSON.stringify([1]) }), form({ fisik: JSON.stringify({ x: 1 }) }), form({ fisik: JSON.stringify({ [ITEM]: -1 }) }), form({ fisik: JSON.stringify({ [ITEM]: "3" }) })]) {
    expect(await run(simpanLaporan, f)).toContain("error=");
  }
  expect(s.rpcCalls).toHaveLength(0);
});

it("simpanLaporan: pesan database dilepas dari kode; galat teknis tidak bocor; jawaban rusak ditolak; jaringan putus ditolak", async () => {
  s.error = { code: "P0001", message: "OPNAME_LAPORAN_SUDAH_ADA: Laporan LSP.00003 sudah tersimpan untuk perintah ini. Hanya Owner yang boleh mengubahnya lewat Ubah laporan." };
  expect(await run(simpanLaporan, form())).toContain("Laporan LSP.00003 sudah tersimpan untuk perintah ini.");
  s.error = { code: "XX000", message: "relation secret detail" };
  const m = await run(simpanLaporan, form()); expect(m).toContain("belum dapat dipastikan"); expect(m).not.toContain("secret");
  s.error = null; s.result = { aneh: true };
  expect(await run(simpanLaporan, form())).toContain("belum dapat dipastikan");
  s.result = ok(); s.throws = true;
  expect(await run(simpanLaporan, form())).toContain("belum dapat dipastikan");
});

it("ubahLaporan: memanggil ubah_opname_laporan dengan laporan, hitungan yang diubah, alasan; revisi baru dilaporkan", async () => {
  s.result = ok({ revisi: 2 });
  const m = await run(ubahLaporan, form());
  expect(names()).toEqual(["ubah_opname_laporan"]);
  expect(s.rpcCalls[0].params).toEqual({ p_laporan_id: LAP, p_counts: { [ITEM]: 3 }, p_alasan: "salah hitung rak" });
  expect(m).toContain("Revisi 2 laporan LSP.00001 tersimpan; revisi sebelumnya tetap tercatat.");
  s.result = ok({ tidak_berubah: true });
  expect(await run(ubahLaporan, form())).toContain("revisi baru tidak dibuat");
});

it("ubahLaporan: alasan kurang dari 3 / lebih dari 500, hitungan kosong, id rusak ditolak sebelum database", async () => {
  for (const f of [form({ alasan: "ab" }), form({ alasan: "x".repeat(501) }), form({ alasan: "   " }), form({ fisik: "{}" }), form({ laporan_id: "x" }), form({ fisik: JSON.stringify({ [ITEM]: -2 }) })]) expect(await run(ubahLaporan, f)).toContain("error=");
  expect(s.rpcCalls).toHaveLength(0);
});

it("ubahLaporan: bukan Owner / laporan batal -> kalimat database diteruskan tanpa kode", async () => {
  s.error = { code: "42501", message: "OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh mengubah laporan SO sebagian." };
  expect(await run(ubahLaporan, form())).toContain("Hanya Owner yang boleh mengubah laporan SO sebagian.");
  s.error = { code: "P0001", message: "OPNAME_LAPORAN_BATAL: Laporan LSP.00001 sudah dibatalkan dan tidak bisa diubah lagi." };
  expect(await run(ubahLaporan, form())).toContain("sudah dibatalkan dan tidak bisa diubah lagi.");
});

it("batalkanLaporan: memanggil batalkan_opname_laporan dengan alasan; sudah batal -> kalimat jelas; alasan pendek ditolak", async () => {
  s.result = ok({ status: "batal", sudah_batal: false });
  const m = await run(batalkanLaporan, form());
  expect(names()).toEqual(["batalkan_opname_laporan"]);
  expect(s.rpcCalls[0].params).toEqual({ p_laporan_id: LAP, p_alasan: "salah hitung rak" });
  expect(m).toContain("dibatalkan; riwayat tetap tersimpan.");
  s.result = ok({ status: "batal", sudah_batal: true });
  expect(await run(batalkanLaporan, form())).toContain("sudah dibatalkan sebelumnya");
  s.rpcCalls = [];
  expect(await run(batalkanLaporan, form({ alasan: "ab" }))).toContain("error=");
  expect(s.rpcCalls).toHaveLength(0);
});

it("tidak satu pun aksi laporan memanggil jalur stok/hasil (post_opname_atomic, cancel_opname_draft)", async () => {
  await run(simpanLaporan, form()); await run(ubahLaporan, form()); await run(batalkanLaporan, form());
  expect(names().some((n) => n === "post_opname_atomic" || n === "cancel_opname_draft")).toBe(false);
});
