// UJI EMAS Laporan Promo, Voucher & Diskon: halaman BARU (dua fungsi database) == halaman LAMA (mengunduh seluruh struk/invoice lalu menjumlah).
//
// Berkas emas dibuat oleh scripts/test-laporan-promo-postgres.py (--emas) di PostgreSQL sungguhan: baris mentah yang dibaca LEWAT RLS sebagai pengguna
// (kolom + embed yang sama dengan yang diunduh halaman lama: sales + cabang + sale_items, invoices + kunjungan + cabang, struk/invoice pembawa kode
// kampanye seumur hidup, kode kampanye) dan hasil kedua fungsi untuk 5 pengguna/header x 12 rentang. Di sini baris mentah yang sama dimasukkan ke klien
// tiruan dan dihitung oleh KODE HALAMAN LAMA YANG SESUNGGUHNYA (fixtures/promo-page-lama.tsx + fixtures/laporan-kampanye-lama.ts = salinan origin/main
// sebelum perbaikan), lalu seluruh HTML dibandingkan dengan halaman baru yang diberi hasil fungsi. Selisih yang disengaja: tidak ada.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Baris = Record<string, unknown>;
type Emas = {
  master: { vouchers: Baris[]; promos: Baris[]; targets: Baris[] };
  kasus: { nama: string; dari: string; sampai: string; mentah: { sales: Baris[]; invoices: Baris[]; ksales: Baris[]; kinvoices: Baris[]; kode: Baris[] }; diskon: unknown; kampanye: unknown }[];
};
const state = vi.hoisted(() => ({ rows: null as null | Record<string, Baris[]>, fn: {} as Record<string, unknown> }));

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
    rpc: async (nama: string) => state.fn[nama] === undefined
      ? { data: null, error: { code: "PGRST202", message: `Could not find the function public.${nama}` } }
      : { data: state.fn[nama], error: null },
  };
} }));
const dari = (st: { t: string; not: boolean }): Baris[] => {
  const r = state.rows as Record<string, Baris[]>;
  switch (st.t) {
    case "sales": return st.not ? r.ksales : r.sales;
    case "invoices": return st.not ? r.kinvoices : r.invoices;
    case "vouchers": return r.vouchers;
    case "promos": return r.promos;
    case "sales_targets": return r.targets;
    case "campaign_codes": return r.kode;
    default: throw new Error("tabel tak dikenal " + st.t);
  }
};
vi.mock("@/lib/report-query", () => ({
  completeReportQuery: async (q: { __st: { t: string; not: boolean } }) => ({ data: dari(q.__st), error: null }),
  completeReportQueryParalel: async (buat: () => { __st: { t: string; not: boolean } }) => ({ data: dari(buat().__st), error: null }),
}));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ filter, ringkasan, children }: { filter: React.ReactNode; ringkasan: React.ReactNode; children: React.ReactNode }) => <main><form>{filter}</form>{ringkasan}{children}</main>,
  KartuAngka: ({ items }: { items: Array<{ label: string; nilai: string }> }) => <div>{items.map((item) => <span key={item.label}>{item.label}: {item.nilai}</span>)}</div>,
  TabelKosong: ({ pesan }: { pesan: string }) => <tr><td>{pesan}</td></tr>,
}));

import PageBaru from "@/app/(app)/laporan/promo/page";
import { PromoPageLama } from "./fixtures/promo-page-lama";

// LAPORAN_PROMO_EMAS_BERKAS (opsional, hanya lokal): berkas emas lain dengan bentuk sama (mis. baris hosted).
const berkas = process.env.LAPORAN_PROMO_EMAS_BERKAS;
const emas: Emas = berkas ? JSON.parse(readFileSync(berkas).toString())
  : JSON.parse(gunzipSync(readFileSync(join(process.cwd(), "src/lib/__tests__/fixtures/laporan-promo-emas.json.gz"))).toString());

type Halaman = (props: { searchParams: Promise<Record<string, string | undefined>> }) => Promise<React.ReactElement>;
const html = async (Page: Halaman, params: Record<string, string | undefined>) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-04-30T05:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

describe("halaman baru == halaman lama (berkas emas dari PostgreSQL)", () => {
  it("berkas emas memuat variasi yang cukup", () => {
    expect(emas.kasus.length).toBeGreaterThanOrEqual(30);
    const isi = emas.kasus.filter((k) => k.mentah.sales.length + k.mentah.invoices.length > 0);
    expect(isi.length).toBeGreaterThan(15);
    expect(new Set(emas.kasus.map((k) => JSON.stringify(k.diskon))).size).toBeGreaterThan(15);
    expect(emas.kasus.some((k) => (k.mentah.ksales.length + k.mentah.kinvoices.length) > 0)).toBe(true);
  });

  for (const k of emas.kasus) {
    it(k.nama, async () => {
      state.rows = { ...k.mentah, vouchers: emas.master.vouchers, promos: emas.master.promos, targets: emas.master.targets } as Record<string, Baris[]>;
      const params = { dari: k.dari, sampai: k.sampai, tampil: "1" };

      state.fn = {};   // halaman LAMA tidak memakai fungsi
      const lama = await html(PromoPageLama as Halaman, params);
      state.fn = { laporan_promo_diskon: k.diskon, laporan_promo_kampanye: k.kampanye };
      const baru = await html(PageBaru as Halaman, params);
      let i = 0; while (i < lama.length && lama[i] === baru[i]) i++;
      expect(baru, `beda pertama di ${i}: LAMA …${lama.slice(Math.max(0, i - 80), i + 120)}… BARU …${baru.slice(Math.max(0, i - 80), i + 120)}…`).toBe(lama);

      // dengan pilihan promo otomatis tertentu juga sama
      const promoId = (emas.master.promos[0] as { id: string }).id;
      expect(await html(PageBaru as Halaman, { ...params, promo_id: promoId })).toBe(await (async () => { state.fn = {}; return html(PromoPageLama as Halaman, { ...params, promo_id: promoId }); })());
    });
  }
});
