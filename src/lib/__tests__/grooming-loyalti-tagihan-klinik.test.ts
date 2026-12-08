import { beforeEach, describe, expect, it, vi } from "vitest";

// Tagihan klinik tunggal (hitungPotonganKlinik) dengan KODE VOUCHER LOYALTI: potongan voucher hanya satu baris grooming termurah (jumlah dari database),
// bukan nilai voucher penuh (Rp200.000) dan bukan seluruh tagihan. Kode biasa tidak berubah. Database tetap menolak yang tidak pas (trigger komit).
const loyalti = vi.hoisted(() => ({ jawab: null as null | { kode: string; customerId: string | null; potongan: number; baris: number | null }, tanya: [] as unknown[], cari: [] as { customerId: unknown; kode: unknown }[], milik: {} as Record<string, unknown> }));
// bacaKodeLoyaltiPemilik meniru RPC loyalti_grooming_kode_pemilik: kode LYL hanya terbaca bila milik pelanggan transaksi (kode LYL tidak dibaca lewat select tabel: RLS putaran 6).
vi.mock("@/lib/grooming-loyalti-server", () => ({
  bacaPotonganKodeLoyalti: async (_c: unknown, i: unknown) => { loyalti.tanya.push(i); return loyalti.jawab; },
  bacaKodeLoyaltiPemilik: async (_c: unknown, customerId: unknown, kode: unknown) => {
    loyalti.cari.push({ customerId, kode });
    const k = String(kode ?? "").toUpperCase();
    return Object.values(KAMPANYE).flatMap((kk) => {
      const vc = (kk.vouchers as { code: string }).code;
      if ((LYL as { customer_id: unknown }).customer_id !== customerId || (k !== kk.code && k !== vc)) return [];
      return [{ voucher: LYL, kampanye: { code: kk.code, voucher_code: vc, promo_id: null, is_active: true, max_uses: 1 } }];
    });
  },
}));
import { hitungPotonganKlinik } from "../tagihan-klinik";
import { PESAN_LYL_TANPA_BARIS } from "../grooming-loyalti";

type Row = Record<string, unknown>;
const LYL: Row = { code: "LYLV-ABCDEF123456", tipe: "nominal", nilai: 200000, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: "c1", category_id: null };
const HEMAT: Row = { code: "HEMAT10", tipe: "persen", nilai: 10, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: null, category_id: null };
const KAMPANYE: Record<string, Row> = {
  "LYL-AAAA-BBBB": { code: "LYL-AAAA-BBBB", voucher_id: "v-lyl", promo_id: null, is_active: true, max_uses: 1, vouchers: { code: "LYLV-ABCDEF123456" } },
};

function fakeSupabase() {
  const from = (name: string) => {
    let key: unknown = null; let linked: unknown = null;
    const q: Record<string, unknown> = {};
    const chain = () => q;
    for (const m of ["select", "order", "range", "is", "not", "limit", "gte", "lte", "or", "in"]) q[m] = chain;
    q.eq = (k: string, v: unknown) => { if (k === "code" || k === "id") key = v; if (k === "vouchers.code") linked = v; return q; };
    q.maybeSingle = async () => ({
      data: name === "campaign_codes" ? KAMPANYE[key as string] ?? null : name === "vouchers" ? (key === "LYLV-ABCDEF123456" ? LYL : key === "HEMAT10" ? HEMAT : null) : name === "customers" ? (golongan.pct > 0 ? { category_id: "cat1", customer_categories: { diskon_persen: golongan.pct, is_active: true } } : { category_id: null, customer_categories: null }) : null,
      error: null,
    });
    q.then = (res: (v: unknown) => unknown) => {
      const data = name === "campaign_codes" && linked !== null ? Object.values(KAMPANYE).filter((k) => (k.vouchers as { code: string }).code === linked) : [];
      return res({ data, error: null, count: data.length });
    };
    return q;
  };
  return { from };
}

const golongan = { pct: 0 };
const GROOMING = "g-item"; const LAIN = "k-item";
const rows = [
  { item_id: GROOMING, qty: 1, harga: 60000, jenis: "jasa", satuan: null },
  { item_id: LAIN, qty: 1, harga: 100000, jenis: "jasa", satuan: null },
];

beforeEach(() => { loyalti.jawab = null; loyalti.tanya = []; loyalti.cari = []; golongan.pct = 0; });

describe("hitungPotonganKlinik + kode voucher loyalti", () => {
  it("kode kampanye LYL: voucher dibatasi satu baris grooming (60.000), bukan 200.000 dan bukan seluruh tagihan 160.000", async () => {
    loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 60000, baris: 0 };
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "lyl-aaaa-bbbb" });
    expect(h.tolakVoucher).toBeNull();
    expect(h.voucher).toBe(60000);
    expect(h.total).toBe(60000);
    expect(h.voucherCode).toBe("LYLV-ABCDEF123456"); expect(h.campaignCode).toBe("LYL-AAAA-BBBB");
    expect(loyalti.tanya.length).toBe(1);
    expect((loyalti.tanya[0] as { rows: unknown[] }).rows.length).toBe(2);
  });
  it("database menjawab 0 (tidak ada baris grooming layak): voucher 0, tagihan tidak didiskon", async () => {
    loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 0, baris: null };
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(h.voucher).toBe(0); expect(h.total).toBe(0);
  });
  it("tanpa pelanggan atau cabang: tidak bertanya ke database; potongan lama (bukan loyalti) berlaku apa adanya", async () => {
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: null, customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(loyalti.tanya.length).toBe(0); expect(h.voucher).toBe(160000);   // tanpa cabang database juga menolak (trigger komit); ini hanya perhitungan layar
  });
  it("kode LYL dicari lewat RPC pemilik dengan pelanggan transaksi; pelanggan lain = tidak ditemukan (tidak ada diskon)", async () => {
    loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 60000, baris: 0 };
    await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(loyalti.cari.every((c) => c.customerId === "c1")).toBe(true);
    expect(loyalti.cari.length).toBeGreaterThan(0);
    const lain = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c2", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(lain.voucher).toBe(0); expect(lain.campaignCode).toBeNull(); expect(lain.tolakVoucher).toBeTruthy();
  });
  it("kode voucher biasa (HEMAT10): potongan 10% seperti semula; bukan loyalti", async () => {
    loyalti.jawab = null;
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "HEMAT10" });
    expect(h.voucher).toBe(16000); expect(h.campaignCode).toBeNull();
  });

  // ── Voucher BERDIRI SENDIRI (Andri 8 Des 2026): baris grooming yang ditebus tidak kena promo / diskon golongan; baris lain tetap normal ──
  it("pra-pass: baris dikirim dengan harga KOTOR dan promo 0 (baris yang ditebus tidak bergantung pada promo)", async () => {
    loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 60000, baris: 0 };
    await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    const kirim = (loyalti.tanya[0] as { rows: { harga: number; promo: number; qty: number }[] }).rows;
    expect(kirim.map((r) => [r.harga, r.promo, r.qty])).toEqual([[60000, 0, 1], [100000, 0, 1]]);
    expect(loyalti.tanya.length).toBe(1);
  });
  it("diskon golongan 10% dihitung HANYA atas baris lain (10.000), bukan seluruh nota (16.000); sisa baris tebus = 0", async () => {
    golongan.pct = 10; loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 60000, baris: 0 };
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(h.golongan).toBe(10000); expect(h.voucher).toBe(60000); expect(h.total).toBe(70000);
    expect(h.loyalti).toEqual({ baris: 0, potongan: 60000, sisa: 0 });
  });
  it("tanpa kode loyalti: golongan 10% atas SEMUA baris (16.000) seperti semula, tidak ada panggilan loyalti, tidak ada 'loyalti' di hasil", async () => {
    golongan.pct = 10;
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows });
    expect(h.golongan).toBe(16000); expect(loyalti.tanya.length).toBe(0); expect(h.loyalti).toBeUndefined();
  });
  it("voucher lebih kecil dari harga baris (nilai 40.000 untuk grooming 60.000): sisa baris 20.000 tidak boleh disentuh potongan lain", async () => {
    golongan.pct = 10; loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 40000, baris: 0 };
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(h.voucher).toBe(40000); expect(h.loyalti).toEqual({ baris: 0, potongan: 40000, sisa: 20000 }); expect(h.golongan).toBe(10000);
  });
  it("tidak ada baris yang layak (database: baris null): voucher 0 dan pesan jelas (voucher berdiri sendiri)", async () => {
    loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 0, baris: null };
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, voucherCode: "LYL-AAAA-BBBB" });
    expect(h.voucher).toBe(0); expect(h.tolakVoucher).toBe(PESAN_LYL_TANPA_BARIS); expect(h.loyalti).toBeUndefined();
  });
  it("rombongan: kecualiBaris mengeluarkan baris dari golongan tanpa memanggil database; hasilnya membawa sisa baris", async () => {
    golongan.pct = 10;
    const h = await hitungPotonganKlinik(fakeSupabase(), { branchId: "b1", customerId: "c1", rows, kecualiBaris: 0 });
    expect(h.golongan).toBe(10000); expect(loyalti.tanya.length).toBe(0); expect(h.loyalti).toEqual({ baris: 0, potongan: 0, sisa: 60000 });
  });
});
