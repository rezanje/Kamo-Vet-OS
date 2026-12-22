import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  ctx: { user: { id: "u1" } as { id: string } | null, role: "OWNER" as string | null, branches: [{ id: "b1", name: "Satu" }], supabase: {} },
  setelan: { aktif: true, beban_code: "740024", peran: ["ADMIN", "STAFF"], mundur_hari: 1 } as { aktif: boolean; beban_code: string | null; peran: string[]; mundur_hari: number } | null,
  setelanGalat: false, aksesOk: true, aksesPath: "",
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}), createClientLintasCabang: async () => ({ cabangAktif: null }) }));
vi.mock("@/lib/bahan-operasional-medis-server", () => ({
  loadBomContext: async () => mock.ctx,
  loadBomSetelan: async () => { if (mock.setelanGalat) throw new Error("x"); return mock.setelan; },
}));
vi.mock("@/lib/stok-analisis-server", () => ({
  periksaAksesStok: async (_c: unknown, path: string) => { mock.aksesPath = path; return { ok: mock.aksesOk, role: mock.ctx.role, aturan: [] }; },
}));
import { muatLaporanBom, muatOpsiLaporanBom, siapkanLaporanBom } from "@/lib/bahan-operasional-medis-laporan-server";

type Tabel = { data?: unknown[]; error?: unknown; count?: number };
function klien(tabel: Record<string, Tabel>) {
  const panggilan: { tabel: string; op: [string, unknown[]][] }[] = [];
  return {
    panggilan,
    from(nama: string) {
      const rec = { tabel: nama, op: [] as [string, unknown[]][] }; panggilan.push(rec);
      let dari = 0, ke = Number.MAX_SAFE_INTEGER;
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "gte", "lte", "order", "limit", "neq"]) b[m] = (...a: unknown[]) => { rec.op.push([m, a]); return b; };
      b.range = (x: number, y: number) => { dari = x; ke = y; rec.op.push(["range", [x, y]]); return b; };
      b.then = (ok: (v: unknown) => unknown) => {
        const t = tabel[nama] ?? { data: [] };
        const semua = t.data ?? [];
        return Promise.resolve({ data: t.error ? null : semua.slice(dari, ke + 1), error: t.error ?? null, count: t.count ?? semua.length }).then(ok);
      };
      return b;
    },
  };
}
const F = { dari: "2026-12-01", sampai: "2026-12-31", cabang: "", gudang: "", barang: "", pembuat: "", status: "aktif" as const };
const doc = (o: Record<string, unknown>) => ({
  id: "d1", no_dok: "PBO-2612-0002", branch_id: "b1", warehouse_id: "g1", tanggal: "2026-12-10", catatan: null, total_nilai: "1500.50", beban_code: "740024",
  dibuat_oleh: "u1", dibuat_nama: "Sinta", created_at: "2026-12-10T01:00:00Z", status: "aktif", batal_nama: null, batal_at: null, batal_alasan: null,
  bahan_ops_medis_line: [{ item_id: "i1", nama: "Sarung tangan", satuan: "box", qty: "1", qty_dasar: "10", nilai: "1500.50", items: { code: "SG-1", unit: "pcs" } }], ...o,
});

beforeEach(() => {
  mock.ctx = { user: { id: "u1" }, role: "OWNER", branches: [{ id: "b1", name: "Satu" }], supabase: {} };
  mock.setelan = { aktif: true, beban_code: "740024", peran: ["ADMIN", "STAFF"], mundur_hari: 1 };
  mock.setelanGalat = false; mock.aksesOk = true; mock.aksesPath = "";
});

describe("siapkanLaporanBom (gerbang halaman + unduhan)", () => {
  it("tanpa login ditolak", async () => {
    mock.ctx.user = null;
    expect(await siapkanLaporanBom()).toEqual({ ok: false, alasan: "login" });
  });
  it("hak buka halaman (Akses Grup) ditolak = alasan akses, dinilai pada jalur laporan", async () => {
    mock.aksesOk = false;
    expect(await siapkanLaporanBom()).toEqual({ ok: false, alasan: "akses" });
    expect(mock.aksesPath).toBe("/laporan/bahan-operasional-medis");
  });
  it("Owner/Finance boleh baca meski setelan tak terbaca; keduanya melihat nilai", async () => {
    mock.setelan = null;
    for (const role of ["OWNER", "FINANCE"]) { mock.ctx.role = role; expect(await siapkanLaporanBom()).toMatchObject({ ok: true, role, lihatNilai: true }); }
  });
  it("Staf yang dicentang: boleh baca tetapi TANPA nilai; Admin yang dicentang: dengan nilai", async () => {
    mock.ctx.role = "STAFF";
    expect(await siapkanLaporanBom()).toMatchObject({ ok: true, lihatNilai: false });
    mock.ctx.role = "ADMIN";
    expect(await siapkanLaporanBom()).toMatchObject({ ok: true, lihatNilai: true });
  });
  it("Dokter yang tidak dicentang, atau setelan tak terbaca/galat: peran ditolak (gagal tertutup, cermin RLS)", async () => {
    mock.ctx.role = "DOCTOR";
    expect(await siapkanLaporanBom()).toEqual({ ok: false, alasan: "peran" });
    mock.ctx.role = "STAFF"; mock.setelan = null;
    expect(await siapkanLaporanBom()).toEqual({ ok: false, alasan: "peran" });
    mock.setelan = { aktif: true, beban_code: null, peran: ["STAFF"], mundur_hari: 1 }; mock.setelanGalat = true;
    expect(await siapkanLaporanBom()).toEqual({ ok: false, alasan: "peran" });
  });
});

describe("muatLaporanBom", () => {
  it("memetakan dokumen + baris (embed objek atau larik), nama gudang, urut tanggal lalu nomor; hanya MEMBACA", async () => {
    const c = klien({
      bahan_ops_medis_doc: { data: [doc({ id: "d2", no_dok: "PBO-2612-0003", tanggal: "2026-12-11" }), doc({ id: "d1", bahan_ops_medis_line: [{ item_id: "i1", nama: "Sarung tangan", satuan: "pcs", qty: 2, qty_dasar: 2, nilai: 300, items: [{ code: null, unit: "pcs" }] }] })] },
      warehouses: { data: [{ id: "g1", name: "Gudang Klinik Satu" }] },
      journal_lines: { data: [{ id: "j1", debit: "1500.50", credit: "0", journal_entries: { source: "bahan-ops-medis", source_ref: "PBO-2612-0002" } }, { id: "j2", debit: 0, credit: "100", journal_entries: [{ source: "manual", source_ref: null }] }] },
    });
    const h = await muatLaporanBom(c, F, ["b1"], true);
    expect(h.dokumen.map((x) => x.no_dok)).toEqual(["PBO-2612-0002", "PBO-2612-0003"]);
    expect(h.dokumen[0]).toMatchObject({ total_nilai: 1500.5, lines: [{ qty: 2, qty_dasar: 2, nilai: 300, kode: null, unit_dasar: "pcs" }] });
    expect(h.dokumen[1].lines[0]).toMatchObject({ qty: 1, qty_dasar: 10, kode: "SG-1", unit_dasar: "pcs" });
    expect(h.gudang.get("g1")).toBe("Gudang Klinik Satu");
    expect(h.jurnal).toEqual([{ sumber: "bahan-ops-medis", ref: "PBO-2612-0002", debit: 1500.5, kredit: 0 }, { sumber: "manual", ref: "", debit: 0, kredit: 100 }]);
    const op = c.panggilan.flatMap((p) => p.op.map((o) => o[0]));
    expect(op.every((m) => ["select", "eq", "in", "gte", "lte", "order", "limit", "range", "neq"].includes(m))).toBe(true);
    const dokQ = c.panggilan.find((p) => p.tabel === "bahan_ops_medis_doc")!.op;
    expect(dokQ).toContainEqual(["gte", ["tanggal", "2026-12-01"]]);
    expect(dokQ).toContainEqual(["lte", ["tanggal", "2026-12-31"]]);
    expect(dokQ).toContainEqual(["in", ["branch_id", ["b1"]]]);
    const jq = c.panggilan.find((p) => p.tabel === "journal_lines")!.op;
    expect(jq).toContainEqual(["in", ["coa_accounts.code", ["740024"]]]);
    expect(jq).toContainEqual(["in", ["journal_entries.branch_id", ["b1"]]]);
  });
  it("peran tanpa nilai (Staf/Dokter): jurnal TIDAK dibaca sama sekali", async () => {
    const c = klien({ bahan_ops_medis_doc: { data: [doc({})] }, warehouses: { data: [] } });
    const h = await muatLaporanBom(c, F, ["b1"], false);
    expect(h.jurnal).toBeNull();
    expect(c.panggilan.map((p) => p.tabel)).not.toContain("journal_lines");
  });
  it("filter cabang menggantikan daftar cabang akses; tanpa cabang akses = kosong tanpa query", async () => {
    const c = klien({ bahan_ops_medis_doc: { data: [] } });
    await muatLaporanBom(c, { ...F, cabang: "b9" }, ["b1", "b2"], false);
    expect(c.panggilan[0].op).toContainEqual(["in", ["branch_id", ["b9"]]]);
    const k = klien({});
    expect((await muatLaporanBom(k, F, [], true)).dokumen).toEqual([]);
    expect(k.panggilan).toEqual([]);
  });
  it("jurnal gagal dibaca: dokumen tetap lengkap, jurnal null + pesan (cek jurnal gagal tertutup, bukan angka nol)", async () => {
    const c = klien({ bahan_ops_medis_doc: { data: [doc({})] }, journal_lines: { error: { message: "boom" } } });
    const h = await muatLaporanBom(c, F, ["b1"], true);
    expect(h.dokumen).toHaveLength(1);
    expect(h.jurnal).toBeNull();
    expect(h.galatJurnal).toMatch(/Cek jurnal belum dapat dimuat/);
  });
  it("akun beban dari dokumen (bila ganti akun) ikut dicek bersama 740024", async () => {
    const c = klien({ bahan_ops_medis_doc: { data: [doc({ beban_code: "740030" })] }, journal_lines: { data: [] } });
    await muatLaporanBom(c, F, ["b1"], true);
    const jq = c.panggilan.find((p) => p.tabel === "journal_lines")!.op;
    expect(jq).toContainEqual(["in", ["coa_accounts.code", ["740024", "740030"]]]);
  });
  it("pembacaan dokumen yang gagal atau tidak lengkap MELEMPAR galat (tidak ada total terpotong)", async () => {
    await expect(muatLaporanBom(klien({ bahan_ops_medis_doc: { error: { message: "rls" } } }), F, ["b1"], false)).rejects.toThrow(/belum dapat dimuat/);
    await expect(muatLaporanBom(klien({ bahan_ops_medis_doc: { data: [doc({})], count: 3 } }), F, ["b1"], false)).rejects.toThrow();
  });
});

describe("muatOpsiLaporanBom", () => {
  it("pilihan gudang, barang, pembuat unik; kegagalan = pilihan kosong", async () => {
    const c = klien({
      warehouses: { data: [{ id: "g1", name: "G1" }] },
      bahan_ops_medis_item: { data: [{ item_id: "i2", items: { name: "Spuit" } }, { item_id: "i1", items: [{ name: "Alkohol" }] }] },
      bahan_ops_medis_doc: { data: [{ dibuat_oleh: "u2", dibuat_nama: "Budi" }, { dibuat_oleh: "u1", dibuat_nama: "Ani" }, { dibuat_oleh: "u2", dibuat_nama: "Budi" }] },
    });
    expect(await muatOpsiLaporanBom(c, ["b1"])).toEqual({ gudang: [{ id: "g1", name: "G1" }], barang: [{ id: "i1", name: "Alkohol" }, { id: "i2", name: "Spuit" }], pembuat: [{ id: "u1", name: "Ani" }, { id: "u2", name: "Budi" }] });
    expect(await muatOpsiLaporanBom(klien({ warehouses: { error: { message: "x" } }, bahan_ops_medis_item: { error: {} }, bahan_ops_medis_doc: { error: {} } }), ["b1"])).toEqual({ gudang: [], barang: [], pembuat: [] });
    expect(await muatOpsiLaporanBom(c, [])).toEqual({ gudang: [], barang: [], pembuat: [] });
  });
});
