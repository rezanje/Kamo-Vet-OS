import { describe, expect, it } from "vitest";
import {
  AMBANG_TIDUR, JENDELA_HARI, adaAngka, bacaFilterMarketing, bacaHasilFollowUp, bacaPelanggan, bacaPromo, bacaTerlaris, bagi, bilangan, persenTeks, pesanGalatMarketing, retensiPelanggan,
  rupiahOpsi, selisihPersen, tahapCorong, tahapKlinik, tautanDashboard, tautanFollowUp, tautanUnduh, periodeMarketing, bolehLihatUang,
} from "../marketing-dashboard";
import { CAB, hasilKosong, hasilMentah, metrikMentah, pelangganMentah, promoMentah, terlarisMentah } from "./fixtures/marketing-mentah";

describe("bacaFilterMarketing", () => {
  it("bawaan: bulan ini, semua cabang, tidur 90, jendela 14, semua bagian, urut qty, tanpa rincian", () => {
    expect(bacaFilterMarketing({})).toEqual({ periode: "bulan-ini", cabang: "", tidur: 90, hari: 14, bagian: "semua", urut: "qty", rinci: null });
  });
  it("nilai sah dibaca", () => {
    const f = bacaFilterMarketing({ rp: "bulan-lalu", rc: CAB, tidur: "180", n: "30", bagian: "Klinik", urut: "omzet", rinci: "hasil" });
    expect(f).toEqual({ periode: "bulan-lalu", cabang: CAB, tidur: 180, hari: 30, bagian: "Klinik", urut: "omzet", rinci: "hasil" });
  });
  it.each([
    ["rc", "bukan-uuid"], ["rc", "' or 1=1 --"], ["tidur", "45"], ["tidur", "abc"], ["n", "3"], ["n", ""], ["bagian", "Gudang"], ["urut", "harga"], ["rinci", "semua"], ["rp", "tahun-depan"],
  ])("nilai liar %s=%s kembali ke bawaan", (k, v) => {
    const f = bacaFilterMarketing({ [k]: v });
    expect(f).toEqual(bacaFilterMarketing({}));
  });
  it("parameter ganda (array) memakai yang pertama", () => {
    expect(bacaFilterMarketing({ tidur: ["60", "180"] }).tidur).toBe(60);
  });
  it("pilihan ambang dan jendela sesuai permintaan: 60/90/180 dan 7/14/30", () => {
    expect([...AMBANG_TIDUR]).toEqual([60, 90, 180]);
    expect([...JENDELA_HARI]).toEqual([7, 14, 30]);
  });
});

describe("tautan", () => {
  const f = bacaFilterMarketing({});
  it("tautanDashboard hanya memuat nilai non-bawaan dan selalu sudut=marketing", () => {
    expect(tautanDashboard(f)).toBe("/?sudut=marketing");
    expect(tautanDashboard(f, { periode: "7-hari", cabang: CAB, hari: 30, rinci: "promo" })).toBe(`/?sudut=marketing&rp=7-hari&rc=${CAB}&n=30&rinci=promo`);
    expect(tautanDashboard({ ...f, rinci: "hasil" }, { rinci: null })).toBe("/?sudut=marketing");
  });
  it("tautanFollowUp memakai ?param dan membawa cabang/hari; hari 90 tidak ditulis; hari hanya untuk tab lama", () => {
    expect(tautanFollowUp("lama")).toBe("/crm/follow-up?tab=lama");
    expect(tautanFollowUp("lama", { hari: 180, cabang: CAB })).toBe(`/crm/follow-up?tab=lama&hari=180&cabang=${CAB}`);
    expect(tautanFollowUp("lama", { hari: 90 })).toBe("/crm/follow-up?tab=lama");
    expect(tautanFollowUp("lama", { hari: 45 })).toBe("/crm/follow-up?tab=lama");
    expect(tautanFollowUp("grooming", { hari: 180 })).toBe("/crm/follow-up?tab=grooming");
    expect(tautanFollowUp("hari_ini", { cabang: "x" })).toBe("/crm/follow-up?tab=hari_ini");
  });
  it("tautanUnduh membawa filter yang relevan untuk tiap blok", () => {
    const g = bacaFilterMarketing({ rp: "7-hari", rc: CAB, tidur: "60", n: "7", bagian: "Petshop", urut: "omzet" });
    expect(tautanUnduh("pelanggan", g)).toBe(`/api/dashboard/marketing-unduh?blok=pelanggan&rp=7-hari&rc=${CAB}&tidur=60`);
    expect(tautanUnduh("hasil", g)).toBe(`/api/dashboard/marketing-unduh?blok=hasil&rp=7-hari&rc=${CAB}&n=7`);
    expect(tautanUnduh("terlaris", g)).toBe(`/api/dashboard/marketing-unduh?blok=terlaris&rp=7-hari&rc=${CAB}&bagian=Petshop&urut=omzet`);
    expect(tautanUnduh("promo", g)).toBe(`/api/dashboard/marketing-unduh?blok=promo&rp=7-hari&rc=${CAB}`);
  });
});

describe("angka aman (tanpa NaN / Infinity / bagi nol)", () => {
  it("bagi", () => {
    expect(bagi(1, 4)).toBe(0.25);
    expect(bagi(0, 5)).toBe(0);
    expect(bagi(5, 0)).toBeNull();
    expect(bagi(null, 3)).toBeNull();
    expect(bagi(3, null)).toBeNull();
    expect(bagi(NaN, 3)).toBeNull();
    expect(bagi(3, Infinity)).toBeNull();
  });
  it("selisihPersen: null bila pembanding kosong/nol; turun negatif", () => {
    expect(selisihPersen(110, 100)).toBeCloseTo(10);
    expect(selisihPersen(50, 100)).toBeCloseTo(-50);
    expect(selisihPersen(-50, -100)).toBeCloseTo(50);   // pembanding negatif: pembagi mutlak
    expect(selisihPersen(5, 0)).toBeNull();
    expect(selisihPersen(5, null)).toBeNull();
    expect(selisihPersen(null, 5)).toBeNull();
  });
  it("format menolak NaN", () => {
    expect(rupiahOpsi(null)).toBe("—");
    expect(rupiahOpsi(NaN)).toBe("—");
    expect(rupiahOpsi(1234567)).toBe("Rp 1.234.567");
    expect(bilangan(undefined)).toBe("—");
    expect(persenTeks(null)).toBe("—");
    expect(persenTeks(0.256)).toBe("26%");
    expect(persenTeks(0.256, 1)).toBe("25,6%");
    expect(adaAngka("1")).toBe(false);
  });
  it("uang hanya untuk Owner/Admin/Admin Umum/Finance", () => {
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"]) expect(bolehLihatUang(r)).toBe(true);
    for (const r of ["STAFF", "DOCTOR", "ADMIN_ONLINE", "", null, undefined]) expect(bolehLihatUang(r as string)).toBe(false);
  });
  it("periodeMarketing: bulan ini 1-30 Nov, pembanding bulan lalu", () => {
    const p = periodeMarketing(bacaFilterMarketing({}), "2026-11-30");
    expect(p.utama).toMatchObject({ dari: "2026-11-01", sampai: "2026-11-30" });
    expect(p.pembanding.dari).toBe("2026-10-01");
  });
});

describe("bacaPelanggan", () => {
  it("membaca angka dan tren", () => {
    const p = bacaPelanggan(pelangganMentah())!;
    expect(p).toMatchObject({ aktif: 100, baru: 30, lama: 70, repeat: 25, tidur: 12, lihatOmzet: true, omzet: 14_000_000 });
    expect(p.tren).toHaveLength(3);
    expect(p.tidurBucket).toEqual({ "60": 40, "90": 12, "180": 0 });
  });
  it("retensi: porsi lama, kembali dari periode lalu", () => {
    const r = retensiPelanggan(bacaPelanggan(pelangganMentah())!);
    expect(r.porsiLama).toBeCloseTo(0.7);
    expect(r.kembaliDariLalu).toBeCloseTo(0.25);
    expect(r.porsiRepeat).toBeCloseTo(0.25);
  });
  it("tanpa pelanggan: tidak ada pembagian nol", () => {
    const p = bacaPelanggan(pelangganMentah({ aktif: 0, baru: 0, lama: 0, repeat: 0, periode_lalu: { dari: "a", sampai: "b", aktif: 0, kembali: 0 } }))!;
    expect(retensiPelanggan(p)).toEqual({ porsiLama: null, kembaliDariLalu: null, porsiRepeat: null });
  });
  it("omzet null (peran tanpa uang) tetap null, bukan 0", () => {
    expect(bacaPelanggan(pelangganMentah({ omzet: null, lihat_omzet: false }))!.omzet).toBeNull();
  });
  it("bentuk rusak = null (tidak ditebak)", () => {
    expect(bacaPelanggan(null)).toBeNull();
    expect(bacaPelanggan({})).toBeNull();
    expect(bacaPelanggan(pelangganMentah({ aktif: "100" }))).toBeNull();
    expect(bacaPelanggan(pelangganMentah({ tren: null }))).toBeNull();
  });
  it("rincian dibaca", () => {
    const p = bacaPelanggan(pelangganMentah({ detail_jenis: "tidur", detail_total: 1, detail: [{ customer_id: "c1", nama: "Budi", trx: 2, omzet: null, pertama: "2026-01-01", terakhir: "2026-02-01", cabang: "Kamo Ciawi", hari_diam: 120 }] }))!;
    expect(p.detailJenis).toBe("tidur");
    expect(p.detail[0]).toMatchObject({ nama: "Budi", hariDiam: 120, omzet: null });
  });
});

describe("bacaPromo / bacaTerlaris", () => {
  it("promo", () => {
    const p = bacaPromo(promoMentah())!;
    expect(p.dokumen).toBe(500);
    expect(p.blok.promo.baris[0]).toMatchObject({ nama: "Diskon Natal", dipakai: 10, status: "aktif" });
    expect(p.blok.kampanye.baris).toEqual([]);
    expect(p.aktifTanpaPakai).toEqual({ promo: 2, voucher: 1 });
  });
  it("promo rusak = null", () => {
    expect(bacaPromo({ dokumen: 1 })).toBeNull();
    expect(bacaPromo(promoMentah({ blok: { promo: {}, voucher: {}, kampanye: {} } }))).toBeNull();
  });
  it("terlaris memuat tiga bagian dan urutan", () => {
    const t = bacaTerlaris(terlarisMentah())!;
    expect(t.hasil.semua.perQty[0]).toMatchObject({ nama: "Whiskas 1kg", qty: 20 });
    expect(t.hasil.semua.perOmzet[0].nama).toBe("Grooming kucing");
    expect(t.hasil.Klinik.perQty.some((b) => b.layanan)).toBe(true);
    expect(t.biayaLain).toEqual({ baris: 3, omzet: 45_000 });
  });
  it("terlaris tanpa uang: omzet null dan perOmzet kosong", () => {
    const t = bacaTerlaris(terlarisMentah({ lihat_omzet: false, bagian_hasil: { semua: { qty: 1, omzet: null, jumlah_barang: 1, per_qty: [], per_omzet: [] }, Petshop: { qty: 0, omzet: null, jumlah_barang: 0, per_qty: [], per_omzet: [] }, Klinik: { qty: 0, omzet: null, jumlah_barang: 0, per_qty: [], per_omzet: [] } } }))!;
    expect(t.hasil.semua.omzet).toBeNull();
    expect(t.hasil.semua.perOmzet).toEqual([]);
  });
  it("terlaris rusak = null", () => {
    expect(bacaTerlaris({})).toBeNull();
    expect(bacaTerlaris(terlarisMentah({ bagian_hasil: { semua: {} } }))).toBeNull();
  });
});

describe("Hasil Follow Up: corong", () => {
  it("membaca seluruh struktur", () => {
    const h = bacaHasilFollowUp(hasilMentah())!;
    expect(h.hari).toBe(14);
    expect(h.kontak.total).toMatchObject({ unik: 10, menjawab: 6, matang: 8, kembali: 4, omzet: 1_000_000 });
    expect(h.kontak.perJenis).toHaveLength(2);
    expect(h.klinik.jadwal).toBe(55);
    expect(h.kontak.pembanding).toEqual({ populasi: 200, matang: true, kembali: 20, omzet: 900_000 });
  });
  it("persen tiap tahap: menjawab dari dihubungi; datang dari kontak MATANG (belum matang tidak ikut)", () => {
    const t = tahapCorong(bacaHasilFollowUp(hasilMentah())!.kontak.total);
    expect(t.persenMenjawab).toBeCloseTo(0.6);
    expect(t.persenKembali).toBeCloseTo(4 / 8);
    expect(t.persenKembaliDariMenjawab).toBeCloseTo(3 / 5);
    expect(t.persenKembaliTidakMenjawab).toBeCloseTo(1 / 3);
    expect(t.rataPerPelanggan).toBe(250_000);
    expect(t.omzetPerKontak).toBe(125_000);
    expect(t.belumMatang).toBe(2);
  });
  it("kontak kosong: semua persen null, tidak ada NaN", () => {
    const t = tahapCorong(bacaHasilFollowUp(hasilKosong())!.kontak.total);
    for (const v of [t.persenMenjawab, t.persenBooking, t.persenKembali, t.persenKembaliDariMenjawab, t.persenKembaliTidakMenjawab, t.rataPerPelanggan, t.omzetPerKontak]) expect(v).toBeNull();
  });
  it("semua kontak belum matang: persen kembali null", () => {
    const t = tahapCorong(bacaHasilFollowUp(hasilMentah())!.kontak.perJenis[1]);
    expect(t.persenKembali).toBeNull();
    expect(t.belumMatang).toBe(2);
  });
  it("corong klinik: diingatkan, datang, pembanding diingatkan vs belum", () => {
    const k = tahapKlinik(bacaHasilFollowUp(hasilMentah())!.klinik.total);
    expect(k.persenDiingatkan).toBeCloseTo(30 / 50);
    expect(k.persenKembali).toBeCloseTo(10 / 40);
    expect(k.persenKembaliDiingatkan).toBeCloseTo(8 / 25);
    expect(k.persenKembaliBelumDiingatkan).toBeCloseTo(2 / 15);
    expect(k.omzetPerPelanggan).toBe(500_000);
  });
  it("omzet null untuk peran tanpa uang", () => {
    const h = bacaHasilFollowUp(hasilMentah({ lihat_omzet: false, kontak: { ...hasilMentah().kontak, total: metrikMentah("total", { omzet: null, jenis_transaksi: { vaksin: { pelanggan: 1, omzet: null } } }) } }))!;
    expect(h.kontak.total.omzet).toBeNull();
    expect(tahapCorong(h.kontak.total).rataPerPelanggan).toBeNull();
    expect(h.kontak.total.jenisTransaksi.vaksin?.omzet).toBeNull();
  });
  it("jenis transaksi tidak dikenal dibuang", () => {
    const h = bacaHasilFollowUp(hasilMentah({ kontak: { ...hasilMentah().kontak, total: metrikMentah("total", { jenis_transaksi: { aneh: { pelanggan: 9, omzet: 1 }, vaksin: { pelanggan: 1, omzet: 2 } } }) } }))!;
    expect(Object.keys(h.kontak.total.jenisTransaksi)).toEqual(["vaksin"]);
  });
  it("detail tanpa nomor HP dan bentuk rusak = null", () => {
    const h = bacaHasilFollowUp(hasilMentah({ detail_kontak: [{ customer_id: "c", nama: "Ani", tgl_kontak: "2026-11-02", jenis: "lama_tidak_balik", hasil: "Tertarik", cabang: "X", staf: "Siti", jumlah_kontak: 2, matang: true, kembali: true, tgl_transaksi: "2026-11-05", bagian: "Klinik", jenis_transaksi: ["vaksin"], nilai: 100, hp: "0812" }] }))!;
    expect(Object.keys(h.detailKontak[0])).not.toContain("hp");
    expect(h.detailKontak[0]).toMatchObject({ jumlahKontak: 2, kembali: true, jenisTransaksi: ["vaksin"] });
    expect(bacaHasilFollowUp({})).toBeNull();
    expect(bacaHasilFollowUp(hasilMentah({ kontak: { total: {} } }))).toBeNull();
  });
});

describe("pesanGalatMarketing", () => {
  it("timeout, fungsi belum ada, ditolak, umum", () => {
    expect(pesanGalatMarketing({ code: "57014" })).toMatch(/terlalu lama/);
    expect(pesanGalatMarketing({ code: "42883" })).toMatch(/belum terpasang/);
    expect(pesanGalatMarketing({ code: "PGRST202" })).toMatch(/belum terpasang/);
    expect(pesanGalatMarketing({ message: "MARKETING_DITOLAK: x" })).toMatch(/Akses Grup/);
    expect(pesanGalatMarketing(null)).toMatch(/Muat ulang/);
  });
});
