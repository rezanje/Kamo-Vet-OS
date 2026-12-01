// @vitest-environment jsdom
// UJI EMAS halaman /penjualan: angka di layar (halaman BARU yang memanggil fungsi database penjualan_ringkasan) == angka halaman LAMA.
//
// Berkas emas dibuat oleh scripts/test-penjualan-ringkasan-postgres.py (--emas) di PostgreSQL sungguhan: baris mentah yang dibaca LEWAT RLS sebagai
// pengguna (persis kolom + embed yang diunduh halaman lama: sales+cabang, sale_items, invoices+kunjungan+cabang, invoice_items) dan hasil fungsi
// untuk 13 kasus (periode x hari-ini) x 4 pengguna/header. Di sini baris mentah yang sama dimasukkan ke klien tiruan dan dihitung oleh KODE HALAMAN LAMA
// YANG SESUNGGUHNYA (fixtures/penjualan-page-lama.tsx = salinan page.tsx sebelum perbaikan), lalu dibandingkan dengan halaman baru yang diberi hasil fungsi.
// Selisih yang disengaja (didokumentasikan di migrasi): seri omzet sama diurut nama (dulu urutan id acak) dan daftar "Riwayat penjualan dibatalkan"
// dibatasi 50 terbaru (+ jumlah seluruhnya).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientFixture } from "./fixtures/hpp-report-client";

const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => holder.client }));
vi.mock("@/components/ModuleHome", () => ({ TileGrid: () => <nav data-menu="penjualan" /> }));

import PenjualanPage from "@/app/(app)/penjualan/page";
import { PenjualanPageLama } from "./fixtures/penjualan-page-lama";
import { BATAS_BATAL, bacaPenjualanRingkasan, bacaTanggalFilter } from "../penjualan-ringkasan";

type Baris = Record<string, unknown>;
type Mentah = { sales: Baris[]; sale_items: Baris[]; invoices: Baris[]; invoice_items: Baris[] };
type Emas = { hari: string; kasus: { nama: string; mentah: Mentah; hasil: Record<string, Baris> }[] };
// PENJUALAN_EMAS_BERKAS (opsional, hanya lokal): berkas emas lain dengan bentuk sama, mis. baris hosted hasil unduhan halaman lama (hosted/emas-hosted-*.json).
const berkas = process.env.PENJUALAN_EMAS_BERKAS;
const emas: Emas = berkas ? JSON.parse(readFileSync(berkas).toString())
  : JSON.parse(gunzipSync(readFileSync(join(process.cwd(), "src/lib/__tests__/fixtures/penjualan-ringkasan-emas.json.gz"))).toString());

type Halaman = (props: { searchParams: Promise<Record<string, string | undefined>> }) => Promise<React.ReactElement>;
const html = async (Page: Halaman, params: Record<string, string | undefined>) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));

const angka = (t: string) => Number(t.replace(/[^\d-]/g, "")) || 0;

/** Isi layar tanpa daftar batal; baris tabel per cabang/barang dibuang nomor urutnya dan diurut kanonik (seri omzet sama = urutan bebas di halaman lama). */
function tampil(markup: string) {
  const doc = new DOMParser().parseFromString(`<body>${markup}</body>`, "text/html");
  doc.querySelectorAll("details").forEach((d) => d.remove());
  const kartu = [...doc.querySelectorAll(".card")].map((c) => c.textContent);
  const seksi = [...doc.querySelectorAll(".crm-sec")].map((sec) => {
    const baris = [...sec.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent ?? ""));
    const klon = sec.cloneNode(true) as Element;
    klon.querySelectorAll("tbody tr").forEach((tr) => tr.remove());
    return { sisa: klon.textContent, baris };
  });
  return { kartu, seksi };
}

const kanonik = (baris: string[][]) => baris.map((b) => b.slice(1)).sort((a, b) => angka(b[b.length - 1]) - angka(a[a.length - 1]) || a[0].localeCompare(b[0]));

/** Omzet barang per nama dari baris mentah, hanya untuk mendeteksi seri tepat di batas 20 teratas (urutan halaman lama di sana acak). */
function adaSeriDiBatas(m: Mentah, dari: string | null, sampai: string | null) {
  const wib = (iso: string) => new Date(Date.parse(iso) + 7 * 36e5).toISOString().slice(0, 10);
  const dalam = (iso: string) => !(dari && wib(iso) < dari) && !(sampai && wib(iso) > sampai);
  const ids = new Set(m.sales.filter((s) => !s.voided_at && (s.payment_plan == null || s.payments_finalized_at) && dalam(String(s.created_at))).map((s) => s.id));
  const iids = new Set(m.invoices.filter((i) => dalam(String(i.created_at))).map((i) => i.id));
  const peta = new Map<string, number>();
  for (const si of m.sale_items) if (ids.has(si.sale_id)) peta.set(String(si.nama), (peta.get(String(si.nama)) ?? 0) + Number(si.qty) * Number(si.harga));
  for (const x of m.invoice_items) if (iids.has(x.invoice_id)) peta.set(String(x.deskripsi), (peta.get(String(x.deskripsi)) ?? 0) + Number(x.qty) * Number(x.harga));
  const urut = [...peta.values()].sort((a, b) => b - a);
  return urut.length > 20 && Math.round(urut[19]) === Math.round(urut[20]);
}

const kasusFilter = (kunci: string) => JSON.parse(kunci) as [string | null, string | null, string];

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("halaman baru == halaman lama (berkas emas dari PostgreSQL)", () => {
  for (const k of emas.kasus) {
    for (const kunci of Object.keys(k.hasil)) {
      const [dari, sampai, hari] = kasusFilter(kunci);
      it(`${k.nama} ${kunci}`, async () => {
        vi.setSystemTime(new Date(`${hari}T05:00:00Z`));   // 12:00 WIB hari itu
        const params = { dari: dari ?? undefined, sampai: sampai ?? undefined };
        holder.client = clientFixture({ tables: { sales: k.mentah.sales, sale_items: k.mentah.sale_items, invoices: k.mentah.invoices.map((i) => ({ ...i, voided_at: null })), invoice_items: k.mentah.invoice_items } }).client;
        const lama = tampil(await html(PenjualanPageLama as unknown as Halaman, params));

        const rpc = vi.fn(async () => ({ data: k.hasil[kunci], error: null }));
        holder.client = { rpc };
        const markup = await html(PenjualanPage as unknown as Halaman, params);
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith("penjualan_ringkasan", { p_dari: dari, p_sampai: sampai, p_hari_ini: hari });
        const baru = tampil(markup);

        expect(baru.kartu).toEqual(lama.kartu);
        expect(baru.seksi.length).toBe(lama.seksi.length);
        baru.seksi.forEach((s, i) => {
          expect(s.sisa).toBe(lama.seksi[i].sisa);
          if (i === 0) { expect(s.baris).toEqual(lama.seksi[i].baris); return; }   // ringkasan per channel: urutan tetap
          const sBaru = kanonik(s.baris), sLama = kanonik(lama.seksi[i].baris);
          if (i === 2 && adaSeriDiBatas(k.mentah, dari, sampai)) expect(sBaru.map((b) => b[b.length - 1])).toEqual(sLama.map((b) => b[b.length - 1]));   // seri di batas: nama boleh beda, omzet sama
          else expect(sBaru).toEqual(sLama);
          expect(s.baris.map((b) => b[0])).toEqual(s.baris.map((_, n) => String(n + 1)));   // nomor urut 1..n
        });
        // daftar batal: 50 terbaru dari seluruh batal yang terbaca (halaman lama: semuanya, tanpa batas)
        const batalSemua = k.mentah.sales.filter((s) => s.voided_at).sort((a, b) => Date.parse(String(b.voided_at)) - Date.parse(String(a.voided_at)) || String(a.id).localeCompare(String(b.id)));
        const doc = new DOMParser().parseFromString(`<body>${markup}</body>`, "text/html");
        const tautan = [...doc.querySelectorAll("details a")].map((a) => a.getAttribute("href"));
        expect(tautan).toEqual(batalSemua.slice(0, BATAS_BATAL).map((s) => `/penjualan/${s.id}`));
        expect(doc.querySelector("details")?.textContent?.includes(`Menampilkan ${BATAS_BATAL} pembatalan terbaru dari ${batalSemua.length}`) ?? false).toBe(batalSemua.length > BATAS_BATAL);
        expect(doc.querySelector('[role="alert"]')).toBeNull();
      });
    }
  }

  it("berkas emas memuat variasi cukup (pengguna dibatasi cabang, periode kosong, seri omzet, batal > 50)", () => {
    const hasil = emas.kasus.flatMap((k) => Object.values(k.hasil));
    expect(hasil.length).toBeGreaterThanOrEqual(berkas ? 4 : 40);
    if (berkas) return;   // data hosted: bentuk saja
    expect(hasil.some((h) => Number(h.batal_jumlah) > BATAS_BATAL)).toBe(true);
    expect(hasil.some((h) => Number((h.pos as { trx: number }).trx) === 0 && Number((h.klinik as { trx: number }).trx) === 0)).toBe(true);
    expect(new Set(hasil.map((h) => JSON.stringify(h))).size).toBeGreaterThan(20);
    const cabang = hasil.flatMap((h) => (h.cabang as { kunci: string }[]).map((c) => c.kunci));
    expect(cabang).toContain("__unknown__");
  });
});

describe("halaman baru: kontrak", () => {
  const ok = () => emas.kasus[0].hasil[Object.keys(emas.kasus[0].hasil)[0]];

  it("tidak pernah membaca tabel sendiri (tidak ada from/range): hanya satu panggilan fungsi", async () => {
    const rpc = vi.fn(async () => ({ data: ok(), error: null }));
    holder.client = { rpc };   // tanpa from(): pembacaan tabel akan melempar
    await expect(html(PenjualanPage as unknown as Halaman, {})).resolves.toContain("Rekap Penjualan");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("tanggal filter yang bukan tanggal kalender dianggap tidak diisi (dan tidak sampai ke database)", async () => {
    const rpc = vi.fn(async () => ({ data: ok(), error: null }));
    holder.client = { rpc };
    const markup = await html(PenjualanPage as unknown as Halaman, { dari: "2026-02-30", sampai: "besok" });
    expect(rpc.mock.calls[0]).toEqual(["penjualan_ringkasan", { p_dari: null, p_sampai: null, p_hari_ini: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    expect(markup).not.toContain("Reset");
    expect(bacaTanggalFilter("2026-02-28")).toBe("2026-02-28");
    expect(bacaTanggalFilter(["2026-03-01", "x"])).toBe("2026-03-01");
    expect(bacaTanggalFilter("2026-13-01")).toBe("");
    expect(bacaTanggalFilter("+002026-03-01")).toBe("");
    expect(bacaTanggalFilter("2026-3-1")).toBe("");
    expect(bacaTanggalFilter(" 2026-03-01 ")).toBe("2026-03-01");
    expect(bacaTanggalFilter(undefined)).toBe("");
  });

  it("galat database: halaman tetap tampil (menu + pesan), tanpa angka palsu dan tanpa 'Belum ada data penjualan'", async () => {
    holder.client = { rpc: async () => ({ data: null, error: { message: "canceling statement due to statement timeout" } }) };
    const markup = await html(PenjualanPage as unknown as Halaman, {});
    expect(markup).toContain('data-menu="penjualan"');
    expect(markup).toContain("Rekap penjualan belum berhasil dimuat");
    expect(markup).toContain("statement timeout");
    expect(markup).not.toContain("Belum ada data penjualan.");
  });

  it("fungsi melempar (jaringan putus): sama, tidak ikut menjatuhkan halaman", async () => {
    holder.client = { rpc: async () => { throw new Error("fetch failed"); } };
    expect(await html(PenjualanPage as unknown as Halaman, {})).toContain("Rekap penjualan belum berhasil dimuat");
  });

  it("hasil tidak lengkap = galat (bukan nol diam-diam)", async () => {
    const rusak = { ...ok() } as Baris; delete rusak.kartu;
    holder.client = { rpc: async () => ({ data: rusak, error: null }) };
    expect(await html(PenjualanPage as unknown as Halaman, {})).toContain("Hasil rekap penjualan tidak lengkap (kartu)");
    expect(() => bacaPenjualanRingkasan(null)).toThrow();
    expect(() => bacaPenjualanRingkasan({ ...ok(), cabang: "x" })).toThrow(/cabang/);
    expect(() => bacaPenjualanRingkasan({ ...ok(), pos: { trx: "abc", omzet: 1 } })).toThrow(/pos\.trx/);
    expect(bacaPenjualanRingkasan({ ...ok(), pos: { trx: "3", omzet: "1500.50" } }).pos).toEqual({ trx: 3, omzet: 1500.5 });
  });

  it("satu pembatalan saja tetap tampil (tanpa catatan batas)", async () => {
    holder.client = { rpc: async () => ({ data: { ...ok(), batal_jumlah: 1, batal: [{ id: "s1", no_struk: "POS-1", void_reason: "salah input" }] }, error: null }) };
    const markup = await html(PenjualanPage as unknown as Halaman, {});
    expect(markup).toContain("Riwayat penjualan dibatalkan");
    expect(markup).toContain('href="/penjualan/s1"');
    expect(markup).toContain("salah input");
    expect(markup).not.toContain("Menampilkan");
  });

  it("tanpa pembatalan: tidak ada daftar batal", async () => {
    holder.client = { rpc: async () => ({ data: { ...ok(), batal_jumlah: 0, batal: [] }, error: null }) };
    expect(await html(PenjualanPage as unknown as Halaman, {})).not.toContain("Riwayat penjualan dibatalkan");
  });

  it("filter periode: tautan Reset dan teks periode tampil", async () => {
    holder.client = { rpc: async () => ({ data: ok(), error: null }) };
    const markup = await html(PenjualanPage as unknown as Halaman, { dari: "2026-02-01" });
    expect(markup).toContain("Reset");
    expect(markup).toContain("2026-02-01 s/d sekarang");
  });
});
