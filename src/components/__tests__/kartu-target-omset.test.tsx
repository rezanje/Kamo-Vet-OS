import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { KartuTargetOmset } from "../KartuTargetOmset";
import { bacaTargetOmset } from "@/lib/target-omset";
import type { KartuTargetOmset as Kartu } from "@/lib/target-omset-server";

const mentah = (ubah: Record<string, unknown> = {}) => ({
  hari: "2026-12-08", awal: "2026-12-01", periode: "2026-12", semua_cabang: true, omzet_total: 12_400_000, omzet_tanpa_cabang: 0,
  dasar: "cabang", target: 100_000_000, omzet_dibandingkan: 12_400_000, omzet_tanpa_target: 0,
  cabang: [
    { id: "c1", nama: "Kamo Petshop Ciawi", omzet: 8_000_000, trx: 50, target: 60_000_000 },
    { id: "c2", nama: "Kamo Pets Clinic Garuda", omzet: 4_400_000, trx: 20, target: 40_000_000 },
  ],
  ...ubah,
});
const kartu = (ubah: Record<string, unknown> = {}, bolehIsi = true): Kartu => ({ data: bacaTargetOmset(mentah(ubah)), bolehIsi });
const html = (k: Kartu) => renderToStaticMarkup(<KartuTargetOmset kartu={k} />);
const stat = (h: string, nama: string) => {
  const m = h.indexOf(`data-stat="${nama}"`);
  expect(m).toBeGreaterThan(-1);
  const e = h.indexOf("data-stat=", m + 10);
  return h.slice(m, e === -1 ? undefined : e).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
};
const teks = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("KartuTargetOmset", () => {
  it("peran tanpa hak / fungsi belum terpasang (kartu null): tidak merender apa pun", () => {
    expect(html(null)).toBe("");
  });

  it("galat: keterangan di dalam kartu (role=alert), bukan angka", () => {
    const h = html({ galat: "Target omset belum dapat dihitung. Coba muat ulang halaman." });
    expect(h).toContain('role="alert"');
    expect(h).toContain("belum dapat dihitung");
    expect(h).not.toContain("Rp");
  });

  it("menampilkan omzet, target, persen, sisa, hari berlalu/sisa, laju dibutuhkan dan proyeksi (hari ke-8 dari 31)", () => {
    const h = html(kartu());
    expect(h).toContain("Target omset bulan ini");
    expect(h).toContain("Desember 2026");
    expect(h).toContain("1–8 Des 2026");
    expect(h).toContain("Rp 12.400.000");
    expect(h).toContain("Rp 100.000.000");
    expect(h).toContain("12,4%");
    expect(stat(h, "sisa")).toContain("Rp 87.600.000");
    expect(stat(h, "hari")).toContain("8 / 23 hari");
    // 87.600.000 / 23 = 3.808.695,65
    expect(stat(h, "laju")).toContain("Rp 3.808.696 / hari");
    // 12.400.000 / 8 x 31 = 48.050.000
    expect(stat(h, "proyeksi")).toContain("Rp 48.050.000");
    expect(stat(h, "proyeksi")).toContain("48,1%");
    expect(h).toContain('data-status="tertinggal"');
    expect(h).toContain("Tertinggal");
  });

  it("status ditulis dengan kata (bukan hanya warna): di jalur / sedikit tertinggal / tertinggal / tercapai", () => {
    const di = html(kartu({ omzet_dibandingkan: 30_000_000, omzet_total: 30_000_000 }));   // proyeksi 116 jt
    expect(di).toContain('data-status="di-jalur"');
    expect(teks(di)).toContain("Di jalur");
    const sedikit = html(kartu({ omzet_dibandingkan: 26_000_000, omzet_total: 26_000_000 })); // proyeksi 100,75 jt? = 26/8*31 = 100.75 -> di jalur
    expect(sedikit).toContain('data-status="di-jalur"');
    const kurang = html(kartu({ omzet_dibandingkan: 24_000_000, omzet_total: 24_000_000 }));  // proyeksi 93 jt = 93%
    expect(kurang).toContain('data-status="sedikit-tertinggal"');
    expect(teks(kurang)).toContain("Sedikit di bawah jalur");
    const capai = html(kartu({ omzet_dibandingkan: 130_000_000, omzet_total: 130_000_000 }));
    expect(capai).toContain('data-status="tercapai"');
    expect(teks(capai)).toContain("Target sudah tercapai");
    expect(stat(capai, "sisa")).toContain("Kelebihan di atas target Rp 30.000.000");
    expect(stat(capai, "laju")).toContain("tidak perlu dikejar");
    expect(capai).toContain("130%");
  });

  it("bar: lebar dibatasi 100% walau > 100%, ada role=progressbar dengan nilai, dan penanda waktu", () => {
    const h = html(kartu({ omzet_dibandingkan: 130_000_000, omzet_total: 130_000_000 }));
    expect(h).toContain('role="progressbar"');
    expect(h).toContain('aria-valuenow="100"');
    expect(h).toContain("width:100%");
    expect(h).not.toMatch(/width:1[0-9]{2}\.[0-9]+%/);
    expect(h).toContain("data-penanda-waktu");
  });

  it("hari terakhir bulan: tidak ada pembagian nol — sisa target harus tercapai hari ini", () => {
    const h = html(kartu({ hari: "2026-12-31", omzet_dibandingkan: 90_000_000, omzet_total: 90_000_000 }));
    expect(stat(h, "hari")).toContain("31 / 0 hari");
    expect(stat(h, "laju")).toContain("Rp 10.000.000");
    expect(stat(h, "laju")).toContain("Hari terakhir");
    expect(h).not.toContain("Infinity");
    expect(h).not.toContain("NaN");
  });

  it("hari pertama dan omzet nol: 0%, tertinggal, tanpa NaN", () => {
    const h = html(kartu({ hari: "2026-12-01", omzet_dibandingkan: 0, omzet_total: 0, cabang: [] }));
    expect(h).toContain("0%");
    expect(h).toContain('data-status="tertinggal"');
    expect(h).toContain("1 Des 2026");
    expect(h).not.toMatch(/NaN|Infinity/);
  });

  it("per cabang: ≥2 cabang tampil, paling tertinggal di atas; satu cabang / tanpa cabang tidak menampilkan daftar", () => {
    const h = html(kartu());
    expect(h).toContain("data-per-cabang");
    expect(h.indexOf('data-cabang="Kamo Pets Clinic Garuda"')).toBeLessThan(h.indexOf('data-cabang="Kamo Petshop Ciawi"')); // 11% < 13,3%
    expect(h).toContain("Kamo Petshop Ciawi");
    expect(h).toContain("13,3%");
    const satu = html(kartu({ cabang: [{ id: "c1", nama: "Satu-satunya", omzet: 1, trx: 1, target: 10 }], semua_cabang: false }));
    expect(satu).not.toContain("data-per-cabang");
    expect(teks(satu)).toContain("hanya untuk cabang yang boleh Anda lihat");
  });

  it("cabang tanpa target ditulis 'belum ada target' dan omzetnya yang tidak ikut persen disebut apa adanya", () => {
    const h = html(kartu({
      omzet_total: 20_000_000, omzet_tanpa_target: 7_600_000,
      cabang: [
        { id: "c1", nama: "Cabang Bertarget", omzet: 12_400_000, trx: 5, target: 100_000_000 },
        { id: "c2", nama: "Cabang Tanpa Target", omzet: 7_600_000, trx: 5, target: null },
      ],
    }));
    expect(h).toContain('data-cabang="Cabang Tanpa Target"');
    expect(h).toContain('data-status="tanpa-target"');
    expect(teks(h)).toContain("belum ada target");
    expect(teks(h)).toContain("Omzet Rp 7.600.000 dari cabang yang belum punya target tidak ikut dihitung");
  });

  it("dasar target dijelaskan: perusahaan vs jumlah target cabang", () => {
    expect(teks(html(kartu({ dasar: "perusahaan" })))).toContain("target omset perusahaan");
    expect(teks(html(kartu({ dasar: "cabang" })))).toContain("jumlah target omset per cabang");
  });

  describe("target belum diisi (tidak ada angka karangan)", () => {
    const tanpa = (bolehIsi: boolean) => kartu({ dasar: "belum_ada", target: null, omzet_dibandingkan: 12_400_000, cabang: [] }, bolehIsi);
    it("Owner/Admin: 'Target Desember belum diisi' + tautan ke /penjualan/target; omzet tetap tampil; tanpa persen/proyeksi", () => {
      const h = html(tanpa(true));
      expect(teks(h)).toContain("Target Desember belum diisi");
      expect(h).toContain('href="/penjualan/target"');
      expect(h).toContain('data-status="tanpa-target"');
      expect(teks(h)).toContain("Rp 12.400.000");
      expect(h).not.toContain("data-penanda-waktu");
      expect(h).not.toContain("Proyeksi akhir bulan");
      expect(h).not.toContain("tercapai</div>");
      expect(h).not.toMatch(/NaN|Infinity/);
    });
    it("peran lain (Finance): tidak ada tautan; diminta menghubungi Owner/Admin", () => {
      const h = html(tanpa(false));
      expect(teks(h)).toContain("Target Desember belum diisi");
      expect(h).not.toContain("/penjualan/target");
      expect(teks(h)).toContain("Minta Owner atau Admin");
    });
  });

  it("warna status berkontras cukup dan tidak ada warna mati terang untuk teks penting", () => {
    const h = html(kartu());
    expect(h).toContain("#991b1b"); // merah tua teks status tertinggal (kontras > 7:1 di atas putih)
    expect(h).not.toContain("color:#f59e0b");
  });
});
