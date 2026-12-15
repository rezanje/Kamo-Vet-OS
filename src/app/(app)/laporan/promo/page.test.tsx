import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

type Galat = { code?: string; message: string };
const fixture = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  /** Pembawa kode kampanye (jalur lama): struk/invoice dengan `.not("campaign_code", "is", null)`. */
  kampanye: { sales: [] as unknown[], invoices: [] as unknown[] },
  rpc: {} as Record<string, unknown>,
  rpcGalat: {} as Record<string, Galat>,
  rpcPanggilan: [] as { nama: string; args: Record<string, unknown> }[],
  dibaca: [] as string[],
  kampanyeGagal: false,
}));
const FN_D = "laporan_promo_diskon";
const FN_K = "laporan_promo_kampanye";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => {
  const builder = (table: string) => {
    const st = { t: table, not: false };
    const p: unknown = new Proxy({}, { get: (_t, k) => {
      if (k === "__st") return st;
      if (k === "then") return undefined;
      return () => { if (k === "not") st.not = true; return p; };
    } });
    return p;
  };
  return {
    from: (t: string) => ({ select: () => builder(t) }),
    rpc: async (nama: string, args: Record<string, unknown>) => {
      fixture.rpcPanggilan.push({ nama, args });
      if (fixture.rpcGalat[nama]) return { data: null, error: fixture.rpcGalat[nama] };
      if (fixture.rpc[nama] === undefined) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${nama}(p_akhir, p_mulai) in the schema cache` } };
      return { data: fixture.rpc[nama], error: null };
    },
  };
} }));
const baca = (st: { t: string; not: boolean }) => {
  fixture.dibaca.push(st.t + (st.not ? "*" : ""));
  if (st.t === "campaign_codes" && fixture.kampanyeGagal) throw Object.assign(new Error("kolom tidak ada"), { code: "42703" });
  if (st.not) return st.t === "sales" ? fixture.kampanye.sales : fixture.kampanye.invoices;
  return fixture.tables[st.t] ?? [];
};
vi.mock("@/lib/report-query", () => ({
  completeReportQuery: async (q: { __st: { t: string; not: boolean } }) => ({ data: baca(q.__st), error: null }),
  completeReportQueryParalel: async (buat: () => { __st: { t: string; not: boolean } }) => ({ data: baca(buat().__st), error: null }),
}));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ filter, ringkasan, children }: { filter: React.ReactNode; ringkasan: React.ReactNode; children: React.ReactNode }) => <main><form>{filter}</form>{ringkasan}{children}</main>,
  KartuAngka: ({ items }: { items: Array<{ label: string; nilai: string }> }) => <div>{items.map(item => <span key={item.label}>{item.label}: {item.nilai}</span>)}</div>,
  TabelKosong: ({ pesan }: { pesan: string }) => <tr><td>{pesan}</td></tr>,
}));
import Page from "./page";

beforeEach(() => {
  fixture.tables = {}; fixture.kampanye = { sales: [], invoices: [] }; fixture.rpc = {}; fixture.rpcGalat = {};
  fixture.rpcPanggilan = []; fixture.dibaca = []; fixture.kampanyeGagal = false;
});

const sp = (over: Record<string, string> = {}) => Promise.resolve({ dari: "2026-10-01", sampai: "2026-10-31", tampil: "1", ...over });
const bagianKampanye = (html: string) => html.split("04 · KAMPANYE / KODE KAMPANYE")[1] ?? "";

// ───────────────────────── Jalur cadangan (fungsi database belum terpasang): pembacaan lama, angka lama ─────────────────────────
it("reopens a monthly named-promo view without changing overall transaction totals (jalur cadangan)", async () => {
  const alpha = "fa100000-0000-4000-8000-000000000011";
  const beta = "fa100000-0000-4000-8000-000000000012";
  const sale = (id: string, promoId: string) => ({
    id, total: 90, subtotal: 100, discount: 10, diskon_kategori: 0, poin_digunakan: 0,
    voucher_code: null, created_at: "2026-10-10T08:00:00Z", branch_id: null, branches: null,
    payment_plan: null, voided_at: null,
    sale_items: [{ qty: 1, harga: 100, item_discount_type: null, item_discount_value: null, promo_id: promoId, promo_discount: 10 }],
  });
  fixture.tables = {
    sales: [sale("sale-a", alpha), sale("sale-b", beta)],
    promos: [{ id: alpha, name: "Vaksin A", promo_type: "barang" }, { id: beta, name: "Makanan B", promo_type: "barang" }],
  };
  const page = await Page({ searchParams: sp({ promo_id: alpha }) });
  const html = renderToStaticMarkup(page);
  expect(html).toContain(`name="promo_id"`);
  expect(html).toContain(`name="promo_id" value="${alpha}"`); // kotak ketik: nilai terkirim tetap id promo (input tersembunyi)
  const promoTable = html.split("02 · PROMO OTOMATIS")[1].split("03 · DISKON PER CABANG")[0];
  expect(promoTable).toContain("Vaksin A");
  expect(promoTable).not.toContain("Makanan B");
  expect(html).toContain("seluruh transaksi pada periode terpilih");
  expect(html).toContain("Omzet bersih: Rp 180");
  expect(fixture.dibaca).toContain("sales");   // cadangan: baris dibaca lama
});

const kampanyeFixture = () => {
  const baris = (over: Record<string, unknown>) => ({
    id: "s", total: 90, subtotal: 100, discount: 10, diskon_kategori: 0, poin_digunakan: 0, voucher_code: null,
    created_at: "2026-10-10T08:00:00Z", branch_id: "b1", branches: { name: "Bogor" }, payment_plan: [{ method: "Tunai", amount: 90 }],
    payments_finalized_at: "2026-10-10T08:01:00Z", voided_at: null, campaign_code: null, sale_items: [], ...over,
  });
  fixture.tables = {
    vouchers: [{ id: "v1", code: "GAJIAN", tipe: "persen", nilai: 10, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: null, boleh_gabung_promo: true, customer_id: null, category_id: null }],
    promos: [{ id: "p1", name: "Vaksin Kitten", promo_type: "barang", valid_until: null }],
    campaign_codes: [
      { id: "k1", code: "KAMOGAJIAN", voucher_id: "v1", promo_id: null, max_uses: 5, is_active: true, note: null },
      { id: "k2", code: "KITTEN", voucher_id: null, promo_id: "p1", max_uses: null, is_active: false, note: null },
      { id: "k3", code: "SEPI", voucher_id: "v1", promo_id: null, max_uses: null, is_active: true, note: null },
    ],
  };
  fixture.kampanye = {
    sales: [
      baris({ id: "a", campaign_code: "KAMOGAJIAN" }),
      baris({ id: "batal", campaign_code: "KAMOGAJIAN", voided_at: "2026-10-11T00:00:00Z", total: 9999 }),
      baris({ id: "b", campaign_code: "KITTEN", sale_items: [{ qty: 1, harga: 100, item_discount_type: null, item_discount_value: null, promo_id: "p1", promo_discount: 10 }] }),
    ],
    invoices: [{ id: "i1", total: 200, subtotal: 250, discount: 50, created_at: "2026-10-12T08:00:00Z", voided_at: null, campaign_code: "KAMOGAJIAN", visits: { branch_id: "b2", branches: { name: "Depok" } } }],
  };
};

it("menampilkan tabel kampanye: kode, tujuan, status, pemakaian POS/klinik, sisa kuota, termasuk kode tanpa pemakaian", async () => {
  kampanyeFixture();
  const html = renderToStaticMarkup(await Page({ searchParams: sp() }));
  const t = bagianKampanye(html);
  expect(t).toContain("KAMOGAJIAN");
  expect(t).toContain("Voucher GAJIAN");
  expect(t).toContain("Promo Vaksin Kitten");
  expect(t).toContain("SEPI"); // nol pemakaian tetap tampil
  expect(t).toContain("nonaktif");
  // KAMOGAJIAN: 1 POS (batal tidak dihitung) + 1 klinik = 2 dari maks 5 → sisa 3
  expect(t).toMatch(/POS 1[^<]*·[^<]*Klinik 1/);
  expect(t).toContain("sisa 3");
  expect(t).toContain("Rp 290"); // 90 + 200, struk batal 9999 tidak ikut
  expect(t).not.toContain("9.999");
  // kode terikat promo: potongan POS eksak (Rp 10) tampil
  expect(t).toMatch(/Rp 10(?!\d)/);
  // urut menurut pemakaian: KAMOGAJIAN (2) sebelum KITTEN (1) sebelum SEPI (0)
  expect(t.indexOf("KAMOGAJIAN")).toBeLessThan(t.indexOf("KITTEN"));
  expect(t.indexOf("KITTEN")).toBeLessThan(t.indexOf("SEPI"));
  expect(t).toContain("hanya dokumen yang sudah final dan tidak dibatalkan");
  // tabel lama tidak berubah
  expect(html).toContain("01 · VOUCHER");
  expect(html).toContain("03 · DISKON PER CABANG");
});

it("kode voucher: potongan tidak ditebak, diberi tahu tidak terpisah", async () => {
  kampanyeFixture();
  const t = bagianKampanye(renderToStaticMarkup(await Page({ searchParams: sp() })));
  expect(t).toContain("tidak terpisah");
});

it("kampanye kosong: pesan jujur, bukan tabel kosong tanpa penjelasan", async () => {
  const t = bagianKampanye(renderToStaticMarkup(await Page({ searchParams: sp() })));
  expect(t).toContain("Belum ada kode kampanye");
  expect(t).toContain("CRM");
});

it("data kampanye belum tersedia di database: sisanya tetap tampil dan bagian kampanye bilang terus terang", async () => {
  fixture.kampanyeGagal = true;
  const html = renderToStaticMarkup(await Page({ searchParams: sp() }));
  expect(html).toContain("01 · VOUCHER");
  expect(bagianKampanye(html)).toContain("belum dapat dibaca");
});

it("A1: tanpa tampil=1 hanya daftar promo (isian filter) yang dibaca, laporan berat tidak ditarik", async () => {
  fixture.tables = { promos: [{ id: "p1", name: "Vaksin Kitten", promo_type: "barang", valid_until: null }] };
  // Daftar promo kini ada di kotak ketik (opsi baru tampil saat dibuka), jadi namanya terlihat lewat promo_id terpilih.
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ dari: "2026-10-01", sampai: "2026-10-31", promo_id: "p1" }) }));
  expect(fixture.dibaca).toEqual(["promos"]);
  expect(fixture.rpcPanggilan).toEqual([]);
  expect(html).toContain('role="combobox"');
  expect(html).toContain("Vaksin Kitten");
});

// ───────────────────────── Jalur baru: dua fungsi database, tanpa mengunduh struk/invoice ─────────────────────────
const hasilDiskon = () => ({
  sales_n: 2, invoices_n: 1, struk_terlama: "2026-10-10", promo_tercatat: 30,
  cabang: [
    { cabang: "Bogor", branch_id: "b1", kotor: 1000, item: 100, golongan: 20, poin: 30, lain: 50, total: 200, omzet: 800, trx: 2 },
    { cabang: "Depok", branch_id: "b2", kotor: 400, item: 0, golongan: 0, poin: 0, lain: 40, total: 40, omzet: 360, trx: 1 },
  ],
  voucher: [{ kode: "GAJIAN", trx: 2, nilai: 700, cabang: ["Bogor", "Depok"] }, { kode: "HAPUS", trx: 1, nilai: 50, cabang: ["Bogor"] }],
  promo: [{ id: "p1", baris: 3, potongan: 30, nilai_baris: 300 }, { id: "p-hilang", baris: 1, potongan: 5, nilai_baris: 50 }],
});
const hasilKampanye = () => [
  { code: "KAMOGAJIAN", semua: 2, pos: 1, klinik: 1, tidak: 1, omzet_pos: 90, omzet_klinik: 200, promo_pos: 0, diskon: 60, cabang: [{ nama: "Bogor", n: 1 }, { nama: "Depok", n: 1 }] },
  { code: "KITTEN", semua: 1, pos: 1, klinik: 0, tidak: 0, omzet_pos: 90, omzet_klinik: 0, promo_pos: 10, diskon: 10, cabang: [{ nama: "Bogor", n: 1 }] },
];
const dataKecil = () => {
  kampanyeFixture();
  fixture.tables.sales_targets = [{ id: "t1", periode: "2026-10", branch_id: "b1", basis: "omzet", target: 1600 }, { id: "t2", periode: "2026-10", branch_id: null, basis: "omzet", target: 5000 }];
  fixture.rpc = { [FN_D]: hasilDiskon(), [FN_K]: hasilKampanye() };
};

it("jalur baru: seluruh angka layar dari hasil fungsi; struk dan invoice TIDAK diunduh", async () => {
  dataKecil();
  const html = renderToStaticMarkup(await Page({ searchParams: sp() }));
  // dibaca langsung hanya tabel kecil; tidak ada struk/invoice/item/kode pembawa
  expect(new Set(fixture.dibaca)).toEqual(new Set(["promos", "vouchers", "sales_targets", "campaign_codes"]));
  // dua fungsi dipanggil dengan batas persis seperti query halaman lama
  expect(fixture.rpcPanggilan.map(c => c.nama).sort()).toEqual([FN_D, FN_K]);
  for (const c of fixture.rpcPanggilan) expect(c.args).toEqual({ p_mulai: "2026-10-01T00:00:00+07:00", p_akhir: "2026-10-31T23:59:59+07:00" });
  // kartu: total potongan 240, omzet 1160, rasio 240/1400 = 17%
  expect(html).toContain("Total potongan diberikan: Rp 240");
  expect(html).toContain("Omzet bersih: Rp 1.160");
  expect(html).toContain("Rasio potongan: 17%");
  // diskon per cabang + target + capaian: Bogor 800/1600 = 50%; total 1160/5000 = 23%
  const cab = html.split("03 · DISKON PER CABANG")[1].split("04 · KAMPANYE")[0];
  expect(cab.indexOf("Bogor")).toBeLessThan(cab.indexOf("Depok"));
  expect(cab).toContain("Rp 1.600");
  expect(cab).toContain("50%");
  expect(cab).toContain("23%");
  // voucher: GAJIAN ditukar 2x, kode yatim HAPUS diberi tahu
  const vch = html.split("01 · VOUCHER")[1].split("02 · PROMO OTOMATIS")[0];
  expect(vch).toContain("2x");
  expect(vch).toContain("Bogor, Depok");
  expect(vch).toContain("sudah dihapus");
  // promo otomatis: nama dari master, promo yang tak ada lagi = "(promo terhapus)"
  const promo = html.split("02 · PROMO OTOMATIS")[1].split("03 · DISKON PER CABANG")[0];
  expect(promo).toContain("Vaksin Kitten");
  expect(promo).toContain("(promo terhapus)");
  // kampanye dari penjumlah database
  const k = bagianKampanye(html);
  expect(k).toMatch(/POS 1[^<]*·[^<]*Klinik 1/);
  expect(k).toContain("sisa 3");
  expect(k).toContain("1 dokumen tidak dihitung");
  expect(k).toContain("Rp 290");
});

it("jalur baru == jalur cadangan atas data yang sama (halaman, bukan hanya fungsi)", async () => {
  // Data mentah kecil; hasil fungsi dihitung TANGAN di sini (bukan oleh kode TS), lalu dibandingkan dengan pembacaan lama.
  const sale = (id: string, cab: string, over: Record<string, unknown>) => ({
    id, total: 400, subtotal: 500, discount: 50, diskon_kategori: 10, poin_digunakan: 20, voucher_code: null, created_at: "2026-10-10T08:00:00Z",
    branch_id: cab, branches: { name: cab === "b1" ? "Bogor" : "Depok" }, payment_plan: null, payments_finalized_at: null, voided_at: null,
    sale_items: [{ qty: 2, harga: 100, item_discount_type: "percent", item_discount_value: 10, promo_id: null, promo_discount: 0 }], ...over,
  });
  fixture.tables = {
    sales: [sale("s1", "b1", {}), sale("s2", "b2", { voucher_code: "V1", total: 300, subtotal: 300, discount: 0, diskon_kategori: 0, poin_digunakan: 0, sale_items: [] }), sale("s3", "b1", { voided_at: "2026-10-11T00:00:00Z" })],
    invoices: [{ id: "i1", total: 90, subtotal: 100, discount: 10, voucher_code: "V1", created_at: "2026-10-10T09:00:00Z", visits: { branch_id: "b2", branches: { name: "Depok" } } }],
    promos: [], vouchers: [],
  };
  const lama = renderToStaticMarkup(await Page({ searchParams: sp() }));
  expect(fixture.dibaca).toContain("sales");
  // s1: item = 10% x 200 = 20; golongan 10; poin 20; lain = max(0, 50-20-20) = 10 => 60 ; s2: 0 ; i1: lain 10 => Bogor 60 (kotor 500, omzet 400), Depok 10 (kotor 400, omzet 390)
  fixture.dibaca = []; fixture.rpcPanggilan = [];
  fixture.rpc = {
    [FN_D]: {
      sales_n: 2, invoices_n: 1, struk_terlama: "2026-10-10", promo_tercatat: 0,
      cabang: [{ cabang: "Bogor", branch_id: "b1", kotor: 500, item: 20, golongan: 10, poin: 20, lain: 10, total: 60, omzet: 400, trx: 1 },
        { cabang: "Depok", branch_id: "b2", kotor: 400, item: 0, golongan: 0, poin: 0, lain: 10, total: 10, omzet: 390, trx: 2 }],
      voucher: [{ kode: "V1", trx: 2, nilai: 390, cabang: ["Depok"] }], promo: [],
    },
    [FN_K]: [],
  };
  const baru = renderToStaticMarkup(await Page({ searchParams: sp() }));
  expect(fixture.dibaca).not.toContain("sales");
  expect(baru).toBe(lama);
});

it("fungsi mengembalikan galat selain 'belum terpasang' (waktu habis, izin): dilempar dengan kodenya, tidak jatuh ke jalur lama", async () => {
  dataKecil();
  fixture.rpcGalat[FN_D] = { code: "57014", message: "canceling statement due to statement timeout" };
  await expect(Page({ searchParams: sp() })).rejects.toMatchObject({ code: "57014" });
  expect(fixture.dibaca).not.toContain("sales");
});

it("PGRST202 untuk fungsi LAIN tidak memicu jalur cadangan", async () => {
  dataKecil();
  fixture.rpcGalat[FN_D] = { code: "PGRST202", message: "Could not find the function public.fungsi_lain(p_x) in the schema cache" };
  await expect(Page({ searchParams: sp() })).rejects.toThrow();
  expect(fixture.dibaca).not.toContain("sales");
});

it("hasil fungsi tidak lengkap = galat, bukan nol diam-diam", async () => {
  dataKecil();
  fixture.rpc[FN_D] = { ...hasilDiskon(), cabang: undefined };
  await expect(Page({ searchParams: sp() })).rejects.toThrow("tidak lengkap");
});

it("hanya fungsi kampanye belum terpasang: bagian kampanye memakai pembacaan lama, bagian lain dari fungsi", async () => {
  dataKecil();
  delete fixture.rpc[FN_K];
  const html = renderToStaticMarkup(await Page({ searchParams: sp() }));
  expect(fixture.dibaca).toContain("sales*");        // kode pembawa dibaca lama
  expect(fixture.dibaca).not.toContain("sales");     // struk periode tetap dari fungsi
  expect(bagianKampanye(html)).toMatch(/POS 1[^<]*·[^<]*Klinik 1/);
  expect(html).toContain("Total potongan diberikan: Rp 240");
});

it("jalur baru: skema kampanye belum ada (42703 dari database) = bagian kampanye bilang terus terang", async () => {
  dataKecil();
  fixture.rpcGalat[FN_K] = { code: "42703", message: "column campaign_code does not exist" };
  const html = renderToStaticMarkup(await Page({ searchParams: sp() }));
  expect(bagianKampanye(html)).toContain("belum dapat dibaca");
  expect(html).toContain("01 · VOUCHER");
});
