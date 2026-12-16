// Berkas SINTETIS; klien database palsu. Kolom Shopee asli belum terverifikasi.
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null, role: "FINANCE", active: true,
  sales: [] as Row[], rpc: [] as { name: string; args: Record<string, unknown> }[],
  rpcOut: { data: null as unknown, error: null as null | { message: string } }, revalidated: [] as string[], requests: 0, maxRowsSeen: 0,
}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { db.revalidated.push(p); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: db.user } }) },
    rpc: async (name: string, args: Record<string, unknown>) => { db.rpc.push({ name, args }); return db.rpcOut; },
    from(table: string) {
      if (table === "profiles") {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: db.user ? { role: db.role, is_active: db.active } : null, error: null }) };
        return q;
      }
      const eqs: [string, unknown][] = []; const ins: [string, unknown[]][] = []; const isn: string[] = [];
      const rows = () => db.sales.filter(r => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, v]) => v.includes(r[c])) && isn.every(c => r[c] == null));
      const q = {
        select: () => q, order: () => q,
        eq(c: string, v: unknown) { eqs.push([c, v]); return q; },
        in(c: string, v: unknown[]) { ins.push([c, v]); return q; },
        is(c: string) { isn.push(c); return q; },
        // PostgREST max_rows = 1000: sisanya diam-diam terpotong, seperti di hosted.
        range(from: number, to: number) { db.requests++; const all = rows(); const out = all.slice(from, Math.min(to + 1, from + 1000)); db.maxRowsSeen = Math.max(db.maxRowsSeen, out.length); return Promise.resolve({ data: out, count: all.length, error: null }); },
      };
      return q;
    },
  }),
}));

import { konfirmasiPencairanShopee, previewPencairanShopee } from "@/app/(app)/penjualan/online/pencairan-shopee-actions";

const BR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HEAD = ["No. Pesanan", "Tanggal Dana Dilepaskan", "Biaya Administrasi", "Total Penghasilan"];
async function berkas(rows: (string | number)[][], nama = "Income.sample.xlsx"): Promise<File> {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Income");
  ws.addRow(HEAD); rows.forEach(r => ws.addRow(r));
  return new File([new Uint8Array(await wb.xlsx.writeBuffer())], nama);
}
const sale = (ref: string, over: Row = {}): Row => ({ id: `id-${ref}`, external_ref: ref, no_struk: `ON-${ref}`, total: 10000, branch_id: BR, branches: { name: "Toko A" },
  marketplace_status: "piutang", voided_at: null, disbursed_at: null, created_at: "2026-12-01T00:00:00Z", channel: "Shopee", ...over });
const form = (f: File | null, extra: Record<string, string> = {}) => { const fd = new FormData(); if (f) fd.set("file", f); for (const [k, v] of Object.entries(extra)) fd.set(k, v); return fd; };

beforeEach(() => {
  db.user = { id: "u1" }; db.role = "FINANCE"; db.active = true; db.rpc = []; db.revalidated = []; db.requests = 0; db.maxRowsSeen = 0;
  db.rpcOut = { data: null, error: null };
  db.sales = [sale("SHP00001"), sale("SHP00002"), sale("SHP00003", { marketplace_status: "cair", disbursed_at: "2026-12-05T01:00:00Z" })];
});

describe("previewPencairanShopee", () => {
  it("tidak menulis apa pun dan mengelompokkan baris", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500], ["SHP00003", "2026-12-10", 0, 9000], ["SHP99999", "2026-12-10", 0, 700]]);
    const r = await previewPencairanShopee(form(f));
    expect(r.error).toBeUndefined();
    expect(db.rpc).toEqual([]);
    expect(db.revalidated).toEqual([]);
    expect(r.pratinjau!.kelompok.cocok.map(x => x.orderNo)).toEqual(["SHP00001"]);
    expect(r.pratinjau!.kelompok.sudahCair.map(x => x.orderNo)).toEqual(["SHP00003"]);
    expect(r.pratinjau!.kelompok.tidakAda.map(x => x.orderNo)).toEqual(["SHP99999"]);
    expect(r.pratinjau!.orderSistemTidakDiBerkas).toBe(1); // SHP00002
    expect(r.hash).toHaveLength(64);
  });
  it("Admin Online ditolak, tanpa login ditolak, akun nonaktif ditolak", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 0, 9000]]);
    db.role = "ADMIN_ONLINE";
    expect((await previewPencairanShopee(form(f))).error).toMatch(/Admin Online/);
    db.role = "FINANCE"; db.user = null;
    expect((await previewPencairanShopee(form(f))).error).toMatch(/Masuk kembali/);
    db.user = { id: "u1" }; db.active = false;
    expect((await previewPencairanShopee(form(f))).error).toMatch(/tidak aktif/);
    expect(db.rpc).toEqual([]);
  });
  it("header tidak dikenali: pesan memuat header yang ditemukan", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Income"); ws.addRow(["Foo", "Bar"]); ws.addRow([1, 2]);
    const f = new File([new Uint8Array(await wb.xlsx.writeBuffer())], "x.xlsx");
    const r = await previewPencairanShopee(form(f));
    expect(r.error).toMatch(/kolom tidak dikenali/i);
    expect(r.error).toMatch(/Foo/);
    expect(r.kolomDitemukan).toEqual(["Foo", "Bar"]);
  });
  it("bukan .xlsx / tanpa file ditolak", async () => {
    expect((await previewPencairanShopee(form(null))).error).toMatch(/Pilih file/);
    expect((await previewPencairanShopee(form(new File(["a"], "a.csv")))).error).toMatch(/\.xlsx/);
  });
  it("order belum cair > 1000 tetap terbaca lengkap (tanpa batas 1000 baris)", async () => {
    db.sales = Array.from({ length: 1300 }, (_, i) => sale(`BULK${String(i).padStart(5, "0")}`));
    const f = await berkas([["BULK00000", "2026-12-10", 0, 9000]]);
    const r = await previewPencairanShopee(form(f));
    expect(r.error).toBeUndefined();
    expect(r.pratinjau!.orderSistemTidakDiBerkas).toBe(1299);
    expect(db.maxRowsSeen).toBeLessThanOrEqual(500);
  });
});

describe("konfirmasiPencairanShopee", () => {
  const args = (over: Record<string, string> = {}) => ({ branch_id: BR, tanggal: "2026-12-10", dana_masuk: "17500", account_id: "", ...over });
  const OK = { idempotent: false, reference: "CAIR-20261210-001", orders: 2, nominal: 17500, komisi: 2500, dana_dikecualikan: 0, anomali: [] };
  it("memanggil online_disburse_import dengan argumen yang benar (potongan = total − dana, hash sha-256 berkas)", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500], ["SHP00002", "2026-12-10", 1000, 9000]], "Income.sample.xlsx");
    const hash = createHash("sha256").update(new Uint8Array(await f.arrayBuffer())).digest("hex");
    db.rpcOut = { data: OK, error: null };
    const r = await konfirmasiPencairanShopee(form(f, args()));
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/CAIR-20261210-001 tercatat/);
    expect(db.rpc).toHaveLength(1);
    expect(db.rpc[0]).toEqual({ name: "online_disburse_import", args: {
      p_marketplace: "Shopee", p_branch: BR, p_tanggal_masuk: "2026-12-10", p_account_id: null, p_dana_masuk: 17500,
      p_lines: [{ order_ref: "SHP00001", dana: 8500, potongan: 1500 }, { order_ref: "SHP00002", dana: 9000, potongan: 1000 }],
      p_file_name: "Income.sample.xlsx", p_file_hash: hash,
    } });
    expect(db.revalidated).toContain("/penjualan/online");
  });
  it("pesan idempoten bila RPC mengembalikan idempotent=true", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500]]);
    db.rpcOut = { data: { ...OK, idempotent: true }, error: null };
    const r = await konfirmasiPencairanShopee(form(f, args({ dana_masuk: "8500" })));
    expect(r.ok).toBe(true); expect(r.idempotent).toBe(true);
    expect(r.message).toMatch(/sudah pernah dicatat/);
  });
  it("galat database (mis. mutasi bank tidak sama) diteruskan apa adanya, tidak ada revalidate", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500]]);
    db.rpcOut = { data: null, error: { message: "Dana masuk di bank (Rp 1) tidak sama dengan jumlah dana di berkas (Rp 8.500). Pencairan tidak dibukukan." } };
    const r = await konfirmasiPencairanShopee(form(f, args({ dana_masuk: "1" })));
    expect(r.ok).toBe(false); expect(r.error).toMatch(/tidak sama dengan jumlah dana/);
    expect(db.revalidated).toEqual([]);
  });
  it("Admin Online & tanpa login ditolak SEBELUM menyentuh RPC", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500]]);
    db.role = "ADMIN_ONLINE";
    expect((await konfirmasiPencairanShopee(form(f, args()))).ok).toBe(false);
    db.role = "FINANCE"; db.user = null;
    expect((await konfirmasiPencairanShopee(form(f, args()))).ok).toBe(false);
    expect(db.rpc).toEqual([]);
  });
  it("kelompok yang tidak ada di berkas, tanggal masa depan, dan nomor ganda ditolak tanpa RPC", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500]]);
    expect((await konfirmasiPencairanShopee(form(f, args({ tanggal: "2026-12-11" })))).error).toMatch(/tidak ada di berkas/);
    const masaDepan = await berkas([["SHP00001", "2099-01-01", 1500, 8500]]);
    expect((await konfirmasiPencairanShopee(form(masaDepan, args({ tanggal: "2099-01-01" })))).error).toMatch(/masa depan/);
    const ganda = await berkas([["SHP00001", "2026-12-10", 1500, 8500], ["SHP00001", "2026-12-10", 1500, 8500], ["SHP00002", "2026-12-10", 0, 9000]]);
    expect((await konfirmasiPencairanShopee(form(ganda, args()))).error).toMatch(/ganda/);
    expect(db.rpc).toEqual([]);
  });
  it("input tidak valid (dana kosong, uuid rusak)", async () => {
    const f = await berkas([["SHP00001", "2026-12-10", 1500, 8500]]);
    expect((await konfirmasiPencairanShopee(form(f, args({ dana_masuk: "" })))).error).toMatch(/dana yang masuk/);
    expect((await konfirmasiPencairanShopee(form(f, args({ branch_id: "x" })))).error).toMatch(/Toko/);
    expect(db.rpc).toEqual([]);
  });

  describe("kelompok > 1000 baris (batas RPC)", () => {
    const N = 2300;
    const ref = (i: number) => `BIG${String(i).padStart(5, "0")}`;
    const siapkan = async () => {
      db.sales = Array.from({ length: N }, (_, i) => sale(ref(i)));
      return berkas(Array.from({ length: N }, (_, i) => [ref(i), "2026-12-10", 1000, 9000]), "Besar.xlsx");
    };
    const lulus = () => { db.rpcOut = { data: { ...OK, orders: 1, nominal: 1, komisi: 0 }, error: null }; };
    it("dipecah <= 1000 baris per panggilan, kunci idempotensi berbeda per bagian, dana masuk = jumlah bagian, dan deterministik", async () => {
      const f = await siapkan(); lulus();
      const hash = createHash("sha256").update(new Uint8Array(await f.arrayBuffer())).digest("hex");
      const r = await konfirmasiPencairanShopee(form(f, args({ dana_masuk: String(N * 9000) })));
      expect(r.ok).toBe(true);
      expect(db.rpc.map(c => (c.args.p_lines as unknown[]).length)).toEqual([1000, 1000, 300]);
      expect(db.rpc.map(c => c.args.p_dana_masuk)).toEqual([9000000, 9000000, 2700000]);
      const hashes = db.rpc.map(c => c.args.p_file_hash as string);
      expect(new Set(hashes).size).toBe(3);
      expect(hashes).toEqual([1, 2, 3].map(i => createHash("sha256").update(`${hash}:${i}/3`).digest("hex")));
      expect(hashes.every(h => h.length === 64)).toBe(true);
      const refs = db.rpc.flatMap(c => (c.args.p_lines as { order_ref: string }[]).map(l => l.order_ref));
      expect(refs).toEqual([...refs].sort()); expect(new Set(refs).size).toBe(N);
      expect(r.orders).toBe(3);
      expect(r.message).toMatch(/3 bagian/);
      // Ulang dengan berkas sama -> argumen RPC identik (idempotensi di database bekerja per kunci).
      const pertama = JSON.stringify(db.rpc.map(c => c.args)); db.rpc = [];
      await konfirmasiPencairanShopee(form(f, args({ dana_masuk: String(N * 9000) })));
      expect(JSON.stringify(db.rpc.map(c => c.args))).toBe(pertama);
    });
    it("mutasi bank tidak sama dengan jumlah berkas ditolak SEBELUM panggilan pertama (hindari pembukuan sebagian)", async () => {
      const f = await siapkan(); lulus();
      const r = await konfirmasiPencairanShopee(form(f, args({ dana_masuk: "123" })));
      expect(r.ok).toBe(false); expect(r.error).toMatch(/tidak sama dengan jumlah dana/);
      expect(db.rpc).toEqual([]);
    });
    it("gagal di bagian ke-2: pesan menyebut bagian sebelumnya sudah tercatat dan aman diulang", async () => {
      const f = await siapkan();
      let n = 0;
      const rpcAsli = db.rpcOut;
      Object.defineProperty(db, "rpcOut", { configurable: true, get: () => (++n === 2 ? { data: null, error: { message: "koneksi putus" } } : { data: { ...OK, reference: `CAIR-${n}` }, error: null }), set: v => { Object.defineProperty(db, "rpcOut", { value: v, writable: true, configurable: true }); } });
      const r = await konfirmasiPencairanShopee(form(f, args({ dana_masuk: String(N * 9000) })));
      Object.defineProperty(db, "rpcOut", { value: rpcAsli, writable: true, configurable: true });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/Bagian 2\/3 gagal; 1 bagian sebelumnya SUDAH tercatat \(CAIR-1\)/);
      expect(db.rpc).toHaveLength(2);
    });
    it("kelompok persis 1000 baris tetap satu panggilan dengan hash berkas apa adanya", async () => {
      db.sales = Array.from({ length: 1000 }, (_, i) => sale(ref(i)));
      const f = await berkas(Array.from({ length: 1000 }, (_, i) => [ref(i), "2026-12-10", 1000, 9000]));
      const hash = createHash("sha256").update(new Uint8Array(await f.arrayBuffer())).digest("hex");
      lulus();
      expect((await konfirmasiPencairanShopee(form(f, args({ dana_masuk: "9000000" })))).ok).toBe(true);
      expect(db.rpc).toHaveLength(1); expect(db.rpc[0].args.p_file_hash).toBe(hash);
    });
  });
});
