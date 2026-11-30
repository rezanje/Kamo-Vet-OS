// UJI SILANG: angka di kartu Dashboard (fungsi database dashboard_ringkasan_transaksi) == angka laporan yang sudah ada untuk periode/cabang yang sama.
//
// Berkas emas dibuat oleh scripts/test-dashboard-ringkasan-transaksi-postgres.py (--emas) di PostgreSQL sungguhan: baris mentah yang dibaca LEWAT RLS
// sebagai pengguna (struk, retur, invoice klinik, refund, faktur grosir, retur grosir, kunjungan) dan hasil fungsi untuk 9 filter x 2 pengguna.
// Di sini baris mentah yang sama dimasukkan ke klien tiruan dan dihitung oleh KODE LAPORAN ASLI: `tarikTransaksi` + `rekap`/`perKanal`
// (Transaksi per Cabang, Pelanggan per Hari), `tarikRiwayat` + `profilPelanggan` (Akuisisi), dan `hitungKedatangan` (rombongan).
// Satu definisi omzet / transaksi / pelanggan baru: bila laporan berubah dan fungsi database tidak, uji ini gagal.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("../supabase/server", () => ({ createClient }));

import { tarikRiwayat, tarikTransaksi } from "../laporan-transaksi-server";
import { perKanal, rekap, type Kanal } from "../laporan-transaksi";
import { profilPelanggan } from "../retensi";
import { hitungKedatangan, bacaRingkasan } from "../ringkasan-transaksi";
import { tanggalWIB } from "../tanggal";

type Baris = Record<string, unknown>;
type Mentah = {
  sales: Baris[]; returns: Baris[]; invoices: Baris[]; refunds: Baris[]; grosir: Baris[]; grosir_retur: Baris[]; visits: Baris[]; nama: Record<string, string>;
};
type Emas = { mentah: Record<string, Mentah>; fungsi: Record<string, { filter: [string, string, string | null]; hasil: Record<string, unknown> }> };

const emas: Emas = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/dashboard-ringkasan-emas.json.gz", import.meta.url))).toString());

const nilai = (v: unknown) => (typeof v === "string" && v.includes("T") ? Date.parse(v) : v);

/** Klien PostgREST tiruan di atas baris mentah: gte/lte/is/eq/in/order/range dan hitungan pasti, seperti yang dipakai pembaca laporan. */
function klien(m: Mentah) {
  const cabang = (id: unknown) => ({ name: String(id ?? "—") });
  const tabel: Record<string, Baris[]> = {
    sales: m.sales.map((s) => ({ ...s, branches: cabang(s.branch_id) })),
    invoices: m.invoices.map((i) => ({ id: i.id, total: i.total, created_at: i.created_at, voided_at: null, visits: { customer_id: i.customer_id, branch_id: i.branch_id, branches: cabang(i.branch_id) } })),
    sales_invoices: m.grosir.map((g) => ({ ...g, branches: cabang(g.branch_id), sales_invoice_items: [] })),
    sales_returns: m.returns.map((r, i) => ({ id: `r${i}`, ...r, voided_at: null })),
    clinic_refunds: m.refunds.map((r, i) => ({ id: `f${i}`, ...r })),
    wholesale_returns: m.grosir_retur.map((r, i) => ({ id: `w${i}`, ...r, status: "posted" })),
    branches: [], sale_items: [], invoice_items: [],
  };
  return {
    from(nama: string) {
      const saring: ((b: Baris) => boolean)[] = [];
      const q = {
        select: () => q,
        gte: (k: string, v: unknown) => (saring.push((b) => (nilai(b[k]) as number) >= (nilai(v) as number)), q),
        lte: (k: string, v: unknown) => (saring.push((b) => (nilai(b[k]) as number) <= (nilai(v) as number)), q),
        is: (k: string, v: unknown) => (saring.push((b) => (b[k] ?? null) === v), q),
        eq: (k: string, v: unknown) => (saring.push((b) => b[k] === v), q),
        in: (k: string, v: unknown[]) => (saring.push((b) => v.includes(b[k])), q),
        order: () => q,
        range: async (dari: number, ke: number) => {
          const semua = (tabel[nama] ?? []).filter((b) => saring.every((f) => f(b))).sort((a, b) => String(a.id).localeCompare(String(b.id)));
          return { data: semua.slice(dari, ke + 1), error: null, count: semua.length };
        },
      };
      return q;
    },
  };
}

const KANAL: Kanal[] = ["POS", "Online", "Klinik", "Grosir"];
const dekat = (a: unknown, b: number) => expect(Number(a)).toBeCloseTo(b, 2);

describe("kartu Dashboard == laporan yang sudah ada (berkas emas dari PostgreSQL sungguhan)", () => {
  beforeEach(() => createClient.mockReset());

  const kasus = Object.entries(emas.fungsi);
  it("berkas emas memuat variasi yang cukup (kanal, tanpa pemilik, baru & lama, rombongan, kosong)", () => {
    expect(kasus).toHaveLength(18);
    const h = kasus.map(([, k]) => k.hasil);
    expect(h.some((x) => Number(x.trx) === 0)).toBe(true);
    expect(h.some((x) => Number(x.trx_tanpa_pemilik) > 0)).toBe(true);
    expect(h.some((x) => Number(x.pelanggan_baru) > 0 && Number(x.pelanggan_lama) > 0)).toBe(true);
    expect(h.some((x) => Number(x.kunjungan_klinik) < Number(x.kunjungan_hewan))).toBe(true);
    for (const kn of KANAL) expect(h.some((x) => Number((x.kanal as Record<string, { trx: number }>)[kn].trx) > 0)).toBe(true);
  });

  for (const [kunci, { filter: [dari, sampai, cab], hasil }] of kasus) {
    it(`${kunci} ${dari}..${sampai} cabang=${cab ? cab.slice(0, 2) : "semua"}`, async () => {
      const m = emas.mentah[kunci.split("|").slice(0, 2).join("|")];
      const k = klien(m);
      createClient.mockResolvedValue(k);

      // Transaksi per Cabang / Pelanggan per Hari: kode laporan asli.
      const { trx: semua } = await tarikTransaksi(dari, sampai);
      const trx = cab ? semua.filter((t) => t.cabangId === cab) : semua;
      const r = rekap(trx);
      expect(Number(hasil.trx)).toBe(r.trx);
      dekat(hasil.omzet, r.omzet);
      const hitungKanal = perKanal(trx);
      for (const kn of KANAL) {
        const dib = (hasil.kanal as Record<string, { trx: number; omzet: number }>)[kn];
        expect(Number(dib.trx)).toBe(hitungKanal[kn]);
        dekat(dib.omzet, trx.filter((t) => t.kanal === kn).reduce((a, t) => a + t.omzet, 0));
      }
      // Pelanggan = pemilik unik (rekap.pelangganTerdaftar); dokumen tanpa pemilik terpisah (rekap.trxTanpaAkun) — bukan pelanggan.
      expect(Number(hasil.pelanggan_unik)).toBe(r.pelangganTerdaftar);
      expect(Number(hasil.trx_tanpa_pemilik)).toBe(r.trxTanpaAkun);
      expect(Number(hasil.trx_berpemilik)).toBe(r.trx - r.trxTanpaAkun);
      dekat(hasil.omzet_berpemilik, trx.filter((t) => t.customerId).reduce((a, t) => a + t.omzet, 0));
      dekat(hasil.omzet_tanpa_pemilik, trx.filter((t) => !t.customerId).reduce((a, t) => a + t.omzet, 0));

      // Akuisisi: pelanggan baru = transaksi pertama (riwayat seluruh waktu sampai akhir periode) jatuh di dalam rentang.
      const { trx: riwayat } = await tarikRiwayat(sampai);
      const pertama = new Map(profilPelanggan(riwayat.filter((t) => t.customerId).map((t) => ({ customerId: t.customerId as string, tanggal: t.tanggal, cabang: t.cabang }))).map((p) => [p.customerId, p.pertama]));
      const pelanggan = [...new Set(trx.filter((t) => t.customerId).map((t) => t.customerId as string))];
      const baru = pelanggan.filter((c) => (pertama.get(c) ?? dari) >= dari).length;
      expect(Number(hasil.pelanggan_baru)).toBe(baru);
      expect(Number(hasil.pelanggan_lama)).toBe(pelanggan.length - baru);

      // Rombongan: kedatangan = pemilik + cabang + hari WIB; kunjungan per hewan sebagai pembanding.
      const kunjungan = m.visits
        .map((v) => ({ customerId: v.customer_id as string | null, cabangId: v.branch_id as string | null, tanggal: tanggalWIB(String(v.created_at)) }))
        .filter((v) => v.tanggal >= dari && v.tanggal <= sampai && (!cab || v.cabangId === cab));
      expect(Number(hasil.kunjungan_klinik)).toBe(hitungKedatangan(kunjungan));
      expect(Number(hasil.kunjungan_hewan)).toBe(kunjungan.length);

      // 5 teratas: omzet per pemilik yang sama, urut omzet menurun lalu id.
      const per = new Map<string, { trx: number; omzet: number }>();
      for (const t of trx) if (t.customerId) { const a = per.get(t.customerId) ?? { trx: 0, omzet: 0 }; a.trx++; a.omzet += t.omzet; per.set(t.customerId, a); }
      const top = [...per].sort((a, b) => b[1].omzet - a[1].omzet || (a[0] < b[0] ? -1 : 1)).slice(0, 5);
      const dibTop = hasil.top as { customer_id: string; nama: string; trx: number; omzet: number }[];
      expect(dibTop.map((t) => t.customer_id)).toEqual(top.map(([id]) => id));
      expect(dibTop.map((t) => Number(t.trx))).toEqual(top.map(([, a]) => a.trx));
      dibTop.forEach((t, i) => { dekat(t.omzet, top[i][1].omzet); expect(t.nama).toBe(m.nama[t.customer_id]); });

      // Dan bentuknya lolos pembaca ketat yang dipakai Dashboard.
      expect(bacaRingkasan(hasil).trx).toBe(r.trx);
    });
  }
});
