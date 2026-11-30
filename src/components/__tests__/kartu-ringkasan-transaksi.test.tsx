import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { KartuRingkasanTransaksi } from "../KartuRingkasanTransaksi";
import { bacaRingkasan } from "@/lib/ringkasan-transaksi";
import type { KartuRingkasan } from "@/lib/ringkasan-transaksi-server";

const CAB = "11111111-1111-4111-8111-111111111111";
const mentah = (ubah: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null,
  kanal: { POS: { trx: 6, omzet: 600000 }, Online: { trx: 2, omzet: 200000 }, Klinik: { trx: 8, omzet: 1_200_000 }, Grosir: { trx: 0, omzet: 0 } },
  trx: 16, omzet: 2_000_000, trx_berpemilik: 12, omzet_berpemilik: 1_800_000, trx_tanpa_pemilik: 4, omzet_tanpa_pemilik: 200000,
  pelanggan_unik: 6, pelanggan_baru: 2, pelanggan_lama: 4, kunjungan_klinik: 4, kunjungan_hewan: 8,
  top: [{ customer_id: "c1", nama: "Ibu Ani", trx: 5, omzet: 900000 }, { customer_id: "c2", nama: "Pak Budi", trx: 3, omzet: 450000 }],
  ...ubah,
});
const KOSONG = {
  kanal: { POS: { trx: 0, omzet: 0 }, Online: { trx: 0, omzet: 0 }, Klinik: { trx: 0, omzet: 0 }, Grosir: { trx: 0, omzet: 0 } },
  trx: 0, omzet: 0, trx_berpemilik: 0, omzet_berpemilik: 0, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0,
  pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0, kunjungan_klinik: 0, kunjungan_hewan: 0, top: [],
};

const kartu = (sekarang = mentah(), ubah: Partial<Extract<KartuRingkasan, { sekarang: unknown }>> = {}): KartuRingkasan => ({
  periode: "bulan-ini", cabang: "", cabangPilihan: [{ id: CAB, name: "Kamo Ciawi" }, { id: "22222222-2222-4222-8222-222222222222", name: "Kamo Cimanggu" }],
  utama: { dari: "2026-11-01", sampai: "2026-11-30", label: "Bulan ini" },
  pembanding: { dari: "2026-10-01", sampai: "2026-10-30", label: "bulan lalu tgl 1–30" },
  sekarang: bacaRingkasan(sekarang),
  sebelum: bacaRingkasan(mentah({ trx: 10, omzet: 1_000_000, pelanggan_unik: 5, kunjungan_klinik: 5, kanal: { POS: { trx: 4, omzet: 300000 }, Online: { trx: 1, omzet: 100000 }, Klinik: { trx: 5, omzet: 600000 }, Grosir: { trx: 0, omzet: 0 } } })),
  hariIni: bacaRingkasan(mentah({ trx: 3, omzet: 450000, pelanggan_unik: 2, kunjungan_klinik: 1 })),
  ...ubah,
});
const html = (d: KartuRingkasan, sudut = "keuangan") => renderToStaticMarkup(<KartuRingkasanTransaksi data={d} sudut={sudut} />);

describe("KartuRingkasanTransaksi", () => {
  it("peran tanpa hak (data null): tidak merender apa pun", () => {
    expect(html(null)).toBe("");
  });

  it("menampilkan angka dan setiap angka berlabel satuan: per invoice/struk, per pemilik, per kedatangan", () => {
    const h = html(kartu());
    expect(h).toContain("Ringkasan Transaksi &amp; Pelanggan");
    expect(h).toContain("Jumlah transaksi");
    expect(h).toContain("Rata-rata nilai transaksi");
    expect(h).toContain("Rp 125.000");                     // 2.000.000 ÷ 16
    expect(h).toContain("Pelanggan unik");
    expect(h).toContain("Rp 300.000");                     // 1.800.000 ÷ 6 pemilik
    expect(h).toContain("Pelanggan baru");
    expect(h).toContain("Pelanggan lama");
    expect(h).toContain("Kedatangan klinik");
    expect(h).toContain("dari 8 kunjungan hewan");
    for (const satuan of ["per invoice / struk", "per pemilik (bukan per hewan)", "per kedatangan (pemilik + cabang + hari)", "omzet ÷ jumlah transaksi", "omzet pemilik ÷ pelanggan unik", "invoice klinik ÷ kedatangan"]) {
      expect(h).toContain(satuan);
    }
    // tiap angka punya baris satuan
    expect((h.match(/data-angka=/g) ?? []).length).toBe((h.match(/data-satuan/g) ?? []).length);
  });

  it("pecahan per unit memakai nama kanal laporan dan rata-rata per kanal", () => {
    const h = html(kartu());
    expect(h).toContain("Kasir (POS)");
    expect(h).toContain("Klinik");
    expect(h).toContain("Grosir (Faktur Penjualan)");
    expect(h).toMatch(/data-unit="Klinik"[^>]*><td[^>]*>Klinik<\/td><td[^>]*>8<\/td><td[^>]*>Rp 1\.200\.000<\/td><td[^>]*>Rp 150\.000<\/td>/);
    expect(h).toMatch(/data-unit="Grosir"[^>]*>.*?—/); // kanal kosong: rata-rata "—"
  });

  it("selisih dibanding pembanding: naik hijau, dan nol pembanding = tanda hubung, bukan ∞", () => {
    const h = html(kartu());
    expect(h).toContain('data-selisih="naik"');
    expect(h).toContain("▲");
    const tanpa = html(kartu(mentah(), { sebelum: null }));
    expect(tanpa).not.toContain('data-selisih="naik"');
    expect(tanpa).toContain("Pembanding (bulan lalu tgl 1–30) belum dapat dibaca");
    expect(html(kartu(mentah(), { sebelum: bacaRingkasan(mentah(KOSONG)) }))).toContain('data-selisih="kosong"');
  });

  it("filter: periode dan cabang (form GET dengan sudut tersimpan), cabang terpilih tampil di subjudul", () => {
    const h = html(kartu(mentah(), { cabang: CAB }), "keuangan");
    expect(h).toContain('method="get"');
    expect(h).toContain('name="rp"');
    expect(h).toContain('name="rc"');
    expect(h).toContain('type="hidden" name="sudut" value="keuangan"');
    for (const label of ["Hari ini", "7 hari terakhir", "Bulan ini", "Bulan lalu", "Semua cabang", "Kamo Ciawi", "Kamo Cimanggu"]) expect(h).toContain(label);
    expect(h).toContain("Kamo Ciawi ·".replace(" ·", "")); // opsi ada
    expect(h).toMatch(/· Kamo Ciawi · selisih/);
    expect(html(kartu())).toMatch(/· Semua cabang · selisih/);
  });

  it("baris Hari ini ikut ditampilkan, dan 5 pelanggan teratas dengan satuan per pemilik", () => {
    const h = html(kartu());
    expect(h).toContain("data-hari-ini");
    expect(h).toContain("3 transaksi");
    expect(h).toContain("5 pelanggan teratas");
    expect(h).toContain("Ibu Ani");
    expect(h).toContain("Rp 900.000");
    expect(html(kartu(mentah(), { hariIni: null }))).not.toContain("data-hari-ini");
  });

  it("periode kosong: pesan kosong, tanpa NaN/Infinity/undefined", () => {
    const h = html(kartu(mentah(KOSONG), { sebelum: bacaRingkasan(mentah(KOSONG)), hariIni: bacaRingkasan(mentah(KOSONG)) }));
    expect(h).toContain("Belum ada transaksi pada periode dan cabang ini.");
    for (const buruk of ["NaN", "Infinity", "undefined", "null"]) expect(h).not.toContain(buruk);
  });

  it("transaksi ada tetapi nol pelanggan berkartu dan nol kedatangan: rata-rata per pelanggan/kedatangan '—', tidak membagi nol", () => {
    const h = html(kartu(mentah({
      trx_berpemilik: 0, omzet_berpemilik: 0, trx_tanpa_pemilik: 16, omzet_tanpa_pemilik: 2_000_000, pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0,
      kunjungan_klinik: 0, kunjungan_hewan: 0, top: [],
    })));
    for (const buruk of ["NaN", "Infinity", "undefined"]) expect(h).not.toContain(buruk);
    expect(h).toMatch(/Rata-rata belanja per pelanggan<\/div><div[^>]*><span[^>]*>—<\/span>/);
    expect(h).toMatch(/Rata-rata nilai per kedatangan<\/div><div[^>]*><span[^>]*>—<\/span>/);
    expect(h).toContain("Rp 125.000"); // per transaksi tetap ada
    expect(h).toContain("Belum ada pelanggan berkartu.");
  });

  it("transaksi tanpa pemilik dilaporkan terpisah dan tidak dihitung pelanggan", () => {
    const h = html(kartu());
    expect(h).toContain("Transaksi tanpa pemilik");
    expect(h).toContain("tidak dihitung pelanggan");
  });

  it("galat: kartu tetap berfilter dengan keterangan, role=alert", () => {
    const h = html({ galat: "Perhitungan terlalu lama. Coba periode yang lebih pendek atau pilih satu cabang.", periode: "bulan-ini", cabang: "", cabangPilihan: [] });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Perhitungan terlalu lama");
    expect(h).toContain('name="rp"');
  });

  it("catatan definisi menautkan laporan sumbernya", () => {
    const h = html(kartu());
    for (const href of ["/laporan/transaksi-cabang", "/laporan/pelanggan-harian", "/laporan/akuisisi"]) expect(h).toContain(`href="${href}"`);
    expect(h).toContain("dua hewan satu pemilik = dua transaksi");
  });
});
