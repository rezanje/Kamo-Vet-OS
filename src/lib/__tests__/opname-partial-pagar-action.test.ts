import { beforeEach, expect, it, vi } from "vitest";

// Pagar darurat SO partial di server action simpanHasil ("Simpan semua & sesuaikan stok"): SO sebagian ditolak SEBELUM memanggil post_opname_atomic;
// SO global tidak berubah; kegagalan membaca tidak membuka jalan (database tetap memutuskan).
const s = vi.hoisted(() => ({ items: 0, itemsError: false, gate: true as unknown, gateError: false, gateThrows: false, rpcCalls: [] as { name: string; params: unknown }[], postError: null as null | { code: string; message: string } }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(decodeURIComponent(url)); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/no-dokumen", () => ({ nomorBerikutnya: async () => ({ nomor: "OPR.FICTION" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  rpc: async (name: string, params: unknown) => {
    s.rpcCalls.push({ name, params });
    if (name === "opname_partial_gate_aktif") { if (s.gateThrows) throw Error("network"); return s.gateError ? { data: null, error: { code: "PGRST202", message: "missing" } } : { data: s.gate, error: null }; }
    if (s.postError) return { data: null, error: s.postError };
    return { data: { result_id: "30000000-0000-4000-8000-000000000003", no_hasil: "OPR.FICTION", tanggal: "2026-12-04", no_faktur: null, already_posted: false, journal_ids: ["40000000-0000-4000-8000-000000000004"] }, error: null };
  },
  from(table: string) {
    const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: () => q,
      then(resolve: (r: unknown) => unknown) {
        if (table === "opname_order_items") return Promise.resolve({ data: null, count: s.itemsError ? null : s.items, error: s.itemsError ? { message: "boom" } : null }).then(resolve);
        return Promise.resolve({ data: [], error: null }).then(resolve);
      } };
    return q;
  },
}) }));
import { simpanHasil } from "@/app/(app)/pos/opname/actions";

const ORDER = "10000000-0000-4000-8000-000000000001";
const ITEM = "20000000-0000-4000-8000-000000000002";
const form = (kembali = "kasir") => { const f = new FormData(); f.set("order_id", ORDER); f.set("tanggal", "2026-12-04"); f.set("fisik", JSON.stringify({ [ITEM]: 1 })); f.set("kembali", kembali); return f; };
const run = async (f = form()) => { try { await simpanHasil(f); return ""; } catch (e) { return (e as Error).message; } };
const posted = () => s.rpcCalls.filter((c) => c.name === "post_opname_atomic").length;
beforeEach(() => { s.items = 0; s.itemsError = false; s.gate = true; s.gateError = false; s.gateThrows = false; s.rpcCalls = []; s.postError = null; });

it("SO sebagian + pagar menyala: ditolak dengan kalimat resmi SEBELUM memanggil post_opname_atomic", async () => {
  s.items = 3;
  const msg = await run();
  expect(msg).toContain("error=");
  expect(msg).toContain("SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.");
  expect(posted()).toBe(0);
});

it("pesan penolakan kembali ke layar asal (kasir dan kantor)", async () => {
  s.items = 1;
  expect(await run(form("kasir"))).toContain(`/kasir/opname/${ORDER}?error=`);
  expect(await run(form("pos"))).toContain(`/pos/opname/${ORDER}?error=`);
});

it("SO global (tanpa daftar barang): tidak berubah — memposting, tanpa memanggil pembaca pagar", async () => {
  s.items = 0;
  expect(await run()).toContain("success=");
  expect(posted()).toBe(1);
  expect(s.rpcCalls.map((c) => c.name)).toEqual(["post_opname_atomic"]);
});

it("SO sebagian dengan sakelar darurat dimatikan Owner (jawaban false eksplisit): perilaku lama, memposting", async () => {
  s.items = 2; s.gate = false;
  expect(await run()).toContain("success=");
  expect(posted()).toBe(1);
});

it("gagal membaca pagar / fungsi belum ada / jawaban bukan boolean: SO sebagian tetap ditolak (gagal tertutup)", async () => {
  s.items = 2;
  for (const set of [() => { s.gateError = true; }, () => { s.gateThrows = true; }, () => { s.gate = "false"; }, () => { s.gate = null; }]) {
    s.gateError = false; s.gateThrows = false; s.gate = true; s.rpcCalls = []; set();
    const msg = await run();
    expect(msg).toContain("SO partial hanya laporan");
    expect(posted()).toBe(0);
  }
});

it("gagal membaca daftar barang: tidak mengarang penolakan — database yang memutuskan (post_opname_atomic tetap dipanggil, pagar trigger menolak sendiri)", async () => {
  s.itemsError = true; s.gate = true;
  expect(await run()).toContain("success=");
  expect(posted()).toBe(1);
});

it("klien lama / tab lama yang lolos ke database: pesan database OPNAME_PARTIAL_LAPORAN ditampilkan tanpa kode", async () => {
  s.items = 0; // cek klien lolos (mis. daftar baru ditambahkan sesudahnya), database yang menolak
  s.postError = { code: "P0001", message: "OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian." };
  const msg = await run();
  expect(msg).toContain("error=SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.");
  expect(msg).not.toContain("OPNAME_PARTIAL_LAPORAN");
  expect(posted()).toBe(1);
});

it("pesan database lain (P0001) tetap diteruskan apa adanya", async () => {
  s.postError = { code: "P0001", message: "Hitungan barang berikut perlu diulang: Barang X" };
  expect(await run()).toContain("error=Hitungan barang berikut perlu diulang: Barang X");
});
