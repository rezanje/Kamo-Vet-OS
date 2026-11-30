import { describe, expect, it } from "vitest";
import {
  BAGIAN_SEMUA, UNIT_BAGIAN, bacaPeriode, bacaRingkasan, bagi, bolehLihatRingkasan, hitungKedatangan, PERIODE_BAWAAN, RingkasanTidakLengkap, selisihPersen, susunPeriode, turunan,
} from "../ringkasan-transaksi";

import { cakupanKosong, KANAL_NOL, KOSONG, mentah } from "./fixtures/ringkasan-mentah";

describe("peran yang melihat ringkasan", () => {
  it("hanya peran yang sudah melihat omzet di Dashboard", () => {
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE", "owner"]) expect(bolehLihatRingkasan(r)).toBe(true);
    for (const r of ["STAFF", "DOCTOR", "ADMIN_ONLINE", "", null, undefined]) expect(bolehLihatRingkasan(r)).toBe(false);
  });
});

describe("periode", () => {
  it("bawaan bulan ini; nilai asing jatuh ke bawaan", () => {
    expect(PERIODE_BAWAAN).toBe("bulan-ini");
    expect(bacaPeriode(undefined)).toBe("bulan-ini");
    expect(bacaPeriode("ngawur")).toBe("bulan-ini");
    expect(bacaPeriode(["bulan-lalu", "x"])).toBe("bulan-lalu");
    expect(bacaPeriode("HARI-INI")).toBe("hari-ini");
  });
  it("bulan ini dibanding bulan lalu pada tanggal yang sama", () => {
    expect(susunPeriode("bulan-ini", "2026-11-30")).toEqual({
      utama: { dari: "2026-11-01", sampai: "2026-11-30", label: "Bulan ini" },
      pembanding: { dari: "2026-10-01", sampai: "2026-10-30", label: "bulan lalu tgl 1–30" },
    });
  });
  it("bulan lalu yang lebih pendek memotong pembanding (31 Mar vs Feb 2026)", () => {
    const p = susunPeriode("bulan-ini", "2026-03-31");
    expect(p.pembanding).toMatchObject({ dari: "2026-02-01", sampai: "2026-02-28" });
  });
  it("Januari: bulan lalu = Desember tahun sebelumnya", () => {
    expect(susunPeriode("bulan-ini", "2026-01-15").pembanding).toMatchObject({ dari: "2025-12-01", sampai: "2025-12-15" });
    expect(susunPeriode("bulan-lalu", "2026-01-15")).toMatchObject({
      utama: { dari: "2025-12-01", sampai: "2025-12-31" }, pembanding: { dari: "2025-11-01", sampai: "2025-11-30" },
    });
  });
  it("tahun kabisat: 29 Feb", () => {
    expect(susunPeriode("bulan-ini", "2028-03-31").pembanding).toMatchObject({ dari: "2028-02-01", sampai: "2028-02-29" });
  });
  it("hari ini vs kemarin dan 7 hari vs 7 hari sebelumnya", () => {
    expect(susunPeriode("hari-ini", "2026-03-01")).toMatchObject({ utama: { dari: "2026-03-01", sampai: "2026-03-01" }, pembanding: { dari: "2026-02-28", sampai: "2026-02-28" } });
    expect(susunPeriode("7-hari", "2026-11-30")).toMatchObject({ utama: { dari: "2026-11-24", sampai: "2026-11-30" }, pembanding: { dari: "2026-11-17", sampai: "2026-11-23" } });
  });
});

describe("bacaRingkasan (ketat)", () => {
  it("membaca angka dan menamai satuan", () => {
    const r = bacaRingkasan(mentah());
    expect(r).toMatchObject({ trx: 18, omzet: 2_300_000, trxTampungan: 2, omzetTampungan: 300000, pelangganUnik: 6, pelangganBaru: 2, pelangganKeduanya: 1, kunjunganKlinik: 4, kunjunganHewan: 8 });
    expect(r.bagian.Petshop).toMatchObject({ trx: 10, omzet: 1_100_000, pelangganUnik: 4, pelangganBaru: 1, pelangganLama: 3 });
    expect(r.bagian.Klinik).toMatchObject({ trx: 8, omzet: 1_200_000, pelangganUnik: 3, pelangganBaru: 1, pelangganLama: 2 });
    expect(r.bagian.Petshop.top[0].nama).toBe("Pak Budi");
    expect(r.kanal.Klinik).toEqual({ trx: 8, omzet: 1_200_000 });
    expect(r.top[0]).toEqual({ customerId: "c1", nama: "Ibu Ani", trx: 5, omzet: 900000 });
  });
  it("angka numerik berbentuk teks dari numeric database tetap terbaca", () => {
    expect(bacaRingkasan(mentah({ omzet: "2000000.50" })).omzet).toBe(2000000.5);
  });
  it("angka hilang, NaN, atau bentuk salah = galat, bukan nol diam-diam", () => {
    expect(() => bacaRingkasan(null)).toThrow(RingkasanTidakLengkap);
    expect(() => bacaRingkasan({})).toThrow(RingkasanTidakLengkap);
    expect(() => bacaRingkasan(mentah({ omzet: null }))).toThrow(/omzet/);
    expect(() => bacaRingkasan(mentah({ pelanggan_unik: "abc" }))).toThrow(/pelanggan/);
    expect(() => bacaRingkasan(mentah({ kunjungan_klinik: undefined }))).toThrow(/kunjungan klinik/);
    expect(() => bacaRingkasan(mentah({ kanal: { POS: { trx: 1, omzet: 1 } } }))).toThrow(/Online/);
    expect(() => bacaRingkasan(mentah({ top: null }))).toThrow(RingkasanTidakLengkap);
    expect(() => bacaRingkasan(mentah({ bagian: undefined }))).toThrow(/Petshop\/Klinik/);
    expect(() => bacaRingkasan(mentah({ bagian: { Petshop: cakupanKosong() } }))).toThrow(/Klinik/);
    expect(() => bacaRingkasan(mentah({ pelanggan_keduanya: undefined }))).toThrow(/keduanya/);
    expect(() => bacaRingkasan(mentah({ trx_tampungan: null }))).toThrow(/tampungan/);
    expect(() => bacaRingkasan(mentah({ bagian: { Petshop: cakupanKosong(), Klinik: cakupanKosong({ pelanggan_unik: "x" }) } }))).toThrow(/Klinik pelanggan/);
  });
  it("nama pelanggan teratas kosong diganti (tanpa nama)", () => {
    expect(bacaRingkasan(mentah({ top: [{ customer_id: "c9", nama: null, trx: 1, omzet: 5 }] })).top[0].nama).toBe("(tanpa nama)");
  });
});

describe("angka turunan: tidak pernah NaN/Infinity", () => {
  it("rata-rata dan per pelanggan/kedatangan dihitung dari satuan yang benar", () => {
    const t = turunan(bacaRingkasan(mentah()));
    expect(t.rataPerTrx).toBeCloseTo(2_300_000 / 18);       // omzet ÷ semua transaksi (tampungan & tanpa pemilik ikut)
    expect(t.rataPerTrxKanal.Klinik).toBe(150000);           // 1.200.000 ÷ 8 invoice
    expect(t.rataPerTrxKanal.Grosir).toBeNull();             // kanal kosong
    expect(t.rataBelanjaPerPelanggan).toBe(300000);          // 1.800.000 (berpemilik) ÷ 6 pemilik, bukan ÷ 16 transaksi
    expect(t.rataTrxPerPelanggan).toBe(2);                   // 12 transaksi berpemilik ÷ 6 pemilik
    expect(t.porsiBaru).toBeCloseTo(1 / 3);
    expect(t.tagihanPerKedatangan).toBe(2);                  // 8 invoice klinik ÷ 4 kedatangan (bukan 8 ÷ 8 hewan)
    expect(t.nilaiPerKedatangan).toBe(300000);               // 1.200.000 ÷ 4
  });
  it("periode kosong: semua turunan null", () => {
    const kosong = bacaRingkasan(mentah(KOSONG));
    const t = turunan(kosong);
    expect(Object.values(t).filter((v) => typeof v === "number")).toEqual([]);
    for (const b of BAGIAN_SEMUA) expect(Object.values(t.bagian[b]).filter((v) => typeof v === "number")).toEqual([]);
    expect(t.tampungan).toEqual({ trx: 0, omzet: 0 });
    expect(t.rataPerTrx).toBeNull();
    expect(t.rataBelanjaPerPelanggan).toBeNull();
    expect(t.tagihanPerKedatangan).toBeNull();
  });
  it("nol pelanggan berkartu tetapi ada transaksi (semua struk umum): rata-rata per pelanggan null, per transaksi tetap ada", () => {
    const t = turunan(bacaRingkasan(mentah({ trx_berpemilik: 0, omzet_berpemilik: 0, pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0 })));
    expect(t.rataBelanjaPerPelanggan).toBeNull();
    expect(t.rataTrxPerPelanggan).toBeNull();
    expect(t.porsiBaru).toBeNull();
    expect(t.rataPerTrx).toBeCloseTo(2_300_000 / 18);
  });
  it("ada invoice klinik tetapi nol kedatangan: tidak dibagi nol", () => {
    const t = turunan(bacaRingkasan(mentah({ kunjungan_klinik: 0, kunjungan_hewan: 0 })));
    expect(t.tagihanPerKedatangan).toBeNull();
    expect(t.nilaiPerKedatangan).toBeNull();
  });
  it("bagi menolak pembagi nol/negatif/NaN", () => {
    expect(bagi(10, 0)).toBeNull();
    expect(bagi(10, -1)).toBeNull();
    expect(bagi(Number.NaN, 5)).toBeNull();
    expect(bagi(10, 4)).toBe(2.5);
  });
});

describe("selisih persen", () => {
  it("naik, turun, dan pembanding kosong/nol", () => {
    expect(selisihPersen(150, 100)).toBe(50);
    expect(selisihPersen(50, 100)).toBe(-50);
    expect(selisihPersen(5, 0)).toBeNull();
    expect(selisihPersen(null, 100)).toBeNull();
    expect(selisihPersen(100, null)).toBeNull();
  });
});

describe("hitungKedatangan (definisi rombongan)", () => {
  const v = (customerId: string | null, cabangId: string | null, tanggal: string) => ({ customerId, cabangId, tanggal });
  it("tiga hewan satu pemilik satu cabang satu hari = 1; cabang atau hari berbeda = terpisah; tanpa pemilik satu per satu", () => {
    expect(hitungKedatangan([v("a", "x", "2026-03-10"), v("a", "x", "2026-03-10"), v("a", "x", "2026-03-10")])).toBe(1);
    expect(hitungKedatangan([v("a", "x", "2026-03-10"), v("a", "y", "2026-03-10")])).toBe(2);
    expect(hitungKedatangan([v("a", "x", "2026-03-10"), v("a", "x", "2026-03-11")])).toBe(2);
    expect(hitungKedatangan([v(null, "x", "2026-03-10"), v(null, "x", "2026-03-10")])).toBe(2);
    expect(hitungKedatangan([])).toBe(0);
  });
});

describe("akun tampungan dan pecahan Petshop/Klinik (v2)", () => {
  const r = bacaRingkasan(mentah());
  const t = turunan(r);
  it("Petshop = Kasir (POS) + Online + Grosir, Klinik = invoice klinik; unit tiap bagian jelas", () => {
    expect(UNIT_BAGIAN).toEqual({ Petshop: ["POS", "Online", "Grosir"], Klinik: ["Klinik"] });
  });
  it("tampungan = akun tampungan + tanpa pemilik, dan omzet = pelanggan + tampungan (rekonsiliasi di semua cakupan)", () => {
    for (const a of [r, r.bagian.Petshop, r.bagian.Klinik]) {
      expect(a.omzet).toBe(a.omzetBerpemilik + a.omzetTampungan + a.omzetTanpaPemilik);
      expect(a.trx).toBe(a.trxBerpemilik + a.trxTampungan + a.trxTanpaPemilik);
    }
    expect(t.tampungan).toEqual({ trx: 6, omzet: 500000 });
    expect(t.bagian.Petshop.tampungan).toEqual({ trx: 4, omzet: 400000 });
    expect(r.omzet).toBe(r.bagian.Petshop.omzet + r.bagian.Klinik.omzet);
    expect(r.trx).toBe(r.bagian.Petshop.trx + r.bagian.Klinik.trx);
  });
  it("bagian cocok dengan kanal: Petshop = POS + Online + Grosir, Klinik = Klinik", () => {
    const jumlah = (ks: (keyof typeof r.kanal)[], f: "trx" | "omzet") => ks.reduce((a, k) => a + r.kanal[k][f], 0);
    for (const b of BAGIAN_SEMUA) {
      expect(r.bagian[b].trx).toBe(jumlah(UNIT_BAGIAN[b], "trx"));
      expect(r.bagian[b].omzet).toBe(jumlah(UNIT_BAGIAN[b], "omzet"));
    }
  });
  it("pelanggan unik gabungan = jumlah bagian - yang belanja di keduanya (bukan penjumlahan)", () => {
    expect(r.pelangganUnik).toBe(r.bagian.Petshop.pelangganUnik + r.bagian.Klinik.pelangganUnik - r.pelangganKeduanya);
  });
  it("rata-rata per bagian memakai pembagi bagian itu sendiri", () => {
    expect(t.bagian.Petshop.rataPerTrx).toBe(110000);                     // 1.100.000 ÷ 10
    expect(t.bagian.Klinik.rataPerTrx).toBe(150000);                      // 1.200.000 ÷ 8
    expect(t.bagian.Petshop.rataBelanjaPerPelanggan).toBe(175000);        // 700.000 ÷ 4 pemilik
    expect(t.bagian.Klinik.rataBelanjaPerPelanggan).toBeCloseTo(1_100_000 / 3);
    expect(t.bagian.Petshop.rataTrxPerPelanggan).toBe(1.5);               // 6 ÷ 4
    expect(t.rataBelanjaPerPelanggan).toBe(300000);                       // 1.800.000 ÷ 6: tampungan tidak ikut
  });
  it("bagian kosong: semua turunan bagian itu null, bagian lain tetap", () => {
    const x = turunan(bacaRingkasan(mentah({ bagian: { Petshop: cakupanKosong(), Klinik: mentah().bagian.Klinik }, kanal: { ...KANAL_NOL, Klinik: { trx: 8, omzet: 1_200_000 } } })));
    expect(x.bagian.Petshop.rataPerTrx).toBeNull();
    expect(x.bagian.Petshop.rataBelanjaPerPelanggan).toBeNull();
    expect(x.bagian.Klinik.rataPerTrx).toBe(150000);
  });
});
