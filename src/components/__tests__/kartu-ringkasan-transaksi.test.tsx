import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { KartuRingkasanTransaksi } from "../KartuRingkasanTransaksi";
import { bacaRingkasan } from "@/lib/ringkasan-transaksi";
import type { KartuRingkasan } from "@/lib/ringkasan-transaksi-server";
import { cakupanKosong, KANAL_NOL, KOSONG, mentah } from "@/lib/__tests__/fixtures/ringkasan-mentah";

const CAB = "11111111-1111-4111-8111-111111111111";

const SEBELUM = () => mentah({
  trx: 10, omzet: 1_000_000, pelanggan_unik: 5, kunjungan_klinik: 5,
  kanal: { POS: { trx: 4, omzet: 300000 }, Online: { trx: 1, omzet: 100000 }, Klinik: { trx: 5, omzet: 600000 }, Grosir: { trx: 0, omzet: 0 } },
  bagian: {
    Petshop: cakupanKosong({ trx: 5, omzet: 400000, trx_berpemilik: 5, omzet_berpemilik: 400000, pelanggan_unik: 3, pelanggan_baru: 1, pelanggan_lama: 2 }),
    Klinik: cakupanKosong({ trx: 5, omzet: 600000, trx_berpemilik: 5, omzet_berpemilik: 600000, pelanggan_unik: 3, pelanggan_baru: 1, pelanggan_lama: 2 }),
  },
});

const kartu = (sekarang: Record<string, unknown> = mentah(), ubah: Partial<Extract<KartuRingkasan, { sekarang: unknown }>> = {}): KartuRingkasan => ({
  periode: "bulan-ini", cabang: "", cabangPilihan: [{ id: CAB, name: "Kamo Ciawi" }, { id: "22222222-2222-4222-8222-222222222222", name: "Kamo Cimanggu" }],
  utama: { dari: "2026-11-01", sampai: "2026-11-30", label: "Bulan ini" },
  pembanding: { dari: "2026-10-01", sampai: "2026-10-30", label: "bulan lalu tgl 1–30" },
  sekarang: bacaRingkasan(sekarang),
  sebelum: bacaRingkasan(SEBELUM()),
  hariIni: bacaRingkasan(mentah({ trx: 3, omzet: 450000, pelanggan_unik: 2, kunjungan_klinik: 1 })),
  ...ubah,
});
const html = (d: KartuRingkasan, sudut = "keuangan") => renderToStaticMarkup(<KartuRingkasanTransaksi data={d} sudut={sudut} />);
const bagian = (h: string, nama: string) => {
  const mulai = h.indexOf(`data-bagian="${nama}"`);
  expect(mulai).toBeGreaterThan(-1);
  const akhir = h.indexOf("</section>", mulai);
  return h.slice(mulai, akhir);
};

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Nilai (teks tebal di kanan) dari baris angka pertama berlabel `label` dalam potongan HTML. */
const nilaiAngka = (h: string, label: string) => new RegExp(`data-angka="${esc(label)}"[^]*?font-weight:800">([^<]*)</span>`).exec(h)?.[1];
/** Seluruh baris angka berlabel `label` (sampai baris angka berikutnya). */
const barisAngka = (h: string, label: string) => {
  const mulai = h.indexOf(`data-angka="${label}"`);
  expect(mulai).toBeGreaterThan(-1);
  const akhir = h.indexOf("data-angka=", mulai + 10);
  return h.slice(mulai, akhir === -1 ? undefined : akhir);
};

describe("KartuRingkasanTransaksi", () => {
  it("peran tanpa hak (data null): tidak merender apa pun", () => {
    expect(html(null)).toBe("");
  });

  it("menampilkan angka bersatuan: per invoice/struk, per pemilik, per kedatangan", () => {
    const h = html(kartu());
    expect(h).toContain("Ringkasan Transaksi &amp; Pelanggan");
    for (const label of ["Jumlah transaksi", "Rata-rata nilai transaksi", "Pelanggan unik", "Pelanggan baru / lama", "Rata-rata belanja per pelanggan", "Rata-rata transaksi per pelanggan", "Kedatangan klinik", "Rata-rata nilai per kedatangan", "Invoice per kedatangan"]) {
      expect(h).toContain(label);
    }
    expect(h).toContain("Rp 127.778");                   // 2.300.000 ÷ 18 (semua transaksi)
    expect(h).toContain("Rp 300.000");                   // 1.800.000 ÷ 6 pemilik (tampungan tidak ikut)
    expect(h).toContain("dari 8 kunjungan hewan");
    for (const satuan of ["per invoice / struk", "per pemilik (bukan per hewan)", "per kedatangan (pemilik + cabang + hari)"]) expect(h).toContain(satuan);
    expect(h).toContain("Satuan: transaksi = invoice/struk · pelanggan = pemilik · kedatangan = pemilik + cabang + hari");
  });

  it("pecahan: panel Petshop dan Klinik sejajar, unit yang masuk Petshop ditulis jelas, plus Total gabungan", () => {
    const h = html(kartu());
    expect(h).toContain('data-bagian="Total gabungan"');
    expect(h.indexOf('data-bagian="Total gabungan"')).toBeLessThan(h.indexOf('data-bagian="Petshop"'));
    expect(h.indexOf('data-bagian="Petshop"')).toBeLessThan(h.indexOf('data-bagian="Klinik"'));
    expect(h).toContain("Kasir (POS) + Online + Grosir");
    expect(h).toContain("Invoice klinik (termasuk grooming klinik)");
    const p = bagian(h, "Petshop");
    expect(p).toContain("Rp 110.000");                    // 1.100.000 ÷ 10
    expect(p).toContain("Rp 175.000");                    // 700.000 ÷ 4 pemilik
    expect(p).toContain("1 / 3");                          // baru / lama Petshop
    expect(p).not.toContain("Kedatangan klinik");         // kedatangan hanya di Klinik
    const k = bagian(h, "Klinik");
    expect(k).toContain("Rp 150.000");                    // 1.200.000 ÷ 8
    expect(k).toContain("1 / 2");
    expect(k).toContain("Kedatangan klinik");
    expect(k).toContain("per kedatangan (pemilik + cabang + hari)");
    // tiga kolom (total, Petshop, Klinik) dalam satu grid dengan tinggi sama
    const grid = h.slice(h.indexOf("data-kolom-bagian"), h.indexOf('data-bagian="Total gabungan"'));
    expect(grid).toContain("align-items:stretch");
  });

  it("total gabungan: pelanggan unik bukan penjumlahan, menyebut yang belanja di keduanya", () => {
    const t = bagian(html(kartu()), "Total gabungan");
    expect(t).toContain("1 di antaranya belanja di keduanya");
    expect(nilaiAngka(t, "Pelanggan unik")).toBe("6");   // bukan 4 + 3 = 7
  });

  it("akun tampungan: dilaporkan di 'tanpa pemilik / akun tampungan' dan omzet cocok = pelanggan + tampungan", () => {
    const h = html(kartu());
    expect(h).toContain("Transaksi tanpa pemilik / akun tampungan");
    expect(h).toContain("CS KAMO PUSAT dan struk tanpa pemilik, tidak dihitung pelanggan");
    const baris = barisAngka(bagian(h, "Total gabungan"), "Transaksi tanpa pemilik / akun tampungan");
    expect(nilaiAngka(baris, "Transaksi tanpa pemilik / akun tampungan")).toBe("6");
    expect(baris).toContain("Rp 500.000 · 2 tampungan + 4 tanpa pemilik");
    expect(h).toContain("Omzet Rp 2.300.000 = pelanggan Rp 1.800.000 + tampungan/tanpa pemilik Rp 500.000");
  });

  it("CS KAMO PUSAT tidak ada di 5 teratas dan tidak menaikkan hitungan pelanggan (data dari fungsi sudah tanpa dia)", () => {
    const h = html(kartu());
    expect(h).not.toMatch(/data-top-pelanggan[^]*CS KAMO PUSAT ·/);   // tidak ada baris 'CS KAMO PUSAT · N transaksi'
    expect(h).toContain("Ibu Ani");
    expect(h).toContain("Pak Budi");
    expect(h).toContain("Semua bagian, tanpa CS KAMO PUSAT dan transaksi tanpa pemilik.");
  });

  it("tiga daftar 5 teratas: Petshop, Klinik, semua", () => {
    const h = html(kartu());
    expect((h.match(/data-top-pelanggan/g) ?? []).length).toBe(3);
    expect(bagian(h, "Petshop")).toContain("Pak Budi");
    expect(bagian(h, "Petshop")).not.toContain("Ibu Ani");
    expect(bagian(h, "Klinik")).toContain("Ibu Ani");
  });

  it("per unit: tabel tetap ada dengan nama kanal laporan, rata-rata per kanal, dan bagiannya", () => {
    const h = html(kartu());
    expect(h).toMatch(/<div data-per-unit="true">/);   // tabel per unit ada dan tidak disembunyikan
    expect(h).toContain("Kasir (POS)");
    expect(h).toContain("Grosir (Faktur Penjualan)");
    expect(h).toMatch(/data-unit="Klinik"[^>]*><td[^>]*>Klinik<\/td><td[^>]*>8<\/td><td[^>]*>Rp 1\.200\.000<\/td><td[^>]*>Rp 150\.000<\/td>/);
    expect(h).toMatch(/data-unit="POS"[^>]*><td[^>]*>Kasir \(POS\)<\/td><td[^>]*>8<\/td>/);
    expect(h).toMatch(/data-unit="Grosir"[^>]*>.*?—/);   // kanal kosong: rata-rata "—" (hanya di tabel per unit, sel angka tunggal)
  });

  it("selisih ▲▼ muncul bila ada pembanding yang berarti", () => {
    const h = html(kartu());
    expect(h).toContain('data-selisih="naik"');
    expect(h).toContain("▲");
    expect(h).toContain("selisih ▲▼ dibanding bulan lalu tgl 1–30");
  });

  it("tanpa pembanding yang berarti (kosong/nol/tak terbaca): tidak ada placeholder '—' dan tidak ada tanda selisih sama sekali", () => {
    const kosongSebelum = html(kartu(mentah(), { sebelum: bacaRingkasan(mentah(KOSONG)) }));
    const tanpaData = html(kartu(mentah(), { sebelum: null }));
    for (const h of [kosongSebelum, tanpaData]) {
      expect(h).not.toContain("data-selisih");
      expect(h).not.toContain("▲");
      expect(h).not.toContain("▼");
      expect(h).not.toContain('data-selisih="kosong"');
      expect(h).not.toContain("selisih ▲▼");
      // tidak ada angka yang nilainya hanya "—" kecuali rata-rata yang memang tak terhitung; di fixture ini semua terhitung
      expect(h).not.toMatch(/<span[^>]*>—<\/span>/);
    }
    expect(tanpaData).toContain("Pembanding (bulan lalu tgl 1–30) belum dapat dibaca");
    expect(kosongSebelum).not.toContain("belum dapat dibaca");
  });

  it("selisih nol pembanding per angka: angka itu tanpa selisih, angka lain tetap", () => {
    const h = html(kartu(mentah(), { sebelum: bacaRingkasan({ ...SEBELUM(), pelanggan_unik: 0 }) }));
    const t = bagian(h, "Total gabungan");
    expect(barisAngka(t, "Jumlah transaksi")).toContain("data-selisih");
    expect(barisAngka(t, "Pelanggan unik")).not.toContain("data-selisih");
  });

  it("filter: periode dan cabang (form GET dengan sudut tersimpan), cabang terpilih tampil di subjudul", () => {
    const h = html(kartu(mentah(), { cabang: CAB }), "keuangan");
    expect(h).toContain('method="get"');
    expect(h).toContain('name="rp"');
    expect(h).toContain('name="rc"');
    expect(h).toContain('type="hidden" name="sudut" value="keuangan"');
    for (const label of ["Hari ini", "7 hari terakhir", "Bulan ini", "Bulan lalu", "Semua cabang", "Kamo Ciawi", "Kamo Cimanggu"]) expect(h).toContain(label);
    expect(h).toMatch(/· Kamo Ciawi · selisih/);
    expect(html(kartu())).toMatch(/· Semua cabang · selisih/);
  });

  it("baris Hari ini satu baris (satu elemen) dengan pecahan pelanggan Petshop · Klinik", () => {
    const h = html(kartu());
    expect(h).toContain("data-hari-ini");
    expect((h.match(/data-hari-ini/g) ?? []).length).toBe(1);
    expect(h).toContain("3 transaksi");
    expect(h).toMatch(/2 pelanggan \(pemilik; Petshop 4 · Klinik 3\)/);
    expect(html(kartu(mentah(), { hariIni: null }))).not.toContain("data-hari-ini");
  });

  it("periode kosong: pesan kosong, tanpa NaN/Infinity/undefined", () => {
    const h = html(kartu(mentah(KOSONG), { sebelum: bacaRingkasan(mentah(KOSONG)), hariIni: bacaRingkasan(mentah(KOSONG)) }));
    expect(h).toContain("Belum ada transaksi pada periode dan cabang ini.");
    for (const buruk of ["NaN", "Infinity", "undefined", "null"]) expect(h).not.toContain(buruk);
  });

  it("transaksi ada tetapi nol pelanggan berkartu dan nol kedatangan: rata-rata per pelanggan/kedatangan '—', tidak membagi nol", () => {
    const h = html(kartu(mentah({
      trx_berpemilik: 0, omzet_berpemilik: 0, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 18, omzet_tanpa_pemilik: 2_300_000,
      pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0, pelanggan_keduanya: 0, kunjungan_klinik: 0, kunjungan_hewan: 0, top: [],
      bagian: { Petshop: cakupanKosong({ trx: 10, omzet: 1_100_000, trx_tanpa_pemilik: 10, omzet_tanpa_pemilik: 1_100_000 }), Klinik: cakupanKosong({ trx: 8, omzet: 1_200_000, trx_tanpa_pemilik: 8, omzet_tanpa_pemilik: 1_200_000 }) },
    })));
    for (const buruk of ["NaN", "Infinity", "undefined"]) expect(h).not.toContain(buruk);
    expect(nilaiAngka(h, "Rata-rata belanja per pelanggan")).toBe("—");
    expect(nilaiAngka(h, "Rata-rata nilai per kedatangan")).toBe("—");
    expect(h).toContain("Rp 127.778");
    expect(h).toContain("Belum ada pelanggan berkartu.");
  });

  it("bagian kosong sendiri (Klinik tanpa transaksi): Petshop tetap tampil, Klinik '—' tanpa NaN", () => {
    const h = html(kartu(mentah({
      trx: 10, omzet: 1_100_000, kanal: { ...KANAL_NOL, POS: { trx: 10, omzet: 1_100_000 } }, kunjungan_klinik: 0, kunjungan_hewan: 0, pelanggan_keduanya: 0,
      bagian: { Petshop: mentah().bagian.Petshop, Klinik: cakupanKosong() },
    })));
    for (const buruk of ["NaN", "Infinity", "undefined"]) expect(h).not.toContain(buruk);
    expect(bagian(h, "Petshop")).toContain("Rp 110.000");
    expect(bagian(h, "Klinik")).toContain("Belum ada pelanggan berkartu di Klinik.");
  });

  it("galat: kartu tetap berfilter dengan keterangan, role=alert", () => {
    const h = html({ galat: "Perhitungan terlalu lama. Coba periode yang lebih pendek atau pilih satu cabang.", periode: "bulan-ini", cabang: "", cabangPilihan: [] });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Perhitungan terlalu lama");
    expect(h).toContain('name="rp"');
  });

  it("definisi panjang ada di <details> yang tertutup (tanpa atribut open), berisi tautan laporan sumber dan aturan tampungan", () => {
    const h = html(kartu());
    expect(h).toMatch(/<details data-definisi[^>]*>\s*<summary[^>]*>Definisi<\/summary>/);
    expect(h).not.toMatch(/<details[^>]*\sopen/);
    const d = h.slice(h.indexOf("<details data-definisi"));
    for (const href of ["/laporan/transaksi-cabang", "/laporan/pelanggan-harian", "/laporan/akuisisi"]) expect(d).toContain(`href="${href}"`);
    expect(d).toContain("dua hewan satu pemilik = dua transaksi");
    expect(d).toContain("Petshop = Kasir (POS) + Online + faktur Grosir");
    expect(d).toContain("pemilik yang belanja di keduanya dihitung satu");
    expect(d).toContain("laporan di atas, yang masih memuat CS KAMO PUSAT");
    // di luar <details> tidak ada paragraf definisi panjang
    expect(h.slice(0, h.indexOf("<details data-definisi"))).not.toContain("Definisi sama dengan laporan");
  });

  it("aksesibel: panel punya nama (aria-label), filter berlabel", () => {
    const h = html(kartu());
    for (const n of ["Total gabungan Petshop dan Klinik", "Petshop", "Klinik"]) expect(h).toContain(`aria-label="${n}"`);
    expect(h).toContain('for="rp-periode"');
    expect(h).toContain('for="rp-cabang"');
  });
});
