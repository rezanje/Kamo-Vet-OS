// Pembacaan Stok Transit: filter yang benar, pembacaan lengkap & gagal tertutup, gerbang peran, banner senyap.
import { describe, expect, it } from "vitest";
import { muatPeringatanTransit, muatTransit, periksaAksesTransit } from "../stok-transit-server";

type Baris = Record<string, unknown>;
type Filter = [string, string, unknown];
type Panggilan = { tabel: string; select: string; filter: Filter[]; rentang: [number, number][] };
type Opsi = {
  role?: string; aktif?: boolean; user?: boolean; tabel?: Record<string, Baris[]>; galatTabel?: string; hitunganPalsu?: string;
  policyError?: boolean;
};

const gudang = (id: string, code: string, name: string, cabang: string) => ({ id, code, name, branch_id: "b-" + id, branches: { id: "b-" + id, name: cabang } });
const DC = gudang("w-dc", "DC_VET_CMGG", "DC VET CMGG", "Kamo DC");
const brg = { id: "i1", code: "A1", name: "Royal Canin", unit: "PCS" };

const KIRIM = {
  id: "t1", proses: "Kirim Barang", source_transfer_id: null, no_pemindahan: "IT.2026.12.00003", tanggal: "2026-12-01", created_at: "2026-12-01T07:25:33.647Z", status: "Sedang dikirim", keterangan: null,
  from: DC, to: gudang("w-cms", "WH_VET_CMS", "WH VET CMS", "Kamo CMS"), pembuat: { full_name: "Amanda" },
  stock_transfer_items: [{ item_id: "i1", qty: 9, selected_qty: 9, satuan: "PCS", faktor: 1, items: brg }],
};
const PERMINTAAN = {
  id: "p1", transit_warehouse_id: "w-transit", no_request: "PRM-20261207-0002", status: "Dikirim", shipped_at: "2026-12-09T15:36:55Z", created_at: "2026-12-07T03:09:38Z",
  sender: DC, tujuan: { id: "b-pj", name: "Hpy Pets Clinic Pejuang" }, pengirim: { full_name: "Amanda" },
  stock_request_items: [{ item_id: "i1", nama: "Royal Canin", satuan: "BOX", faktor: 10, qty_dikirim: 2, items: brg }],
};
const DATA = (): Record<string, Baris[]> => ({
  stock_transfers: [KIRIM],
  stock_requests: [PERMINTAAN],
  warehouses: [{ id: "w-transit", type: "TRANSIT" }],
  stock_layers: [
    { id: "l1", warehouse_id: "w-transit", item_id: "i1", source: "transfer", source_ref: "IT.2026.12.00003", qty_in: 9, unit_cost: 1000 },
    { id: "l2", warehouse_id: "w-transit", item_id: "i1", source: "kirim-permintaan", source_ref: "PRM-20261207-0002", qty_in: 20, unit_cost: 1500 },
  ],
});

function klien(o: Opsi = {}) {
  const log: Panggilan[] = [];
  const role = o.role ?? "OWNER";
  const tabel = o.tabel ?? DATA();
  const c = {
    log,
    auth: { getUser: async () => ({ data: { user: o.user === false ? null : { id: "u1" } }, error: null }) },
    rpc: async (nama: string) => nama === "get_my_submenu_policy"
      ? (o.policyError ? { data: null, error: { code: "XX000", message: "boom" } } : { data: [], error: null })
      : { data: null, error: { code: "42883" } },
    from(nama: string) {
      const p: Panggilan = { tabel: nama, select: "", filter: [], rentang: [] };
      log.push(p);
      const hasil = () => {
        if (o.galatTabel === nama) return { data: null, error: { message: "boom" }, count: null };
        let rows = (tabel[nama] ?? []).filter((r) => p.filter.every(([op, kol, v]) =>
          op === "eq" ? r[kol] === v : op === "in" ? (v as unknown[]).includes(r[kol]) : op === "notnull" ? r[kol] !== null && r[kol] !== undefined : true));
        const total = rows.length;
        const [a, z] = p.rentang[p.rentang.length - 1] ?? [0, 499];
        rows = rows.slice(a, z + 1);
        return { data: rows, error: null, count: o.hitunganPalsu === nama ? total + 1 : total };
      };
      const q: Record<string, unknown> = {
        select: (kolom: string) => { p.select = kolom; return q; },
        eq: (k: string, v: unknown) => { p.filter.push(["eq", k, v]); return q; },
        in: (k: string, v: unknown[]) => { p.filter.push(["in", k, v]); return q; },
        not: (k: string, op: string, v: unknown) => { p.filter.push([op === "is" && v === null ? "notnull" : "not", k, v]); return q; },
        order: () => q,
        range: async (a: number, z: number) => { p.rentang.push([a, z]); return hasil(); },
        maybeSingle: async () => ({ data: { role, is_active: o.aktif ?? true }, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve(nama === "role_modules" ? { data: [], error: null } : hasil()).then(res),
      };
      return q;
    },
  };
  return c;
}
type K = ReturnType<typeof klien>;
const SEKARANG = new Date("2026-12-14T08:00:00Z");
const as = (c: K) => c as never;

describe("muatTransit: membaca dua jalur transit dengan kolom dan filter nyata", () => {
  it("pemindahan terbuka + permintaan terkirim, digabung dengan HPP saat kirim", async () => {
    const c = klien();
    const hasil = await muatTransit(as(c), SEKARANG);
    expect(hasil.map((b) => [b.nomor, b.jenis, b.totalSisa, b.nilai])).toEqual([["IT.2026.12.00003", "pemindahan", 9, 9000], ["PRM-20261207-0002", "permintaan", 20, 30000]]);
    const per = (t: string) => c.log.filter((l) => l.tabel === t);
    const kirim = per("stock_transfers")[0];
    expect(kirim.filter).toContainEqual(["eq", "proses", "Kirim Barang"]);
    expect(kirim.filter).toContainEqual(["in", "status", ["Sedang dikirim", "Diterima Sebagian"]]);
    expect(kirim.select).toContain("from:warehouses!stock_transfers_from_warehouse_id_fkey(");
    expect(kirim.select).toContain("pembuat:profiles!stock_transfers_created_by_fkey(full_name)");
    expect(kirim.select).toContain("stock_transfer_items(item_id, qty,");
    const minta = per("stock_requests")[0];
    expect(minta.filter).toContainEqual(["eq", "status", "Dikirim"]);
    expect(minta.filter).toContainEqual(["notnull", "transit_warehouse_id", null]);
    expect(minta.select).toContain("sender:warehouses!stock_requests_to_warehouse_id_fkey(");
    expect(minta.select).toContain("tujuan:branches!stock_requests_from_branch_id_fkey(id, name)");
    // Penerimaan dibaca lewat source_transfer_id dokumen terbuka; lapis hanya dari gudang TRANSIT dan sumber kirim.
    expect(per("stock_transfers").some((l) => l.filter.some(([op, k, v]) => op === "in" && k === "source_transfer_id" && (v as string[]).includes("t1")))).toBe(true);
    const lapis = per("stock_layers");
    expect(lapis).toHaveLength(2);
    for (const l of lapis) expect(l.filter).toContainEqual(["in", "warehouse_id", ["w-transit"]]);
    expect(lapis.map((l) => l.filter.find(([, k]) => k === "source")?.[2]).sort()).toEqual(["kirim-permintaan", "transfer"]);
  });

  it("tidak ada transit: tidak menyentuh lapis biaya sama sekali", async () => {
    const c = klien({ tabel: { stock_transfers: [], stock_requests: [], warehouses: [], stock_layers: [] } });
    expect(await muatTransit(as(c), SEKARANG)).toEqual([]);
    expect(c.log.some((l) => l.tabel === "stock_layers" || l.tabel === "warehouses")).toBe(false);
  });

  it("membaca penerimaan per 100 dokumen (batas URL) dan tetap lengkap", async () => {
    const banyak = Array.from({ length: 150 }, (_, i) => ({ ...KIRIM, id: `t${i}`, no_pemindahan: `IT.2026.12.${String(i).padStart(5, "0")}` }));
    const c = klien({ tabel: { ...DATA(), stock_transfers: banyak, stock_requests: [] } });
    const hasil = await muatTransit(as(c), SEKARANG);
    expect(hasil).toHaveLength(150);
    const terima = c.log.filter((l) => l.tabel === "stock_transfers" && l.filter.some(([, k]) => k === "source_transfer_id"));
    expect(terima.map((l) => (l.filter.find(([, k]) => k === "source_transfer_id")![2] as string[]).length)).toEqual([100, 50]);
  });

  it("gagal tertutup: galat baca di tabel mana pun melempar, tidak ada hasil sebagian", async () => {
    for (const t of ["stock_transfers", "stock_requests", "stock_layers", "warehouses"]) {
      await expect(muatTransit(as(klien({ galatTabel: t })), SEKARANG), t).rejects.toThrow(/Data laporan gagal dibaca/);
    }
  });
  it("gagal tertutup: hitungan pasti tidak cocok (data berubah/terpotong) melempar", async () => {
    await expect(muatTransit(as(klien({ hitunganPalsu: "stock_layers" })), SEKARANG)).rejects.toThrow(/berubah atau terpotong/);
  });
});

describe("periksaAksesTransit: gerbang peran", () => {
  it.each(["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"])("%s boleh", async (role) => {
    expect(await periksaAksesTransit(as(klien({ role })))).toBe(true);
  });
  it.each(["STAFF", "DOCTOR", "ADMIN_ONLINE", ""])("%s ditolak", async (role) => {
    expect(await periksaAksesTransit(as(klien({ role })))).toBe(false);
  });
  it("akun nonaktif, tanpa sesi, atau kebijakan sub-menu gagal dibaca: ditolak (kecuali OWNER)", async () => {
    expect(await periksaAksesTransit(as(klien({ aktif: false })))).toBe(false);
    expect(await periksaAksesTransit(as(klien({ user: false })))).toBe(false);
    expect(await periksaAksesTransit(as(klien({ role: "ADMIN", policyError: true })))).toBe(false);
  });
});

describe("muatPeringatanTransit: banner di daftar", () => {
  it("OWNER: menghitung dokumen lebih dari 1 hari (dua jalur), hanya membaca kolom waktu", async () => {
    const c = klien();
    expect(await muatPeringatanTransit(as(c), SEKARANG)).toEqual({ lebih1: 2, lebih3: 2, pemindahan: 1, permintaan: 1 });
    expect(c.log.filter((l) => l.tabel === "stock_layers")).toEqual([]);
    expect(c.log.find((l) => l.tabel === "stock_transfers")!.select).toBe("id, created_at");
  });
  it("tidak ada yang lama: tidak tampil", async () => {
    const baru = { ...KIRIM, created_at: "2026-12-14T06:00:00Z" };
    const c = klien({ tabel: { ...DATA(), stock_transfers: [baru], stock_requests: [] } });
    expect(await muatPeringatanTransit(as(c), SEKARANG)).toBeNull();
  });
  it("kasir/dokter: tidak tampil dan tidak membaca tabel stok", async () => {
    for (const role of ["STAFF", "DOCTOR", "ADMIN_ONLINE"]) {
      const c = klien({ role });
      expect(await muatPeringatanTransit(as(c), SEKARANG), role).toBeNull();
      expect(c.log.map((l) => l.tabel).filter((t) => t !== "profiles")).toEqual([]);
    }
  });
  it("galat baca: senyap (null), tidak menjatuhkan halaman daftar", async () => {
    expect(await muatPeringatanTransit(as(klien({ galatTabel: "stock_requests" })), SEKARANG)).toBeNull();
  });
});
