// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ sales: [] as Record<string, unknown>[],
  promos: [] as Record<string, unknown>[], vouchers: [] as Record<string, unknown>[] }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/components/LocalTransactionDraft", () => ({ TransactionForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));
vi.mock("@/components/dokumen/DokumenPanel", () => ({ DokumenPanel: () => null }));
vi.mock("@/components/LaporanPage", () => ({ LaporanPage: ({ ringkasan, children }: { ringkasan: React.ReactNode; children: React.ReactNode }) => <main>{ringkasan}{children}</main>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <div>{items.map(i => <div key={i.label}>{i.label}{i.nilai}</div>)}</div>, TabelKosong: () => null }));
vi.mock("@/app/(app)/pos/shift/actions", () => ({ openShift: async () => {}, closeShift: async () => {}, forceCloseShift: async () => {} }));
vi.mock("@/lib/shift", () => ({ getOpenShift: async () => ({ id: "shift", opened_at: "2026-10-15T05:00:00Z", branchName: "A" }) }));
vi.mock("@/app/kasir/tutup/TutupForm", () => ({ TutupForm: () => null }));
vi.mock("@/components/PostingRequestIdentity", () => ({ PostingRequestIdentity: () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  // /penjualan memanggil satu fungsi database (penjualan_ringkasan); penyaringan struk belum selesai dibuktikan di uji PostgreSQL native + berkas emas.
  // Tiruan ini hanya meniru bentuk hasilnya dari fixture (struk selesai, dalam periode) supaya halaman diuji menampilkan hasil yang benar.
  rpc: async (name: string, args: { p_dari: string | null; p_sampai: string | null; p_hari_ini: string }) => {
    if (name !== "penjualan_ringkasan") return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name} in the schema cache` } };   // fungsi lain belum ada = pembaca lama (seperti sebelum ada rpc di tiruan ini)
    const selesai = fixture.sales.filter(s => !s.voided_at && (s.payment_plan == null || s.payments_finalized_at)
      && (!args.p_dari || String(s.created_at).slice(0, 10) >= args.p_dari) && (!args.p_sampai || String(s.created_at).slice(0, 10) <= args.p_sampai));
    const jumlah = (rows: Record<string, unknown>[]) => rows.reduce((a, s) => a + Number(s.total), 0);
    const pos = selesai.filter(s => !s.channel), online = selesai.filter(s => s.channel);
    return { data: { dari: args.p_dari, sampai: args.p_sampai, hari_ini: args.p_hari_ini, bulan_mulai: `${args.p_hari_ini.slice(0, 7)}-01`,
      kartu: { pos_hari_ini: 0, pos_bulan_ini: 0, klinik_hari_ini: 0, klinik_bulan_ini: 0 },
      pos: { trx: pos.length, omzet: jumlah(pos) }, online: { trx: online.length, omzet: jumlah(online) }, klinik: { trx: 0, omzet: 0 },
      cabang: selesai.length ? [{ kunci: "branch", nama: "A", trx: selesai.length, omzet: jumlah(selesai) }] : [],
      barang: selesai.length ? [{ nama: "Makanan", qty: selesai.length, omzet: selesai.length * 100000 }] : [], batal_jumlah: 0, batal: [] }, error: null };
  },
  from(table: string) {
    const filters: Record<string, unknown> = {};
    const alternatives: ((row: Record<string, unknown>) => boolean)[] = [];
    const data = () => table === "sales" ? fixture.sales.filter(s => Object.entries(filters).every(([k,v]) => !(k in s) || s[k] === v))
      : table === "promos" || table === "vouchers" ? fixture[table].filter(row =>
        Object.entries(filters).every(([key, value]) => row[key] === value) && alternatives.every(matches => matches(row)))
      : table === "sale_items" ? fixture.sales.map(sale => ({ id: `item-${sale.id}`, sale_id: sale.id, nama: "Makanan", qty: 1, harga: 100000, sales: sale }))
      : table === "expenses" ? [{ jumlah: 2000, metode_bayar: "Tunai" }]
      : table === "cashier_shifts" ? filters.status === "closed" ? [] : [{ id: "shift", opening_balance: 100000, opened_at: "2026-10-15T05:00:00Z", branch_id: "branch", branches: { name: "A" } }]
      : table === "customers" ? [{ id: "c1", name: "Customer", phone: "", customer_categories: null }]
      : [];
    const result = () => ({ data: data(), error: null, count: data().length });
    const q = { select: () => q, eq: (key: string, value: unknown) => { filters[key] = value; return q; },
      or: (expression: string) => {
        const clauses = expression.split(",").map(clause => {
          const [key, op, value] = clause.split(".");
          if (op === "is" && value === "null") return (row: Record<string, unknown>) => row[key] === null;
          if (op === "gte") return (row: Record<string, unknown>) => typeof row[key] === "string" && row[key] >= value;
          throw new Error(`Unsupported fixture filter: ${clause}`);
        });
        alternatives.push(row => clauses.some(matches => matches(row)));
        return q;
      },
      is: () => q, not: () => q, in: () => q, order: () => q, limit: () => q, lt: () => q, gt: () => q, gte: () => q, lte: () => q, ilike: () => q,
      range: async () => result(), maybeSingle: async () => ({ data: table === "profiles" ? { role: "ADMIN" } : data()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve) };
    return q;
  },
}) }));

import ShiftPage from "@/app/(app)/pos/shift/page";
import PenjualanRinciPage from "@/app/(app)/laporan/penjualan-rinci/page";
import PenjualanDetailPage from "@/app/(app)/penjualan/[id]/page";
import PenjualanKasirPage from "@/app/(app)/laporan/penjualan-kasir/page";
import PelangganTeratasPage from "@/app/(app)/laporan/pelanggan-teratas/page";
import PromoPage from "@/app/(app)/laporan/promo/page";
import PenjualanPage from "@/app/(app)/penjualan/page";
import { ambilPenjualanBarang } from "@/app/(app)/laporan/penjualan-barang/data";
import TutupShiftPage from "@/app/kasir/tutup/page";
import { detailPelanggan } from "@/app/(app)/crm/pelanggan/actions";
import DashboardPage from "@/app/(app)/page";
import ReturKasirPage from "@/app/kasir/retur/page";
import ReturJualBaruPage from "@/app/(app)/penjualan/retur/baru/page";
import { hariIniWIB } from "@/lib/tanggal";

beforeEach(() => {
  fixture.promos = [
    { id: "promo-today", is_active: true, valid_until: hariIniWIB() },
    { id: "promo-unlimited", is_active: true, valid_until: null },
    { id: "promo-expired", is_active: true, valid_until: "0001-01-01" },
    { id: "promo-inactive", is_active: false, valid_until: null },
  ].map(row => ({ ...row, name: row.id, promo_type: "diskon_produk" }));
  fixture.vouchers = [
    { id: "voucher-future", is_active: true, valid_until: "9999-12-31" },
    { id: "voucher-expired", is_active: true, valid_until: "0001-01-01" },
    { id: "voucher-inactive", is_active: false, valid_until: null },
  ].map(row => ({ ...row, code: row.id, tipe: "nominal", nilai: 5000, valid_from: null }));
  fixture.sales = [{ id: "sale", no_struk: "POS-split", total: 100000, subtotal: 100000, discount: 0, metode_bayar: "Split", bayar: 110000, kembali: 10000,
    channel: null, customer_id: "c1", cashier_id: "actor", shift_id: "shift", created_at: "2026-10-15T05:00:00Z", branches: { name: "A" }, customers: null, kasir: null, sale_items: [],
    sale_payments: [{ method: "Tunai", amount: 20000 }, { method: "Transfer", amount: 80000 }],
    payment_plan: [{ method: "Tunai", amount: 20000 }, { method: "Transfer", amount: 80000 }], payments_finalized_at: "2026-10-15T05:00:01Z" }];
});
const doc = (element: React.ReactNode) => new DOMParser().parseFromString(renderToStaticMarkup(element), "text/html");

it("shows split cash in the running shift and counts the sale once", async () => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const page = doc(await ShiftPage({ searchParams: Promise.resolve({}) }));
  expect(page.body.textContent).toContain("Penjualan tunaiRp 20.0001 transaksi");
  expect(page.body.textContent).toContain("Kas seharusnyaRp 118.000");
});

it("shows each allocation in one detailed sales row available to report exports", async () => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const page = doc(await PenjualanRinciPage({ searchParams: Promise.resolve({ dari: "2026-10-15", sampai: "2026-10-15", tampil: "1" }) }));
  expect(page.body.textContent).toContain("Jumlah transaksi1x");
  expect(page.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(page.querySelector("tbody")?.textContent).toContain("Tunai Rp 20.000 + Transfer Rp 80.000");
});

it("shows the original cash and transfer allocation on the sale detail", async () => {
  const page = doc(await PenjualanDetailPage({ params: Promise.resolve({ id: "sale" }), searchParams: Promise.resolve({}) }));
  expect(page.body.textContent).toContain("TunaiRp 20.000");
  expect(page.body.textContent).toContain("TransferRp 80.000");
  expect(page.body.textContent).toContain("KembalianRp 10.000");
});

it.each([
  ["cashier", PenjualanKasirPage, "Total transaksi1x"],
  ["customer", PelangganTeratasPage, "Jumlah transaksi1x"],
  ["promo", PromoPage, "Rp 100.000"],
] as const)("excludes unfinished sales from the %s report", async (_name, Page, expected) => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const page = doc(await Page({ searchParams: Promise.resolve({ dari: "2026-10-15", sampai: "2026-10-15", tampil: "1" }) }));
  expect(page.body.textContent).toContain(expected);
  expect(page.body.textContent).not.toContain("Rp 200.000");
});

it("excludes unfinished sales from the sales overview and product totals", async () => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const page = doc(await PenjualanPage({ searchParams: Promise.resolve({ dari: "2026-10-15", sampai: "2026-10-15" }) }));
  expect(page.body.textContent).toContain("Total Transaksi1");
  expect(page.body.textContent).not.toContain("Rp 200.000");
});

it("excludes unfinished sale items from the product report", async () => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const report = await ambilPenjualanBarang({ dari: "2026-10-15", sampai: "2026-10-15", kanal: "POS", jenis: "Barang", q: "" });
  expect(report.pesanError).toBe("");
  expect(report.nilaiTotal).toBe(100000);
  expect(report.rows).toHaveLength(1);
});

it("counts completed sale headers once on the cashier shift-close screen", async () => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const page = doc(await TutupShiftPage({ searchParams: Promise.resolve({}) }));
  expect(page.body.textContent).toContain("1 transaksi");
  expect(page.body.textContent).not.toContain("2 transaksi");
});

it("excludes an unfinished checkout from customer history and spending", async () => {
  fixture.sales[0].sale_items = [{ nama: "Makanan", qty: 1, harga: 100000 }];
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const result = await detailPelanggan("c1");
  expect(result.purchases).toHaveLength(1);
  expect(result.stat).toMatchObject({ petshopCount: 1, petshopTotal: 100000 });
});

it.each(["operasional", "marketing"])("excludes pending sales from the %s dashboard", async sudut => {
  fixture.sales.push({ ...fixture.sales[0], id: "pending", payments_finalized_at: null });
  const page = await DashboardPage({ searchParams: Promise.resolve({ sudut }) });
  const render = page.type as (props: { sudut: string; parameter: Record<string, string> }) => Promise<React.ReactNode>;
  const content = doc(await render({ sudut, parameter: { sudut } }));
  if (sudut === "operasional") {
    expect(content.body.textContent).toContain("Transaksi kasir hari ini1");
    expect(content.body.textContent).toContain("Rp 100.000");
    expect(content.body.textContent).not.toContain("Rp 200.000");
  } else {
    // Produk terlaris kini dijumlah di database (marketing_dashboard_terlaris); penyaringan struk belum selesai dibuktikan di uji PostgreSQL native
    // (scripts/test-marketing-dashboard-postgres.py), bukan di tiruan ini. Empat KPI lama tetap dari tabel promos/vouchers/customers.
    expect(content.body.textContent).not.toContain("2 terjual");
    const kpi = (label: string) => [...content.querySelectorAll(".kcard")]
      .find(card => card.querySelector(".klab")?.textContent === label)?.querySelector(".kval")?.textContent;
    expect(kpi("Promo aktif")).toBe("2");
    expect(kpi("Voucher aktif")).toBe("1");
  }
});

it.each([["cashier", ReturKasirPage], ["backoffice", ReturJualBaruPage]] as const)("blocks refund choices for an unfinished sale in %s", async (_name, Page) => {
  fixture.sales[0].payments_finalized_at = null;
  const page = doc(await Page({ searchParams: Promise.resolve({ struk: "POS-split" }) }));
  expect(page.body.textContent).toContain("Pembayaran struk ini belum selesai");
});
