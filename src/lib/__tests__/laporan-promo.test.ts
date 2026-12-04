import { describe, expect, it } from "vitest";
import {
  bacaKampanyeAkum, bacaPromoDiskon, FUNGSI_PROMO_DISKON, FUNGSI_PROMO_KAMPANYE, muatKampanyeCepat, muatPromoDiskon, olahPromoDiskonLama,
  type PromoInvoice, type PromoSale,
} from "../laporan-promo";
import { bentukKampanye, kumpulKampanye, ringkasKampanye, type KampanyeKode } from "../laporan-kampanye";

const sale = (over: Partial<PromoSale> & Record<string, unknown> = {}): PromoSale => ({
  id: "s", total: 90, subtotal: 100, discount: 10, diskon_kategori: 0, poin_digunakan: 0, voucher_code: null,
  created_at: "2026-10-10T08:00:00Z", branch_id: "b1", branches: { name: "Bogor" }, payment_plan: null, payments_finalized_at: null, voided_at: null,
  sale_items: [], ...over,
} as PromoSale);
const inv = (over: Record<string, unknown> = {}): PromoInvoice => ({
  total: 200, subtotal: 250, discount: 50, voucher_code: null, created_at: "2026-10-10T09:00:00Z",
  visits: { branch_id: "b2", branches: { name: "Depok" } }, ...over,
} as PromoInvoice);
const item = (over: Record<string, unknown> = {}) => ({ qty: 1, harga: 1000, item_discount_type: null, item_discount_value: null, promo_id: null, promo_discount: 0, ...over });

describe("olahPromoDiskonLama (rumus halaman lama, dihitung tangan)", () => {
  it("diskon item: manual menang atas promo, persen dibulatkan setengah ke atas, dipagari harga kotor; lain tidak negatif", () => {
    const r = olahPromoDiskonLama([sale({
      subtotal: 26000, discount: 5000, diskon_kategori: 300, poin_digunakan: 200, total: 20700,
      sale_items: [
        item({ qty: 2, harga: 10000, item_discount_type: "percent", item_discount_value: 10, promo_id: "p1", promo_discount: 700 }),   // manual 2000, promo diabaikan
        item({ qty: 1, harga: 5000, promo_id: "p2", promo_discount: 1500 }),                                                         // promo 1500
        item({ qty: 1, harga: 1000, item_discount_type: "nominal", item_discount_value: 5000 }),                                     // dipagari 1000
      ],
    })], []);
    expect(r.cabang).toEqual([{ cabang: "Bogor", branchId: "b1", kotor: 26000, item: 4500, golongan: 300, poin: 200, lain: 300, total: 5300, omzet: 20700, trx: 1 }]);
    // promo_tercatat menjumlah SEMUA baris (700 + 1500), nilai baris hanya yang ber-promo_id
    expect(r.promoTercatat).toBe(2200);
    expect(r.promo).toEqual([{ id: "p1", baris: 1, potongan: 700, nilaiBaris: 20000 }, { id: "p2", baris: 1, potongan: 1500, nilaiBaris: 5000 }]);
  });

  it("pembulatan 0,5 -> 1 dan 2,5 -> 3 (setengah ke atas); tipe kosong dengan nilai tetap dihitung; lain = max(0, ...)", () => {
    const r = olahPromoDiskonLama([sale({
      subtotal: 300, discount: 0, total: 300,
      sale_items: [item({ qty: 1, harga: 25, item_discount_type: "percent", item_discount_value: 2 }), item({ qty: 1, harga: 125, item_discount_type: "percent", item_discount_value: 2 }),
        item({ qty: 1, harga: 150, item_discount_value: 70 })],
    }), sale({ id: "t", subtotal: 5000, discount: 100, poin_digunakan: 300, total: 4700 })], []);
    expect(r.cabang[0]).toMatchObject({ item: 1 + 3 + 70, poin: 300, lain: 0, total: 74 + 300 });
  });

  it("struk batal dan rencana belum final tidak dihitung; JSON null = tanpa rencana", () => {
    const r = olahPromoDiskonLama([
      sale({ id: "a" }), sale({ id: "batal", voided_at: "2026-10-11T00:00:00Z" }),
      sale({ id: "gantung", payment_plan: [{ method: "Tunai", amount: 90 }], payments_finalized_at: null }),
      sale({ id: "final", payment_plan: [{ method: "Tunai", amount: 90 }], payments_finalized_at: "2026-10-10T08:01:00Z" }),
    ], []);
    expect(r.salesN).toBe(2);
    expect(r.cabang[0].trx).toBe(2);
  });

  it("dikelompokkan per NAMA cabang, seri potongan sama = urutan pertama muncul, cabang tanpa nama = strip", () => {
    const r = olahPromoDiskonLama([
      sale({ id: "1", branch_id: "k2", branches: { name: "Kembar" }, discount: 0, total: 10, subtotal: 10 }),
      sale({ id: "2", branch_id: "k1", branches: { name: "Kembar" }, discount: 0, total: 10, subtotal: 10 }),
      sale({ id: "3", branch_id: "z", branches: { name: "Zeta" }, discount: 0, total: 10, subtotal: 10 }),
      sale({ id: "4", branch_id: "a", branches: { name: "Alfa" }, discount: 0, total: 10, subtotal: 10 }),
      sale({ id: "5", branch_id: "x", branches: null, discount: 0, total: 10, subtotal: 10 }),
    ], []);
    expect(r.cabang.map((c) => [c.cabang, c.branchId, c.trx])).toEqual([["Kembar", "k2", 2], ["Zeta", "z", 1], ["Alfa", "a", 1], ["—", "x", 1]]);
  });

  it("invoice klinik: diskon masuk 'lain' dan total; voucher dari struk dan invoice digabung per kode dengan cabang urut pertama muncul", () => {
    const r = olahPromoDiskonLama([sale({ voucher_code: "V1", total: 90 }), sale({ id: "2", voucher_code: "V1", total: 10, branch_id: "b3", branches: { name: "Cibinong" } })], [inv({ voucher_code: "V1" })]);
    expect(r.voucher).toEqual([{ kode: "V1", trx: 3, nilai: 300, cabang: ["Bogor", "Cibinong", "Depok"] }]);
    expect(r.cabang.find((c) => c.cabang === "Depok")).toMatchObject({ kotor: 250, lain: 50, total: 50, omzet: 200, trx: 1 });
  });

  it("struk terlama menurut tanggal WIB (bukan UTC)", () => {
    const r = olahPromoDiskonLama([sale({ id: "a", created_at: "2026-10-10T20:00:00Z" }), sale({ id: "b", created_at: "2026-10-12T01:00:00Z" })], []);
    expect(r.strukTerlama).toBe("2026-10-11");
    expect(olahPromoDiskonLama([], []).strukTerlama).toBeNull();
  });
});

const baik = () => ({
  sales_n: 1, invoices_n: 0, struk_terlama: "2026-10-10", promo_tercatat: "30.50",
  cabang: [{ cabang: "Bogor", branch_id: null, kotor: 1, item: 2, golongan: 3, poin: 4, lain: 5, total: 14, omzet: 7, trx: 1 }],
  voucher: [{ kode: "V", trx: 1, nilai: 5, cabang: ["Bogor"] }], promo: [{ id: "p", baris: 1, potongan: 2, nilai_baris: 3 }],
});

describe("bacaPromoDiskon (validasi ketat)", () => {
  it("membaca hasil lengkap (angka teks diubah jadi angka, branch_id kosong = null)", () => {
    const r = bacaPromoDiskon(baik());
    expect(r.promoTercatat).toBe(30.5);
    expect(r.cabang[0]).toMatchObject({ branchId: null, total: 14, trx: 1 });
    expect(r.promo[0]).toEqual({ id: "p", baris: 1, potongan: 2, nilaiBaris: 3 });
  });
  for (const kunci of ["sales_n", "invoices_n", "promo_tercatat", "cabang", "voucher", "promo"]) {
    it(`bagian ${kunci} hilang = galat`, () => {
      expect(() => bacaPromoDiskon({ ...baik(), [kunci]: undefined })).toThrow("tidak lengkap");
    });
  }
  it("angka bukan angka / baris cabang tanpa nama = galat; null = galat", () => {
    expect(() => bacaPromoDiskon({ ...baik(), cabang: [{ ...baik().cabang[0], total: "abc" }] })).toThrow("tidak lengkap");
    expect(() => bacaPromoDiskon({ ...baik(), cabang: [{ ...baik().cabang[0], cabang: null }] })).toThrow("tidak lengkap");
    expect(() => bacaPromoDiskon(null)).toThrow("tidak lengkap");
    expect(() => bacaPromoDiskon([])).toThrow("tidak lengkap");
  });
  it("kampanye: bagian hilang = galat", () => {
    const k = { code: "A", semua: 1, pos: 1, klinik: 0, tidak: 0, omzet_pos: 1, omzet_klinik: 0, promo_pos: 0, diskon: 0, cabang: [{ nama: "X", n: 1 }] };
    expect(bacaKampanyeAkum([k])[0]).toMatchObject({ code: "A", omzetPos: 1, cabang: [{ nama: "X", n: 1 }] });
    for (const key of Object.keys(k)) expect(() => bacaKampanyeAkum([{ ...k, [key]: undefined }])).toThrow("tidak lengkap");
    expect(() => bacaKampanyeAkum({})).toThrow("tidak lengkap");
  });
});

type Klien = Parameters<typeof muatPromoDiskon>[0];
const klien = (rpc: (nama: string, args: Record<string, unknown>) => { data?: unknown; error?: { code?: string; message?: string } | null }, dibaca: string[] = []): Klien => ({
  from: (t: string) => ({ select: () => {
    dibaca.push(t);
    const q: unknown = new Proxy({}, { get: (_o, k) => (k === "__t" ? t : k === "then" ? undefined : () => q) });
    return q;
  } }),
  rpc: async (nama: string, args: Record<string, unknown>) => { const r = rpc(nama, args); return { data: r.data ?? null, error: r.error ?? null }; },
}) as unknown as Klien;
const MULAI = "2026-10-01T00:00:00+07:00";
const AKHIR = "2026-10-31T23:59:59+07:00";

describe("muatPromoDiskon", () => {
  it("memanggil fungsi dengan p_mulai/p_akhir dan tidak membaca baris", async () => {
    const dibaca: string[] = []; const args: Record<string, unknown>[] = [];
    const r = await muatPromoDiskon(klien((nama, a) => { args.push({ nama, ...a }); return { data: baik() }; }, dibaca), MULAI, AKHIR, async () => { throw new Error("tidak boleh membaca baris"); });
    expect(args).toEqual([{ nama: FUNGSI_PROMO_DISKON, p_mulai: MULAI, p_akhir: AKHIR }]);
    expect(dibaca).toEqual([]);
    expect(r.cabang).toHaveLength(1);
  });
  for (const code of ["PGRST202", "42883"]) {
    it(`fungsi belum ada (${code}, nama cocok): jatuh ke pembacaan lama dengan angka lama`, async () => {
      const dibaca: string[] = [];
      const r = await muatPromoDiskon(klien(() => ({ error: { code, message: `Could not find the function public.${FUNGSI_PROMO_DISKON}(p_akhir, p_mulai)` } }), dibaca), MULAI, AKHIR,
        (async (q: { __t: string } | (() => { __t: string })) => ({ data: (typeof q === "function" ? q() : q).__t === "sales" ? [sale({ voucher_code: "V" })] : [inv()], error: null })) as never);
      expect(dibaca.sort()).toEqual(["invoices", "sales"]);
      expect(r).toEqual(olahPromoDiskonLama([sale({ voucher_code: "V" })], [inv()]));
    });
  }
  it("galat lain (waktu habis, izin, nama fungsi lain) dilempar dengan kodenya — tidak diam-diam ke jalur lama", async () => {
    const lama = async () => { throw new Error("jalur lama tidak boleh dipakai"); };
    await expect(muatPromoDiskon(klien(() => ({ error: { code: "57014", message: "statement timeout" } })), MULAI, AKHIR, lama as never)).rejects.toMatchObject({ code: "57014" });
    await expect(muatPromoDiskon(klien(() => ({ error: { code: "42501", message: "ADMIN_ONLINE_FUNCTION_DENIED" } })), MULAI, AKHIR, lama as never)).rejects.toMatchObject({ code: "42501" });
    await expect(muatPromoDiskon(klien(() => ({ error: { code: "PGRST202", message: "Could not find the function public.fungsi_lain" } })), MULAI, AKHIR, lama as never)).rejects.toThrow("Data laporan gagal dibaca");
  });
});

const kode = (over: Record<string, unknown> = {}): KampanyeKode => ({ id: "k", code: "KODE", voucher_id: "v1", promo_id: null, max_uses: null, is_active: true, note: null, ...over } as KampanyeKode);
const AKUM = { code: "KODE", semua: 2, pos: 1, klinik: 1, tidak: 0, omzet_pos: 90, omzet_klinik: 200, promo_pos: 0, diskon: 60, cabang: [{ nama: "Bogor", n: 1 }] };

describe("muatKampanyeCepat", () => {
  const baca = (data: unknown[]) => (async () => ({ data, error: null })) as never;
  it("kode dibaca langsung, penjumlah dari fungsi", async () => {
    const r = await muatKampanyeCepat(klien(() => ({ data: [AKUM] })), MULAI, AKHIR, baca([kode()]));
    expect(r.tersedia).toBe(true);
    expect(r.kode).toHaveLength(1);
    expect(r.akum[0]).toMatchObject({ code: "KODE", semua: 2, omzetPos: 90 });
  });
  it("fungsi belum ada: pembacaan lama (struk/invoice pembawa kode) menghasilkan penjumlah yang sama dengan kumpulKampanye", async () => {
    const s = { ...sale({ campaign_code: "KODE", payments_finalized_at: "2026-10-10T08:01:00Z", payment_plan: [{ method: "Tunai", amount: 90 }] }) };
    const i = { id: "i", total: 200, discount: 50, created_at: "2026-10-12T08:00:00Z", voided_at: null, campaign_code: "KODE", visits: { branch_id: "b2", branches: { name: "Depok" } } };
    const lama = async () => ({ tersedia: true, kode: [kode()], sales: [s], invoices: [i] }) as never;
    const r = await muatKampanyeCepat(klien(() => ({ error: { code: "PGRST202", message: `Could not find the function public.${FUNGSI_PROMO_KAMPANYE}` } })), MULAI, AKHIR, baca([kode()]), lama);
    expect(r.akum).toEqual(kumpulKampanye({ kode: [kode()], sales: [s], invoices: [i], mulai: MULAI, akhir: AKHIR } as never));
    expect(r.akum[0]).toMatchObject({ pos: 1, klinik: 1, omzetPos: 90, omzetKlinik: 200 });
  });
  it("fungsi belum ada dan tanpa pembaca lama = galat jelas; skema kampanye belum ada = tidak tersedia; galat lain dilempar", async () => {
    await expect(muatKampanyeCepat(klien(() => ({ error: { code: "PGRST202", message: `Could not find ${FUNGSI_PROMO_KAMPANYE}` } })), MULAI, AKHIR, baca([]))).rejects.toThrow("belum terpasang");
    for (const code of ["42P01", "42703", "PGRST204", "PGRST205"]) {
      expect(await muatKampanyeCepat(klien(() => ({ error: { code, message: "skema" } })), MULAI, AKHIR, baca([]))).toEqual({ tersedia: false, kode: [], akum: [] });
    }
    await expect(muatKampanyeCepat(klien(() => ({ error: { code: "57014", message: "timeout" } })), MULAI, AKHIR, baca([]))).rejects.toMatchObject({ code: "57014" });
    // skema belum ada saat membaca kode
    const gagal = (async () => { throw Object.assign(new Error("x"), { code: "42P01" }); }) as never;
    expect(await muatKampanyeCepat(klien(() => ({ data: [] })), MULAI, AKHIR, gagal)).toEqual({ tersedia: false, kode: [], akum: [] });
  });
});

describe("bentukKampanye", () => {
  it("cabang diurut pemakaian terbanyak dulu, seri menurut nama; kode tanpa master tampil sebagai dihapus", () => {
    const dasar = { semua: 2, pos: 1, klinik: 1, tidak: 0, omzetPos: 90, omzetKlinik: 200, promoPos: 0, diskon: 60 };
    const akum = [
      { ...dasar, code: "KODE", cabang: [{ nama: "Depok", n: 1 }, { nama: "Cibinong", n: 2 }, { nama: "Bogor", n: 2 }, { nama: "Ciawi", n: 5 }] },
      { ...dasar, code: "HILANG", cabang: [] },
    ];
    const baris = bentukKampanye({ akum, kode: [kode()], vouchers: [{ id: "v1", code: "GAJIAN", valid_until: null }], promos: [], hariIni: "2026-11-04" });
    expect(baris.find((b) => b.code === "KODE")?.cabang.map((c) => c.nama)).toEqual(["Ciawi", "Bogor", "Cibinong", "Depok"]);
    expect(baris.find((b) => b.code === "HILANG")).toMatchObject({ status: "dihapus", tujuan: "(kode sudah dihapus)" });
  });
});

describe("bentukKampanye == ringkasKampanye (pemecahan fungsi tidak mengubah baris)", () => {
  it("atas data campuran", () => {
    const input = {
      kode: [kode({ id: "k1", code: "A", voucher_id: "v1", max_uses: 3 }), kode({ id: "k2", code: "B", voucher_id: null, promo_id: "p1" }), kode({ id: "k3", code: "C", voucher_id: "v1", is_active: false })],
      vouchers: [{ id: "v1", code: "GAJIAN", valid_until: null }], promos: [{ id: "p1", name: "Vaksin", valid_until: "2026-01-01" }],
      sales: [{ ...sale({ campaign_code: "A", payments_finalized_at: "2026-10-10T08:01:00Z" }) }, { ...sale({ id: "x", campaign_code: "B", payments_finalized_at: "2026-10-10T08:01:00Z", sale_items: [item({ promo_id: "p1", promo_discount: 10 })] as never }) },
        { ...sale({ id: "y", campaign_code: "ZZ", voided_at: "2026-10-10T08:01:00Z" }) }],
      invoices: [{ id: "i", total: 100, discount: 5, created_at: "2026-10-05T00:00:00Z", voided_at: null, campaign_code: "A", visits: { branch_id: "b", branches: { name: "Depok" } } }],
      mulai: MULAI, akhir: AKHIR, hariIni: "2026-11-04",
    };
    const langsung = ringkasKampanye(input as never);
    const akum = kumpulKampanye(input as never);
    expect(bentukKampanye({ akum, kode: input.kode, vouchers: input.vouchers, promos: input.promos, hariIni: input.hariIni })).toEqual(langsung);
    expect(langsung.map((r) => r.code)).toContain("ZZ");   // kode tanpa master tetap tampil
  });
});
