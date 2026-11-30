// UJI SILANG: angka di kartu Dashboard (fungsi database dashboard_ringkasan_transaksi) == angka laporan yang sudah ada untuk periode/cabang yang sama.
//
// Berkas emas dibuat oleh scripts/test-dashboard-ringkasan-transaksi-postgres.py (--emas) di PostgreSQL sungguhan: baris mentah yang dibaca LEWAT RLS
// sebagai pengguna (struk, retur, invoice klinik, refund, faktur grosir, retur grosir, kunjungan) dan hasil fungsi untuk 9 filter x 2 pengguna.
// Di sini baris mentah yang sama dimasukkan ke klien tiruan dan dihitung oleh KODE LAPORAN ASLI: `tarikTransaksi` + `rekap`/`perKanal`
// (Transaksi per Cabang, Pelanggan per Hari), `tarikRiwayat` + `profilPelanggan` (Akuisisi), dan `hitungKedatangan` (rombongan).
// Satu definisi omzet / transaksi / pelanggan baru: bila laporan berubah dan fungsi database tidak, uji ini gagal.
// v2: satu-satunya selisih yang disengaja dengan laporan = akun tampungan CS KAMO PUSAT tidak dihitung pelanggan (laporan lama masih memuatnya).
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
const CS = "99516b73-4075-4a08-8a10-2c404fe71cac"; // CS KAMO PUSAT: akun tampungan (id sama dengan fungsi database)
const dekat = (a: unknown, b: number) => expect(Number(a)).toBeCloseTo(b, 2);

describe("kartu Dashboard == laporan yang sudah ada (berkas emas dari PostgreSQL sungguhan)", () => {
  beforeEach(() => createClient.mockReset());

  const kasus = Object.entries(emas.fungsi);
  it("berkas emas memuat variasi yang cukup (kanal, tanpa pemilik, baru & lama, rombongan, kosong)", () => {
    expect(kasus).toHaveLength(18);
    const h = kasus.map(([, k]) => k.hasil);
    expect(h.some((x) => Number(x.trx) === 0)).toBe(true);
    expect(h.some((x) => Number(x.trx_tanpa_pemilik) > 0)).toBe(true);
    expect(h.some((x) => Number(x.trx_tampungan) > 0)).toBe(true);
    expect(h.some((x) => Number(x.pelanggan_keduanya) > 0)).toBe(true);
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
      // v2: akun tampungan CS KAMO PUSAT dihitung seperti "tanpa pemilik" untuk semua hitungan PELANGGAN (tetapi tetap transaksi/omzet).
      // Laporan lama masih memuat CS KAMO PUSAT sebagai pelanggan: selisihnya diuji eksplisit di bawah.
      const jadiNull = <T extends { customerId: string | null }>(l: T[]) => l.map((t) => (t.customerId === CS ? { ...t, customerId: null } : t));
      const trxTanpaCS = jadiNull(trx);
      const rTanpaCS = rekap(trxTanpaCS);
      const csAda = trx.some((t) => t.customerId === CS);
      expect(Number(hasil.trx_tampungan)).toBe(trx.filter((t) => t.customerId === CS).length);
      dekat(hasil.omzet_tampungan, trx.filter((t) => t.customerId === CS).reduce((a, t) => a + t.omzet, 0));
      expect(Number(hasil.pelanggan_unik)).toBe(rTanpaCS.pelangganTerdaftar);
      expect(Number(hasil.pelanggan_unik)).toBe(r.pelangganTerdaftar - (csAda ? 1 : 0));   // laporan Pelanggan per Hari memuat CS: 1 lebih banyak
      expect(Number(hasil.trx_tanpa_pemilik)).toBe(r.trxTanpaAkun);                         // tanpa pemilik sama sekali = laporan
      expect(Number(hasil.trx_berpemilik)).toBe(rTanpaCS.trx - rTanpaCS.trxTanpaAkun);
      dekat(hasil.omzet_berpemilik, trxTanpaCS.filter((t) => t.customerId).reduce((a, t) => a + t.omzet, 0));
      dekat(hasil.omzet_tanpa_pemilik, trx.filter((t) => !t.customerId).reduce((a, t) => a + t.omzet, 0));
      // rekonsiliasi: omzet = pelanggan + tampungan + tanpa pemilik
      dekat(Number(hasil.omzet), Number(hasil.omzet_berpemilik) + Number(hasil.omzet_tampungan) + Number(hasil.omzet_tanpa_pemilik));
      expect(Number(hasil.trx)).toBe(Number(hasil.trx_berpemilik) + Number(hasil.trx_tampungan) + Number(hasil.trx_tanpa_pemilik));

      // Akuisisi: pelanggan baru = transaksi pertama (riwayat seluruh waktu sampai akhir periode) jatuh di dalam rentang.
      const { trx: riwayat } = await tarikRiwayat(sampai);
      const BAGIAN_KANAL = (k: Kanal) => (k === "Klinik" ? "Klinik" : "Petshop");
      const pertamaDari = (baris: { customerId: string | null; tanggal: string; cabang: string }[]) =>
        new Map(profilPelanggan(baris.filter((t) => t.customerId).map((t) => ({ customerId: t.customerId as string, tanggal: t.tanggal, cabang: t.cabang }))).map((p) => [p.customerId, p.pertama]));
      // riwayat per bagian: pembaca laporan yang sama (tarikTransaksi) dari awal waktu sampai akhir periode, yang membawa kanal tiap transaksi
      const { trx: riwayatKanal } = await tarikTransaksi("2000-01-01", sampai);
      const pertama = pertamaDari(riwayat);
      const pelanggan = [...new Set(trxTanpaCS.filter((t) => t.customerId).map((t) => t.customerId as string))];
      const baru = pelanggan.filter((c) => (pertama.get(c) ?? dari) >= dari).length;
      expect(Number(hasil.pelanggan_baru)).toBe(baru);
      expect(Number(hasil.pelanggan_lama)).toBe(pelanggan.length - baru);

      // Pecahan Petshop (POS + Online + Grosir) vs Klinik: transaksi, omzet, pelanggan unik, baru/lama per bagian (belum pernah di bagian itu), top 5.
      const bagianHasil = hasil.bagian as Record<string, Record<string, unknown>>;
      const pemilikBagian: Record<string, Set<string>> = { Petshop: new Set(), Klinik: new Set() };
      for (const b of ["Petshop", "Klinik"] as const) {
        const rows = trx.filter((t) => BAGIAN_KANAL(t.kanal as Kanal) === b);
        const rowsTanpaCS = jadiNull(rows);
        const h = bagianHasil[b];
        expect(Number(h.trx)).toBe(rows.length);
        dekat(h.omzet, rows.reduce((a, t) => a + t.omzet, 0));
        expect(Number(h.trx_tampungan)).toBe(rows.filter((t) => t.customerId === CS).length);
        expect(Number(h.trx_tanpa_pemilik)).toBe(rows.filter((t) => !t.customerId).length);
        expect(Number(h.trx_berpemilik)).toBe(rowsTanpaCS.filter((t) => t.customerId).length);
        dekat(h.omzet_berpemilik, rowsTanpaCS.filter((t) => t.customerId).reduce((a, t) => a + t.omzet, 0));
        const unik = [...new Set(rowsTanpaCS.filter((t) => t.customerId).map((t) => t.customerId as string))];
        unik.forEach((c) => pemilikBagian[b].add(c));
        expect(Number(h.pelanggan_unik)).toBe(unik.length);
        const pertamaBagian = pertamaDari(riwayatKanal.filter((t) => BAGIAN_KANAL(t.kanal as Kanal) === b));
        const baruB = unik.filter((c) => (pertamaBagian.get(c) ?? dari) >= dari).length;
        expect(Number(h.pelanggan_baru)).toBe(baruB);
        expect(Number(h.pelanggan_lama)).toBe(unik.length - baruB);
        const perB = new Map<string, { trx: number; omzet: number }>();
        for (const t of rowsTanpaCS) if (t.customerId) { const a = perB.get(t.customerId) ?? { trx: 0, omzet: 0 }; a.trx++; a.omzet += t.omzet; perB.set(t.customerId, a); }
        const topB = [...perB].sort((a, b2) => b2[1].omzet - a[1].omzet || (a[0] < b2[0] ? -1 : 1)).slice(0, 5);
        expect((h.top as { customer_id: string }[]).map((x) => x.customer_id)).toEqual(topB.map(([id]) => id));
      }
      // gabungan bukan penjumlahan: unik = gabungan dua himpunan; keduanya = irisan
      expect(Number(hasil.pelanggan_unik)).toBe(new Set([...pemilikBagian.Petshop, ...pemilikBagian.Klinik]).size);
      expect(Number(hasil.pelanggan_keduanya)).toBe([...pemilikBagian.Petshop].filter((c) => pemilikBagian.Klinik.has(c)).length);
      expect(Number(hasil.trx)).toBe(Number(bagianHasil.Petshop.trx) + Number(bagianHasil.Klinik.trx));

      // Rombongan: kedatangan = pemilik + cabang + hari WIB; kunjungan per hewan sebagai pembanding. Kunjungan CS dihitung satu per satu (seperti tanpa pemilik).
      const kunjungan = m.visits
        .map((v) => ({ customerId: v.customer_id === CS ? null : (v.customer_id as string | null), cabangId: v.branch_id as string | null, tanggal: tanggalWIB(String(v.created_at)) }))
        .filter((v) => v.tanggal >= dari && v.tanggal <= sampai && (!cab || v.cabangId === cab));
      expect(Number(hasil.kunjungan_klinik)).toBe(hitungKedatangan(kunjungan));
      expect(Number(hasil.kunjungan_hewan)).toBe(kunjungan.length);

      // 5 teratas: omzet per pemilik sungguhan (tanpa CS), urut omzet menurun lalu id.
      const per = new Map<string, { trx: number; omzet: number }>();
      for (const t of trxTanpaCS) if (t.customerId) { const a = per.get(t.customerId) ?? { trx: 0, omzet: 0 }; a.trx++; a.omzet += t.omzet; per.set(t.customerId, a); }
      const top = [...per].sort((a, b) => b[1].omzet - a[1].omzet || (a[0] < b[0] ? -1 : 1)).slice(0, 5);
      const dibTop = hasil.top as { customer_id: string; nama: string; trx: number; omzet: number }[];
      expect(dibTop.map((t) => t.customer_id)).toEqual(top.map(([id]) => id));
      expect(dibTop.map((t) => t.customer_id)).not.toContain(CS);
      expect(dibTop.map((t) => Number(t.trx))).toEqual(top.map(([, a]) => a.trx));
      dibTop.forEach((t, i) => { dekat(t.omzet, top[i][1].omzet); expect(t.nama).toBe(m.nama[t.customer_id]); });

      // Dan bentuknya lolos pembaca ketat yang dipakai Dashboard.
      expect(bacaRingkasan(hasil).trx).toBe(r.trx);
    });
  }
});
