import { describe, expect, it, vi } from "vitest";
vi.mock("../promo-hitung", async (orig) => ({ ...(await orig<typeof import("../promo-hitung")>()), loadPromoAktif: async () => [] }));
import { bekalPotonganKlinik } from "../tagihan-klinik";
import { bacaVoucherKode, loadActiveVouchers, loadVoucherLoyaltiPemilik } from "../voucher-loader";
import { bacaKodeKampanye, cekVoucherLewatKampanye, loadKodeKampanyeAktif, loadKodeLoyaltiPemilik } from "../kode-kampanye";
import { bacaKodeLoyaltiPemilik } from "../grooming-loyalti-server";

// Basis data kecil di memori yang MENEGAKKAN filter yang dikirim (eq / not like / like / in): bukti bahwa daftar untuk layar kasir tidak membawa kode loyalti
// siapa pun, dan daftar "milik pemilik" hanya membawa kode pemilik itu.
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const dipanggil: string[] = []; const rpcDipanggil: { nama: string; args: Record<string, unknown> }[] = [];
  const likeRegex = (pola: string) => new RegExp("^" + pola.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$");
  return {
    dipanggil, rpcDipanggil,
    // Meniru public.loyalti_grooming_kode_pemilik (putaran 6): HANYA kode milik p_customer; p_kode kosong = yang aktif; p_kode terisi = satu kode (kampanye atau voucher mentah), status apa pun.
    rpc(nama: string, args: Record<string, unknown>) {
      rpcDipanggil.push({ nama, args });
      if (nama !== "loyalti_grooming_kode_pemilik") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "tidak ada" } });
      const kode = String(args.p_kode ?? "").toUpperCase();
      const data = (tables.campaign_codes ?? []).filter((c) => String(c.code).startsWith("LYL-")).flatMap((c) => {
        const vc = (c.vouchers as { code: string } | null)?.code; const vrow = (tables.vouchers ?? []).find((x) => x.code === vc);
        if (!vrow || vrow.customer_id !== args.p_customer) return [];
        if (kode === "" ? !(vrow.is_active && c.is_active) : !(String(c.code).toUpperCase() === kode || String(vrow.code).toUpperCase() === kode)) return [];
        return [{ voucher: vrow, kampanye: { code: c.code, voucher_code: vc, promo_id: c.promo_id, is_active: c.is_active, max_uses: c.max_uses } }];
      });
      return Promise.resolve({ data, error: null });
    },
    from(table: string) {
      let rows = [...(tables[table] ?? [])]; let batas = Infinity;
      const q = {
        select() { return q; },
        eq(k: string, v: unknown) { rows = rows.filter((r) => r[k] === v); return q; },
        in(k: string, v: unknown[]) { rows = rows.filter((r) => v.includes(r[k])); return q; },
        like(k: string, pola: string) { rows = rows.filter((r) => likeRegex(pola).test(String(r[k]))); return q; },
        not(k: string, op: string, pola: string) { expect(op).toBe("like"); rows = rows.filter((r) => !likeRegex(pola).test(String(r[k]))); return q; },
        maybeSingle() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
        order(k: string) { rows.sort((a, b) => String(a[k]).localeCompare(String(b[k]))); return q; },
        limit(n: number) { batas = n; return q; },
        range(from: number, to: number) { dipanggil.push(table); return Promise.resolve({ data: rows.slice(from, to + 1), count: rows.length, error: null }); },
        then(res: (v: { data: Row[]; error: null }) => unknown) { dipanggil.push(table); return Promise.resolve({ data: rows.slice(0, batas), error: null }).then(res); },
      };
      return q;
    },
  };
}
const v = (id: string, code: string, customer_id: string | null) => ({ id, code, tipe: "nominal", nilai: 60000, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: 60000, boleh_gabung_promo: false, customer_id, category_id: null });
const k = (code: string, voucher_id: string | null, vcode: string | null) => ({ code, voucher_id, promo_id: null, is_active: true, max_uses: 1, vouchers: vcode ? { code: vcode } : null });
const DATA = {
  vouchers: [v("v1", "PROMOBIASA", null), v("v2", "LYLV-AAAAAAAAAAAA", "cust-A"), v("v3", "LYLV-BBBBBBBBBBBB", "cust-B"), v("v4", "VOUCHERA", "cust-A")],
  campaign_codes: [k("RAYA", "v1", "PROMOBIASA"), k("LYL-AAAA-AAAA", "v2", "LYLV-AAAAAAAAAAAA"), k("LYL-BBBB-BBBB", "v3", "LYLV-BBBBBBBBBBBB")],
};

describe("kode loyalti tidak dikirim ke semua layar: hanya milik pelanggan yang dipilih", () => {
  it("daftar voucher umum: tidak ada voucher mentah loyalti siapa pun", async () => {
    const r = await loadActiveVouchers(fakeDb(DATA));
    expect(r.map((x) => x.code).sort()).toEqual(["PROMOBIASA", "VOUCHERA"]);
  });
  it("daftar voucher dengan pemilik A: tambah HANYA milik A (bukan B)", async () => {
    const r = await loadActiveVouchers(fakeDb(DATA), { pemilikLoyalti: "cust-A" });
    expect(r.map((x) => x.code).sort()).toEqual(["LYLV-AAAAAAAAAAAA", "PROMOBIASA", "VOUCHERA"]);
    expect((await loadVoucherLoyaltiPemilik(fakeDb(DATA), "cust-B")).map((x) => x.code)).toEqual(["LYLV-BBBBBBBBBBBB"]);
    expect(await loadVoucherLoyaltiPemilik(fakeDb(DATA), "cust-tak-ada")).toEqual([]);
  });
  it("kode milik pemilik dibaca lewat RPC (bukan select tabel: RLS membatasi baca langsung kode LYL)", async () => {
    const db = fakeDb(DATA);
    await loadVoucherLoyaltiPemilik(db, "cust-A"); await loadKodeLoyaltiPemilik(db, "cust-A");
    expect(db.dipanggil).toEqual([]);
    expect(db.rpcDipanggil.map((r) => r.nama)).toEqual(["loyalti_grooming_kode_pemilik", "loyalti_grooming_kode_pemilik"]);
    expect(db.rpcDipanggil.every((r) => r.args.p_customer === "cust-A" && r.args.p_kode === null)).toBe(true);
  });
  it("pencarian kode yang diketik: hanya bila milik pelanggan transaksi; pelanggan lain / tanpa pelanggan = tidak ditemukan", async () => {
    expect((await bacaKodeKampanye(fakeDb(DATA), "LYL-AAAA-AAAA", { customerId: "cust-A" }))?.voucher_code).toBe("LYLV-AAAAAAAAAAAA");
    expect(await bacaKodeKampanye(fakeDb(DATA), "LYL-AAAA-AAAA", { customerId: "cust-B" })).toBeNull();
    expect(await bacaKodeKampanye(fakeDb(DATA), "LYL-AAAA-AAAA")).toBeNull();
    expect(await bacaKodeKampanye(fakeDb(DATA), "LYL-AAAA-AAAA", { customerId: null })).toBeNull();
    expect((await bacaVoucherKode(fakeDb(DATA), "LYLV-AAAAAAAAAAAA", "cust-A"))?.customer_id).toBe("cust-A");
    expect(await bacaVoucherKode(fakeDb(DATA), "LYLV-AAAAAAAAAAAA", "cust-B")).toBeNull();
    expect(await bacaVoucherKode(fakeDb(DATA), "LYLV-AAAAAAAAAAAA", null)).toBeNull();
    const db = fakeDb(DATA); await bacaKodeKampanye(db, "LYL-AAAA-AAAA", { customerId: "cust-A" }); await bacaVoucherKode(db, "LYLV-AAAAAAAAAAAA", "cust-A");
    expect(db.dipanggil).toEqual([]);   // tidak ada select langsung ke vouchers / campaign_codes
  });
  it("kode biasa tetap dibaca langsung dari tabel (nol RPC; perilaku lama)", async () => {
    const db = fakeDb(DATA);
    expect((await bacaVoucherKode(db, "PROMOBIASA", "cust-A"))?.code).toBe("PROMOBIASA");
    expect((await bacaKodeKampanye(db, "RAYA", { customerId: "cust-A" }))?.voucher_code).toBe("PROMOBIASA");
    expect(db.rpcDipanggil).toEqual([]);
  });
  it("voucher mentah loyalti yang diketik tanpa kode kampanye: pesan 'hanya lewat kode kampanye' hanya untuk pemiliknya; tanpa pemilik tidak bertanya", async () => {
    expect(await cekVoucherLewatKampanye(fakeDb(DATA), "LYLV-AAAAAAAAAAAA", { customerId: "cust-A" })).toMatch(/hanya bisa dipakai lewat kode kampanye/);
    expect(await cekVoucherLewatKampanye(fakeDb(DATA), "LYLV-AAAAAAAAAAAA", { customerId: "cust-B" })).toBeNull();
    const db = fakeDb(DATA); expect(await cekVoucherLewatKampanye(db, "LYLV-AAAAAAAAAAAA")).toBeNull(); expect(db.rpcDipanggil).toEqual([]);
    const mati = { ...DATA, campaign_codes: DATA.campaign_codes.map((c) => (c.code === "LYL-AAAA-AAAA" ? { ...c, is_active: false } : c)) };
    expect(await cekVoucherLewatKampanye(fakeDb(mati), "LYLV-AAAAAAAAAAAA", { customerId: "cust-A" })).toBeNull();   // kode kampanye nonaktif tidak mengunci voucher mentahnya
  });
  it("RPC galat / bentuk aneh = daftar kosong (kode tidak dikenali; database tetap memutuskan saat bayar)", async () => {
    expect(await bacaKodeLoyaltiPemilik({ rpc: async () => ({ data: null, error: { code: "42501", message: "LG_AKSES" } }) }, "cust-A")).toEqual([]);
    expect(await bacaKodeLoyaltiPemilik({ rpc: async () => ({ data: { x: 1 }, error: null }) }, "cust-A")).toEqual([]);
    expect(await bacaKodeLoyaltiPemilik({ rpc: async () => ({ data: [{ voucher: { code: "LYLV-X" } }, null, { voucher: null, kampanye: null }], error: null }) }, "cust-A")).toEqual([]);
    expect(await bacaKodeLoyaltiPemilik({ rpc: async () => { throw new Error("jaringan"); } }, "cust-A")).toEqual([]);
    const rpc = vi.fn(); expect(await bacaKodeLoyaltiPemilik({ rpc }, null)).toEqual([]); expect(await bacaKodeLoyaltiPemilik({ rpc }, "")).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();   // tanpa pelanggan tidak bertanya apa pun
  });
  it("jawaban RPC diterjemahkan setia: angka teks -> angka, status aktif/gabung-promo apa adanya, plafon kosong tetap null", async () => {
    const baris = (over: Record<string, unknown>) => ({ voucher: { id: "v9", code: "LYLV-ZZZZZZZZZZZZ", tipe: "nominal", nilai: "120000.00", is_active: false, valid_from: "2026-12-01", valid_until: null, max_potongan: null, min_belanja: "0", boleh_gabung_promo: false, customer_id: "cust-A", category_id: null, ...over },
      kampanye: { code: "LYL-ZZZZ-ZZZZ", voucher_code: "LYLV-ZZZZZZZZZZZZ", promo_id: null, is_active: false, max_uses: 1 } });
    const [r] = await bacaKodeLoyaltiPemilik({ rpc: async () => ({ data: [baris({})], error: null }) }, "cust-A", "LYL-ZZZZ-ZZZZ");
    expect(r.voucher).toMatchObject({ id: "v9", nilai: 120000, min_belanja: 0, is_active: false, boleh_gabung_promo: false, max_potongan: null, valid_until: null, customer_id: "cust-A" });
    expect(r.kampanye).toMatchObject({ is_active: false, max_uses: 1 });
    const [s] = await bacaKodeLoyaltiPemilik({ rpc: async () => ({ data: [baris({ is_active: true, boleh_gabung_promo: true, max_potongan: "50000" })], error: null }) }, "cust-A");
    expect(s.voucher).toMatchObject({ is_active: true, boleh_gabung_promo: true, max_potongan: 50000 });
  });
  it("RPC yang mengembalikan beberapa baris: kode yang diketik hanya cocok dengan barisnya sendiri", async () => {
    const dua = { rpc: async () => ({ data: [
      { voucher: { code: "LYLV-111111111111", tipe: "nominal", nilai: 1, is_active: true, customer_id: "cust-A" }, kampanye: { code: "LYL-1111-1111", voucher_code: "LYLV-111111111111", promo_id: null, is_active: true } },
      { voucher: { code: "LYLV-222222222222", tipe: "nominal", nilai: 2, is_active: true, customer_id: "cust-A" }, kampanye: { code: "LYL-2222-2222", voucher_code: "LYLV-222222222222", promo_id: null, is_active: true } }], error: null }) };
    expect((await bacaKodeKampanye(dua, "LYL-2222-2222", { customerId: "cust-A" }))?.voucher_code).toBe("LYLV-222222222222");
    expect((await bacaVoucherKode(dua, "LYLV-111111111111", "cust-A"))?.nilai).toBe(1);
    expect(await bacaKodeKampanye(dua, "LYL-9999-9999", { customerId: "cust-A" })).toBeNull();
    expect(await bacaVoucherKode(dua, "LYLV-999999999999", "cust-A")).toBeNull();
  });
  it("daftar kode kampanye umum: tidak ada kode LYL- siapa pun", async () => {
    const r = await loadKodeKampanyeAktif(fakeDb(DATA));
    expect(r.map((x) => x.code)).toEqual(["RAYA"]);
  });
  it("kode kampanye dengan pemilik A: tambah HANYA LYL- milik A, terhubung ke voucher mentahnya", async () => {
    const r = await loadKodeKampanyeAktif(fakeDb(DATA), { pemilikLoyalti: "cust-A" });
    expect(r.map((x) => [x.code, x.voucher_code])).toEqual([["RAYA", "PROMOBIASA"], ["LYL-AAAA-AAAA", "LYLV-AAAAAAAAAAAA"]]);
    expect((await loadKodeLoyaltiPemilik(fakeDb(DATA), "cust-B")).map((x) => x.code)).toEqual(["LYL-BBBB-BBBB"]);
    expect(await loadKodeLoyaltiPemilik(fakeDb(DATA), "cust-tak-ada")).toEqual([]);
  });
  it("tanpa pemilik tidak ada pembacaan kedua (nol kueri tambahan; perilaku lama)", async () => {
    const db = fakeDb(DATA); await loadActiveVouchers(db); await loadKodeKampanyeAktif(db);
    expect(db.dipanggil).toEqual(["vouchers", "campaign_codes"]);
  });
  it("kode loyalti nonaktif (batal/ditebus) milik pemilik tidak dikembalikan", async () => {
    const mati = { ...DATA, vouchers: DATA.vouchers.map((x) => (x.id === "v2" ? { ...x, is_active: false } : x)) };
    expect(await loadVoucherLoyaltiPemilik(fakeDb(mati), "cust-A")).toEqual([]);
    expect(await loadKodeLoyaltiPemilik(fakeDb(mati), "cust-A")).toEqual([]);
  });
  it("muatan layar bayar klinik (bekalPotonganKlinik): kode loyalti HANYA milik pemilik kunjungan; kunjungan tanpa pemilik: tidak ada", async () => {
    const a = await bekalPotonganKlinik(fakeDb({ ...DATA, customers: [] }), "b1", "cust-A", []);
    expect(a.vouchers.map((x) => x.code).sort()).toEqual(["LYLV-AAAAAAAAAAAA", "PROMOBIASA", "VOUCHERA"]);
    expect((a.kodeKampanye ?? []).map((x) => x.code)).toEqual(["RAYA", "LYL-AAAA-AAAA"]);
    expect(a.branchId).toBe("b1");
    const tanpa = await bekalPotonganKlinik(fakeDb({ ...DATA, customers: [] }), "b1", null, []);
    expect(tanpa.vouchers.map((x) => x.code).sort()).toEqual(["PROMOBIASA", "VOUCHERA"]);
    expect((tanpa.kodeKampanye ?? []).map((x) => x.code)).toEqual(["RAYA"]);
  });
});
