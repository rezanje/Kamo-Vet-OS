import { beforeEach, expect, it, vi } from "vitest";

// Server action: petugas ikut tersimpan saat SO dibuat (setelah perintah + lingkup), kegagalan petugas tidak membatalkan SO tetapi dikatakan;
// Buka kunci lewat opname_buka_kunci dengan alasan, jatuh ke hapus-langsung bila database belum punya fungsinya; pesan petugas/alasan diteruskan ramah.
const s = vi.hoisted(() => ({
  rpcCalls: [] as { name: string; params: Record<string, unknown> }[],
  rpcResult: {} as Record<string, { data?: unknown; error?: { code?: string; message: string } | null }>,
  deleted: 0, deleteError: null as null | { message: string }, insertedOrders: [] as Record<string, unknown>[], role: "OWNER",
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(decodeURIComponent(url)); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/no-dokumen", () => ({ nomorBerikutnya: async () => ({ nomor: "OPO.FICTION" }) }));
vi.mock("@/lib/shift", () => ({ getOpenShift: async () => null }));
vi.mock("@/lib/akses-akun", () => ({ aturanEfektif: () => ({}), bacaAkses: async () => ({}) }));
vi.mock("@/lib/akses", () => ({ bolehBukaPath: () => true }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  rpc: async (name: string, params: Record<string, unknown>) => { s.rpcCalls.push({ name, params }); return { data: null, error: null, ...(s.rpcResult[name] ?? {}) }; },
  from(table: string) {
    let op = "select"; let payload: Record<string, unknown> | undefined;
    const q = {
      select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: () => q, single: () => q,
      insert(v: Record<string, unknown>) { op = "insert"; payload = v; if (table === "opname_orders") s.insertedOrders.push(v); return q; },
      delete: () => { op = "delete"; return q; },
      upsert: () => { op = "upsert"; return q; },
      then(resolve: (r: unknown) => unknown) {
        if (op === "delete") { s.deleted++; return Promise.resolve({ error: s.deleteError }).then(resolve); }
        if (op === "insert" && table === "opname_orders") return Promise.resolve({ data: { id: "30000000-0000-4000-8000-000000000003" }, error: null }).then(resolve);
        if (op === "insert") return Promise.resolve({ error: null }).then(resolve);
        const data = table === "opname_orders" ? { id: "o", no_opname: "OPO.1", status: "Terbuka", warehouse_id: "w" } : table === "profiles" ? { role: s.role } : [];
        void payload;
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return q;
  },
}) }));
import { bukaKunci, buatPerintah } from "@/app/(app)/pos/opname/actions";
import { aturWajibPetugas, cabutPetugas, tugaskanPetugas } from "@/app/(app)/pos/opname/petugas-actions";

const WH = "10000000-0000-4000-8000-000000000001";
const U1 = "40000000-0000-4000-8000-000000000001";
const U2 = "40000000-0000-4000-8000-000000000002";
const K1 = "50000000-0000-4000-8000-000000000001";
const ORDER = "30000000-0000-4000-8000-000000000003";
const run = async (fn: () => Promise<unknown>) => { try { await fn(); return "(tidak redirect)"; } catch (e) { return (e as Error).message; } };
const buat = (extra: [string, string][] = []) => { const f = new FormData(); f.set("warehouse_id", WH); f.set("penanggung_jawab", "Kepala toko"); f.set("kembali", "pos"); f.set("dikerjakan_oleh", "Santhi dan Amanda"); for (const [k, v] of extra) f.append(k, v); return f; };
beforeEach(() => { s.rpcCalls = []; s.rpcResult = {}; s.deleted = 0; s.deleteError = null; s.insertedOrders = []; s.role = "OWNER"; });
const tug = () => s.rpcCalls.filter((c) => c.name === "opname_tugaskan");

it("buat SO tanpa petugas: perilaku lama (tidak ada panggilan opname_tugaskan), teks bebas Dikerjakan oleh tetap disimpan", async () => {
  const msg = await run(() => buatPerintah(buat()));
  expect(msg).toContain("success="); expect(msg).toContain("Perintah OPO.FICTION tersimpan.");
  expect(tug()).toHaveLength(0);
  expect(s.insertedOrders[0]).toMatchObject({ dikerjakan_oleh: "Santhi dan Amanda", penanggung_jawab: "Kepala toko" });
});

it("buat SO dengan petugas (akun dan akun|kategori): tiap pilihan diteruskan ke opname_tugaskan SESUDAH SO tersimpan, dengan id SO baru", async () => {
  const msg = await run(() => buatPerintah(buat([["petugas", U1], ["petugas", `${U2}|${K1}`], ["petugas", U1], ["petugas", "salah-bentuk"]])));
  expect(tug()).toEqual([
    { name: "opname_tugaskan", params: { p_order: ORDER, p_user: U1, p_category: null } },
    { name: "opname_tugaskan", params: { p_order: ORDER, p_user: U2, p_category: K1 } },
  ]);
  expect(msg).toContain("success="); expect(msg).toContain("2 petugas ditugaskan.");
  expect(s.insertedOrders[0]).toMatchObject({ dikerjakan_oleh: "Santhi dan Amanda" });
});

it("petugas gagal (akun nonaktif / cabang lain): SO tetap tersimpan, pesan terang-terangan dengan alasan database", async () => {
  s.rpcResult.opname_tugaskan = { error: { code: "P0001", message: "OPNAME_PETUGAS_BEDA_CABANG: akun ini tidak terdaftar di cabang gudang SO ini." } };
  const msg = await run(() => buatPerintah(buat([["petugas", U1]])));
  expect(msg).toContain("success="); expect(msg).toContain("Perintah OPO.FICTION tersimpan.");
  expect(msg).toContain("Petugas BELUM tersimpan"); expect(msg).toContain("akun ini tidak terdaftar di cabang gudang SO ini.");
  expect(msg).toContain("halaman detail"); expect(msg).not.toContain("OPNAME_PETUGAS_BEDA_CABANG");
});

it("database belum punya fitur petugas: SO tetap jadi, pesan menyebut fitur belum aktif (bukan galat teknis)", async () => {
  s.rpcResult.opname_tugaskan = { error: { code: "PGRST202", message: "Could not find the function public.opname_tugaskan" } };
  const msg = await run(() => buatPerintah(buat([["petugas", U1]])));
  expect(msg).toContain("success="); expect(msg).toContain("fitur petugas belum aktif di database"); expect(msg).not.toContain("PGRST202");
});

it("tugaskanPetugas: meneruskan semua pilihan; sebagian gagal -> jumlah berhasil dan gagal beserta alasan; kembali ke layar asal", async () => {
  const f = new FormData(); f.set("order_id", ORDER); f.set("kembali", "kasir"); f.append("petugas", U1); f.append("petugas", U2);
  let n = 0;
  s.rpcResult.opname_tugaskan = { error: null };
  expect(await run(() => tugaskanPetugas(f))).toBe(`/kasir/opname/${ORDER}?success=2 petugas ditambahkan.`);
  expect(tug().map((c) => c.params.p_user)).toEqual([U1, U2]);
  s.rpcCalls = [];
  Object.defineProperty(s.rpcResult, "opname_tugaskan", { configurable: true, get() { n += 1; return n === 1 ? { error: null } : { error: { code: "42501", message: "OPNAME_PETUGAS_BUKAN_PENGATUR: hanya Owner, Admin, Admin Umum, atau pembuat SO ini yang boleh mengatur petugas." } }; } });
  const msg = await run(() => tugaskanPetugas(f));
  expect(msg).toContain(`/kasir/opname/${ORDER}?error=`); expect(msg).toContain("1 petugas ditambahkan, 1 gagal"); expect(msg).toContain("hanya Owner, Admin");
  expect(msg).not.toContain("OPNAME_PETUGAS_BUKAN_PENGATUR");
});

it("tugaskanPetugas: tanpa pilihan atau SO tidak valid ditolak sebelum memanggil database", async () => {
  const f = new FormData(); f.set("order_id", ORDER);
  expect(await run(() => tugaskanPetugas(f))).toContain("Pilih minimal satu akun petugas.");
  const g = new FormData(); g.set("order_id", "bukan-uuid"); g.append("petugas", U1);
  expect(await run(() => tugaskanPetugas(g))).toContain("Perintah opname tidak valid.");
  expect(s.rpcCalls).toHaveLength(0);
});

it("cabutPetugas dan aturWajibPetugas meneruskan parameter benar dan menerjemahkan pesan celah", async () => {
  const c = new FormData(); c.set("order_id", ORDER); c.set("petugas_id", U1); c.set("alasan", "  pindah shift  "); c.set("kembali", "pos");
  expect(await run(() => cabutPetugas(c))).toContain("Penugasan dicabut");
  expect(s.rpcCalls.at(-1)).toEqual({ name: "opname_cabut_tugas", params: { p_id: U1, p_alasan: "pindah shift" } });
  const w = new FormData(); w.set("order_id", ORDER); w.set("wajib", "1");
  s.rpcResult.opname_petugas_wajib = { error: { code: "P0001", message: "OPNAME_PETUGAS_CELAH: ada barang dalam cakupan SO yang belum punya petugas." } };
  const gagal = await run(() => aturWajibPetugas(w));
  expect(s.rpcCalls.at(-1)).toEqual({ name: "opname_petugas_wajib", params: { p_order: ORDER, p_wajib: true } });
  expect(gagal).toContain("error="); expect(gagal).toContain("ada barang dalam cakupan SO yang belum punya petugas.");
  s.rpcResult.opname_petugas_wajib = { error: null };
  expect(await run(() => aturWajibPetugas(w))).toContain("Wajib petugas dinyalakan");
  const w0 = new FormData(); w0.set("order_id", ORDER); w0.set("wajib", "0");
  expect(await run(() => aturWajibPetugas(w0))).toContain("Wajib petugas dimatikan");
  expect(s.rpcCalls.at(-1)?.params).toEqual({ p_order: ORDER, p_wajib: false });
});

it("bukaKunci: lewat opname_buka_kunci dengan alasan dipangkas; tanpa alasan = null; tidak menghapus tabel langsung", async () => {
  expect(await bukaKunci("o", "i", "  salah hitung rak  ")).toEqual({ ok: true });
  expect(s.rpcCalls.at(-1)).toEqual({ name: "opname_buka_kunci", params: { p_order: "o", p_item: "i", p_alasan: "salah hitung rak" } });
  expect(await bukaKunci("o", "i")).toEqual({ ok: true });
  expect(s.rpcCalls.at(-1)?.params.p_alasan).toBeNull();
  expect(s.deleted).toBe(0);
});

it("bukaKunci: database lama tanpa fungsinya -> hapus langsung seperti dulu (perilaku lama utuh)", async () => {
  s.rpcResult.opname_buka_kunci = { error: { code: "PGRST202", message: "Could not find the function" } };
  expect(await bukaKunci("o", "i", "alasan")).toEqual({ ok: true });
  expect(s.deleted).toBe(1);
  s.deleteError = { message: "boom" };
  expect(await bukaKunci("o", "i")).toEqual({ ok: false, pesan: "Gagal membuka kunci barang ini." });
});

it("bukaKunci: wajib petugas / alasan wajib dari database diteruskan sebagai kalimat ramah tanpa kode, tanpa jatuh ke hapus-langsung", async () => {
  s.rpcResult.opname_buka_kunci = { error: { code: "42501", message: "OPNAME_PETUGAS_WAJIB: SO ini mewajibkan petugas. Akun kamu bukan petugas." } };
  expect(await bukaKunci("o", "i", "alasan sah")).toEqual({ ok: false, pesan: "SO ini mewajibkan petugas. Akun kamu bukan petugas." });
  s.rpcResult.opname_buka_kunci = { error: { code: "23514", message: "OPNAME_BUKA_ALASAN: Buka kunci harus disertai alasan (minimal 3 huruf)." } };
  expect(await bukaKunci("o", "i")).toEqual({ ok: false, pesan: "Buka kunci harus disertai alasan (minimal 3 huruf)." });
  s.rpcResult.opname_buka_kunci = { error: { code: "XX000", message: "sesuatu yang lain" } };
  expect(await bukaKunci("o", "i")).toEqual({ ok: false, pesan: "Gagal membuka kunci barang ini." });
  expect(s.deleted).toBe(0);
});
