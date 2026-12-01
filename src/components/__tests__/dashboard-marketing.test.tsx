import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, ...r }: { children: React.ReactNode; href: string }) => <a href={href} {...r}>{children}</a> }));

import { DashboardMarketing } from "../DashboardMarketing";
import { bacaFilterMarketing, bacaHasilFollowUp, bacaPelanggan, bacaPromo, bacaTerlaris, type FilterMarketing } from "@/lib/marketing-dashboard";
import type { DashboardMarketing as Data } from "@/lib/marketing-dashboard-server";
import { CAB, hasilKosong, hasilMentah, metrikMentah, pelangganMentah, promoMentah, terlarisMentah } from "@/lib/__tests__/fixtures/marketing-mentah";

const kartu = { lama: 5, grooming: 3, hariIni: 2 };
function data(ubah: Partial<Data> = {}, f: FilterMarketing = bacaFilterMarketing({})): Data {
  return {
    tampil: true, filter: f, utama: { dari: "2026-11-01", sampai: "2026-11-30", label: "Bulan ini" }, pembanding: { dari: "2026-10-01", sampai: "2026-10-30", label: "bulan lalu tgl 1–30" },
    cabangPilihan: [{ id: CAB, name: "Kamo Ciawi" }], lihatUang: true, aksesFollowUp: true,
    pelanggan: { sekarang: bacaPelanggan(pelangganMentah())!, sebelum: bacaPelanggan(pelangganMentah({ aktif: 80, baru: 20, lama: 60, omzet: 10_000_000 }))! },
    promo: { sekarang: bacaPromo(promoMentah())!, sebelum: bacaPromo(promoMentah())! },
    terlaris: { sekarang: bacaTerlaris(terlarisMentah())! },
    hasil: { sekarang: bacaHasilFollowUp(hasilMentah())!, sebelum: bacaHasilFollowUp(hasilMentah())! },
    ...ubah,
  };
}
const html = (d: Data, k: typeof kartu | null = kartu) => renderToStaticMarkup(<DashboardMarketing data={d} kartuFollowUp={k} />);
const blok = (h: string, nama: string) => {
  const i = h.indexOf(`data-blok="${nama}"`);
  expect(i).toBeGreaterThan(-1);
  const j = h.indexOf('data-blok="', i + 10);
  return h.slice(i, j === -1 ? undefined : j);
};

describe("DashboardMarketing: tata letak", () => {
  it("memuat filter, kartu perlu follow up, dan empat blok", () => {
    const h = html(data());
    expect(h).toContain("data-marketing-filter");
    expect(h).toMatch(/Perlu follow up/i);
    for (const b of ["promo", "pelanggan", "terlaris", "hasil"]) expect(h).toContain(`data-blok="${b}"`);
  });
  it("filter periode dan cabang; menyimpan ambang tidur dan jendela non-bawaan; tanpa JavaScript klien", () => {
    const h = html(data({}, bacaFilterMarketing({ tidur: "180", n: "30" })));
    expect(h).toContain('name="sudut" value="marketing"');
    expect(h).toContain('name="rp"'); expect(h).toContain('name="rc"');
    expect(h).toContain('<option value="" selected="">Semua cabang</option>'); expect(h).toContain("Kamo Ciawi");
    expect(h).toContain('name="tidur" value="180"'); expect(h).toContain('name="n" value="30"');
    expect(html(data())).not.toContain('name="tidur"');
  });
  it("tidak ada NaN / Infinity / undefined di tampilan", () => {
    for (const d of [data(), data({ hasil: { sekarang: bacaHasilFollowUp(hasilKosong())!, sebelum: null } })]) {
      const h = html(d);
      expect(h).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
  it("Admin Online (tampil=false): tidak ada apa pun", () => {
    expect(html(data({ tampil: false, pelanggan: null, promo: null, hasil: null, aksesFollowUp: false }))).toBe("");
  });
});

describe("Efektivitas promo & voucher", () => {
  it("baris per promo/voucher: kali dipakai, omzet, potongan, rata-rata, status, total", () => {
    const b = blok(html(data()), "promo");
    expect(b).toContain("Diskon Natal"); expect(b).toContain("VCR-AKHIR");
    expect(b).toContain("Rp 1.000.000"); expect(b).toContain("Rp 50.000"); expect(b).toContain("Rp 100.000");
    expect(b).toContain("aktif"); expect(b).toContain("data-baris-total");
    expect(b).toMatch(/2 promo aktif dan 1 voucher aktif belum terpakai/);
  });
  it("kosong: pesan belum ada pemakaian", () => {
    const k = promoMentah({ blok: { promo: { jumlah: 0, dipakai: 0, omzet: 0, diskon: 0, rata: null, baris: [] }, voucher: { jumlah: 0, dipakai: 0, omzet: 0, diskon: 0, rata: null, baris: [] }, kampanye: { jumlah: 0, dipakai: 0, omzet: 0, diskon: 0, rata: null, baris: [] } } });
    const b = blok(html(data({ promo: { sekarang: bacaPromo(k)!, sebelum: null } })), "promo");
    expect(b.match(/Belum ada pemakaian pada periode ini/g)).toHaveLength(3);
    expect(b).not.toMatch(/NaN/);
  });
  it("peran tanpa uang: tidak ada rupiah", () => {
    const d = data({ lihatUang: false, promo: { sekarang: bacaPromo(promoMentah({ lihat_omzet: false, blok: { promo: { jumlah: 1, dipakai: 3, omzet: null, diskon: null, rata: null, baris: [{ kunci: "a", nama: "Diskon A", tipe: "x", status: "aktif", dipakai: 3, baris_kena: 3, omzet: null, diskon: null, rata: null }] }, voucher: { jumlah: 0, dipakai: 0, omzet: null, diskon: null, rata: null, baris: [] }, kampanye: { jumlah: 0, dipakai: 0, omzet: null, diskon: null, rata: null, baris: [] } } }))!, sebelum: null } });
    const b = blok(html(d), "promo");
    expect(b).not.toContain("Rp"); expect(b).toContain("Diskon A"); expect(b).not.toContain("Omzet dokumen");
  });
  it("Unduh Excel dan tautan lihat semua", () => {
    const b = blok(html(data({}, bacaFilterMarketing({ rp: "7-hari", rc: CAB }))), "promo");
    expect(b).toContain('data-unduh-marketing="promo"');
    expect(b).toContain('data-rinci="promo"');
    expect(b).toContain(`rinci=promo`);
  });
});

describe("Pelanggan", () => {
  it("angka aktif/baru/lama/tidur/retensi dengan selisih dibanding periode lalu", () => {
    const b = blok(html(data()), "pelanggan");
    expect(b).toMatch(/data-angka="aktif"[^]*?>100</);
    expect(b).toMatch(/data-angka="baru"[^]*?>30</);
    expect(b).toMatch(/data-angka="lama"[^]*?>70</);
    expect(b).toMatch(/data-angka="tidur"[^]*?>12</);
    expect(b).toMatch(/data-angka="retensi"[^]*?>25%</);
    expect(b).toContain('data-selisih="naik"');
    expect(b).toContain("CS KAMO PUSAT");
  });
  it("pilihan ambang tidur 60/90/180 sebagai tautan; yang aktif ditandai", () => {
    const b = blok(html(data({ pelanggan: { sekarang: bacaPelanggan(pelangganMentah({ tidur_hari: 180 }))!, sebelum: null } }, bacaFilterMarketing({ tidur: "180" }))), "pelanggan");
    expect(b).toContain("Tidur &gt; 180 hari"); expect(b).toContain("tidur=60"); expect(b).toContain('aria-current="true" data-pilihan="180"');
  });
  it("klik angka membuka rincian: tautan ?rinci=", () => {
    const b = blok(html(data()), "pelanggan");
    for (const r of ["aktif", "baru", "lama", "tidur"]) expect(b).toContain(`rinci=${r}`);
  });
  it("rincian terbuka menampilkan daftar pelanggan dan menutupnya kembali", () => {
    const p = bacaPelanggan(pelangganMentah({ detail_jenis: "tidur", detail_total: 250, detail: [{ customer_id: "c", nama: "Budi", trx: 1, omzet: 5000, pertama: "2026-01-02", terakhir: "2026-02-03", cabang: "Kamo Ciawi", hari_diam: 120 }] }))!;
    const b = blok(html(data({ pelanggan: { sekarang: p, sebelum: null } }, bacaFilterMarketing({ rinci: "tidur" }))), "pelanggan");
    expect(b).toContain("data-rinci-pelanggan=\"tidur\""); expect(b).toContain("Budi"); expect(b).toContain("Rp 5.000"); expect(b).toMatch(/250 pelanggan \(1 pertama/);
  });
  it("tautan ke daftar kerja Follow Up membawa cabang dan ambang (?param)", () => {
    const b = blok(html(data({}, bacaFilterMarketing({ rc: CAB, tidur: "180" }))), "pelanggan");
    expect(b).toContain(`/crm/follow-up?tab=lama&amp;hari=180&amp;cabang=${CAB}`);
  });
  it("tren: grafik SVG aksesibel (role img, judul) dan tabel angka", () => {
    const b = blok(html(data()), "pelanggan");
    expect(b).toMatch(/<svg role="img" aria-label="Pelanggan aktif per hari/);
    expect(b).toContain("<title>"); expect(b).toContain("Lihat angka per hari");
  });
  it("tren mingguan diberi label minggu", () => {
    const p = bacaPelanggan(pelangganMentah({ tren_mingguan: true }))!;
    expect(blok(html(data({ pelanggan: { sekarang: p, sebelum: null } })), "pelanggan")).toContain("per minggu");
  });
  it("tanpa pelanggan sama sekali: tidak ada NaN / bagi nol", () => {
    const p = bacaPelanggan(pelangganMentah({ aktif: 0, baru: 0, lama: 0, repeat: 0, trx: 0, omzet: 0, tidur: 0, tren: [], periode_lalu: { dari: "a", sampai: "b", aktif: 0, kembali: 0 } }))!;
    const b = blok(html(data({ pelanggan: { sekarang: p, sebelum: p } })), "pelanggan");
    expect(b).not.toMatch(/NaN|Infinity/);
    expect(b).toMatch(/data-angka="retensi"[^]*?>—</);
    expect(b).not.toContain("data-selisih");
  });
  it("tanpa uang: kartu omzet pelanggan tidak ada", () => {
    const p = bacaPelanggan(pelangganMentah({ lihat_omzet: false, omzet: null, tren: [{ t: "2026-11-01", aktif: 1, baru: 0, trx: 1, omzet: null }] }))!;
    const b = blok(html(data({ lihatUang: false, pelanggan: { sekarang: p, sebelum: null } })), "pelanggan");
    expect(b).not.toContain("Rp"); expect(b).not.toContain('data-angka="omzet"');
  });
  it("galat blok: pesan tanpa menjatuhkan blok lain", () => {
    const h = html(data({ pelanggan: { galat: "Perhitungan terlalu lama." } }));
    expect(h).toContain("data-blok-galat=\"Pelanggan\""); expect(h).toContain('data-blok="promo"'); expect(h).toContain('data-blok="hasil"');
  });
});

describe("Produk & layanan terlaris", () => {
  it("urut jumlah, tanda layanan, omzet; pilihan bagian Petshop|Klinik", () => {
    const b = blok(html(data()), "terlaris");
    expect(b.indexOf("Whiskas 1kg")).toBeLessThan(b.indexOf("Grooming kucing"));
    expect(b).toContain("layanan"); expect(b).toContain("Rp 800.000");
    for (const x of ["semua", "Petshop", "Klinik"]) expect(b).toContain(`data-pilihan="${x}"`);
    expect(b).toContain("bagian=Klinik");
  });
  it("urut omzet: grooming dulu", () => {
    const b = blok(html(data({}, bacaFilterMarketing({ urut: "omzet" }))), "terlaris");
    expect(b.indexOf("Grooming kucing")).toBeLessThan(b.indexOf("Whiskas 1kg"));
  });
  it("tanpa uang: tidak ada pilihan urut omzet dan tidak ada rupiah", () => {
    const t = bacaTerlaris(terlarisMentah({ lihat_omzet: false, biaya_lain: { baris: 3, omzet: null }, bagian_hasil: { semua: { qty: 5, omzet: null, jumlah_barang: 1, per_qty: [{ kunci: "a", nama: "Whiskas", qty: 5, trx: 2, layanan: false, omzet: null }], per_omzet: [] }, Petshop: { qty: 5, omzet: null, jumlah_barang: 1, per_qty: [], per_omzet: [] }, Klinik: { qty: 0, omzet: null, jumlah_barang: 0, per_qty: [], per_omzet: [] } } }))!;
    const b = blok(html(data({ lihatUang: false, terlaris: { sekarang: t } }, bacaFilterMarketing({ urut: "omzet" }))), "terlaris");
    expect(b).not.toContain("Rp"); expect(b).not.toContain('data-pilihan="omzet"'); expect(b).toContain("Whiskas");
  });
  it("kosong", () => {
    const e = { qty: 0, omzet: 0, jumlah_barang: 0, per_qty: [], per_omzet: [] };
    const t = bacaTerlaris(terlarisMentah({ bagian_hasil: { semua: e, Petshop: e, Klinik: e } }))!;
    expect(blok(html(data({ terlaris: { sekarang: t } })), "terlaris")).toContain("Belum ada penjualan pada periode ini");
  });
  it("Unduh Excel ada", () => expect(blok(html(data()), "terlaris")).toContain('data-unduh-marketing="terlaris"'));
});

describe("Hasil Follow Up: corong end-to-end", () => {
  it("lima tahap dengan angka dan persen; label korelasi; pembanding", () => {
    const b = blok(html(data()), "hasil");
    for (const t of ["dihubungi", "menjawab", "booking", "datang", "omzet"]) expect(b).toContain(`data-tahap="${t}"`);
    expect(b).toContain("Korelasi, bukan bukti sebab-akibat");
    expect(b).toMatch(/data-tahap="menjawab"[^]*?>6</); expect(b).toContain("60%");
    expect(b).toMatch(/data-tahap="datang"[^]*?>4</); expect(b).toContain("50% dari 8 kontak matang");
    expect(b).toContain("2 kontak belum matang");
    expect(b).toContain("Rp 1.000.000"); expect(b).toContain("Rp 250.000 per pelanggan");
    expect(b).toContain('data-pembanding="true"'); expect(b).toMatch(/20 dari 200 kembali dalam 14 hari \(10,0%\)/);
  });
  it("pecahan jenis transaksi: vaksin, grooming, berobat, produk", () => {
    const b = blok(html(data()), "hasil");
    for (const j of ["Vaksin", "Grooming", "Berobat / pemeriksaan", "Belanja produk"]) expect(b).toContain(j);
  });
  it("booking: 'Belum terbaca' dengan alasan bila tabel booking kosong; dihitung bila ada", () => {
    expect(blok(html(data()), "hasil")).toMatch(/data-tahap="booking"[^]*?Belum terbaca[^]*?tabel booking kosong/);
    const ada = hasilMentah({ booking_tabel: 5, kontak: { ...hasilMentah().kontak, total: metrikMentah("total", { booking: 3, booking_datang: 2 }) } });
    const b = blok(html(data({ hasil: { sekarang: bacaHasilFollowUp(ada)!, sebelum: null } })), "hasil");
    expect(b).not.toContain("Belum terbaca"); expect(b).toMatch(/data-tahap="booking"[^]*?>3</);
  });
  it("per jenis follow up, cabang, dan staf pencatat", () => {
    const b = blok(html(data()), "hasil");
    expect(b).toContain("Per jenis follow up"); expect(b).toContain("Lama tidak balik"); expect(b).toContain("Per cabang"); expect(b).toContain("Kamo Ciawi");
    expect(b).toContain("Per staf pencatat"); expect(b).toContain("Siti");
  });
  it("jendela 7/14/30 sebagai tautan", () => {
    const b = blok(html(data()), "hasil");
    expect(b).toContain("n=7"); expect(b).toContain("n=30"); expect(b).toContain('aria-current="true" data-pilihan="14"');
  });
  it("kosong: 'Belum ada kontak tercatat' dengan cara mengisi; tahap tidak ditampilkan; tidak ada NaN", () => {
    const b = blok(html(data({ hasil: { sekarang: bacaHasilFollowUp(hasilKosong())!, sebelum: null } })), "hasil");
    expect(b).toContain("data-kosong-kontak"); expect(b).toContain("Belum ada kontak tercatat");
    expect(b).toContain("Sudah dihubungi"); expect(b).toContain("/crm/follow-up");
    expect(b).not.toContain('data-corong="kontak"'); expect(b).not.toMatch(/NaN|Infinity/);
  });
  it("kosong di periode ini tetapi ada di waktu lain: pesan ubah periode", () => {
    const b = blok(html(data({ hasil: { sekarang: bacaHasilFollowUp({ ...hasilKosong(), kontak_tercatat_semua_waktu: 12 })!, sebelum: null } })), "hasil");
    expect(b).toMatch(/Ada 12 kontak tercatat, tetapi tidak ada di periode/);
  });
  it("funnel klinik tampil walau kontak marketing kosong (angka klinik 623-an)", () => {
    const b = blok(html(data({ hasil: { sekarang: bacaHasilFollowUp(hasilKosong())!, sebelum: null } })), "hasil");
    expect(b).toContain('data-corong="klinik"');
    for (const t of ["klinik-jadwal", "klinik-diingatkan", "klinik-datang", "klinik-omzet"]) expect(b).toContain(`data-tahap="${t}"`);
    expect(b).toMatch(/data-tahap="klinik-diingatkan"[^]*?>30</); expect(b).toContain("60%"); expect(b).toMatch(/data-tahap="klinik-datang"[^]*?>10</); expect(b).toContain("25%");
    expect(b).toContain("Rp 5.000.000");
  });
  it("tabel klinik memakai judul kolom klinik (Dijadwalkan/Diingatkan/Datang), bukan kolom kontak marketing", () => {
    const b = blok(html(data()), "hasil");
    const i = b.indexOf('data-dimensi="Per jenis jadwal"');
    const potong = b.slice(i, b.indexOf("</table>", i));
    expect(potong).toContain("Dijadwalkan"); expect(potong).toContain("Diingatkan"); expect(potong).toContain("% datang");
    expect(potong).not.toContain("Dihubungi"); expect(potong).not.toContain("Menjawab");
    const j = b.indexOf('data-dimensi="Per jenis follow up"');
    expect(b.slice(j, b.indexOf("</table>", j))).toContain("Dihubungi");
  });
  it("klinik tanpa jadwal: pesan kosong", () => {
    const k = hasilMentah({ klinik: { ...hasilMentah().klinik, total: metrikMentah("total", { unik: 0 }), per_jenis: [], per_cabang: [], jadwal: 0 } });
    expect(blok(html(data({ hasil: { sekarang: bacaHasilFollowUp(k)!, sebelum: null } })), "hasil")).toContain("data-kosong-klinik");
  });
  it("peran tanpa uang: tidak ada rupiah di corong", () => {
    const m = (k: string) => metrikMentah(k, { omzet: null, jenis_transaksi: { vaksin: { pelanggan: 1, omzet: null } } });
    const k = hasilMentah({ lihat_omzet: false, kontak: { ...hasilMentah().kontak, total: m("total"), per_jenis: [m("lama_tidak_balik")], per_cabang: [m("c")], per_staf: [m("s")], pembanding_lama: { populasi: 200, matang: true, kembali: 20, omzet: null } },
      klinik: { ...hasilMentah().klinik, total: m("total"), per_jenis: [m("Kontrol")], per_cabang: [m("c")] } });
    const b = blok(html(data({ lihatUang: false, hasil: { sekarang: bacaHasilFollowUp(k)!, sebelum: null } })), "hasil");
    expect(b).not.toContain("Rp"); expect(b).toContain("Rupiah hanya untuk peran yang melihat omzet");
  });
  it("data berisi omzet tetapi lihat_omzet=false (jaring pengaman): tidak ada rupiah di corong", () => {
    const k = hasilMentah({ lihat_omzet: false });
    const b = blok(html(data({ lihatUang: false, hasil: { sekarang: bacaHasilFollowUp(k)!, sebelum: null } })), "hasil");
    expect(b).not.toContain("Rp");
  });
  it("tanpa akses Follow up pelanggan: blok tidak ada", () => {
    expect(html(data({ hasil: null, aksesFollowUp: false }))).not.toContain('data-blok="hasil"');
  });
  it("rincian per pelanggan (tanpa nomor HP) dengan tutup rincian", () => {
    const k = hasilMentah({ detail_kontak: [{ customer_id: "c1", nama: "Ani", tgl_kontak: "2026-11-02", jenis: "lama_tidak_balik", hasil: "Tertarik", cabang: "X", staf: "Siti", jumlah_kontak: 2, matang: true, kembali: true, tgl_transaksi: "2026-11-05", bagian: "Klinik", jenis_transaksi: ["vaksin"], nilai: 99000 }] });
    const b = blok(html(data({ hasil: { sekarang: bacaHasilFollowUp(k)!, sebelum: null } }, bacaFilterMarketing({ rinci: "hasil" }))), "hasil");
    expect(b).toContain('data-rinci-hasil="kontak"'); expect(b).toContain("Ani"); expect(b).toContain("2026-11-05"); expect(b).toContain("Vaksin"); expect(b).toContain("Rp 99.000"); expect(b).toContain("2x");
    expect(b).not.toMatch(/0812|\+62/);
  });
  it("Unduh Excel ada dengan filter yang sedang tampil", () => {
    const b = blok(html(data({}, bacaFilterMarketing({ n: "30", rc: CAB }))), "hasil");
    expect(b).toContain('data-unduh-marketing="hasil"');
  });
});
