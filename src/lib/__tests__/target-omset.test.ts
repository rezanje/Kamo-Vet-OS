import { describe, expect, it } from "vitest";
import {
  bacaTargetOmset, bolehIsiTarget, bolehLihatTargetOmset, hariDalamBulan, hitungLaju, namaBulan, persenTeks, rentangHariLabel, rp, rpJt, susunCabang,
  TargetOmsetTidakLengkap, type CabangTarget,
} from "../target-omset";

describe("hariDalamBulan (kabisat / 30 / 31 hari)", () => {
  it.each([
    ["2026-01-15", 31], ["2026-02-10", 28], ["2028-02-10", 29], ["2100-02-10", 28], ["2000-02-10", 29],
    ["2026-04-30", 30], ["2026-12-08", 31], ["2026-11-01", 30],
  ])("%s -> %i hari", (tgl, n) => expect(hariDalamBulan(tgl)).toBe(n));
});

describe("hitungLaju", () => {
  it("hari ke-1: omzet nol, sisa seluruh target, proyeksi nol = tertinggal", () => {
    const l = hitungLaju(0, 31_000_000, "2026-12-01");
    expect(l).toMatchObject({ hariKe: 1, hariDalamBulan: 31, sisaHari: 30, persen: 0, sisaTarget: 31_000_000, lebihTarget: 0, proyeksi: 0, status: "tertinggal" });
    expect(l.lajuDibutuhkan).toBeCloseTo(31_000_000 / 30, 6);
  });
  it("hari ke-1 dengan omzet: proyeksi = omzet x 31", () => {
    const l = hitungLaju(1_000_000, 31_000_000, "2026-12-01");
    expect(l.proyeksi).toBe(31_000_000);
    expect(l.persenProyeksi).toBe(100);
    expect(l.status).toBe("di-jalur");
  });
  it("hari terakhir: tidak ada sisa hari, laju dibutuhkan kosong (bukan bagi nol)", () => {
    const l = hitungLaju(90, 100, "2026-12-31");
    expect(l.sisaHari).toBe(0);
    expect(l.sisaTarget).toBe(10);
    expect(l.lajuDibutuhkan).toBeNull();
    expect(Number.isFinite(l.proyeksi)).toBe(true);
    expect(l.proyeksi).toBe(90);
    expect(l.status).toBe("sedikit-tertinggal");
  });
  it("tanpa target (null, 0, negatif, NaN): status tanpa-target dan tidak ada angka target karangan", () => {
    for (const t of [null, undefined, 0, -5, Number.NaN]) {
      const l = hitungLaju(5_000_000, t as number | null, "2026-12-08");
      expect(l).toMatchObject({ status: "tanpa-target", target: null, persen: null, sisaTarget: null, lebihTarget: null, lajuDibutuhkan: null, persenProyeksi: null });
      expect(l.omzet).toBe(5_000_000);
      expect(l.proyeksi).toBeCloseTo((5_000_000 / 8) * 31, 6);
    }
  });
  it("omzet nol di tengah bulan: 0%, tertinggal, laju dibutuhkan = target / sisa hari", () => {
    const l = hitungLaju(0, 1_240_000, "2026-12-08");
    expect(l.persen).toBe(0);
    expect(l.status).toBe("tertinggal");
    expect(l.lajuDibutuhkan).toBeCloseTo(1_240_000 / 23, 6);
  });
  it("lebih dari 100%: tercapai, sisa 0, kelebihan dilaporkan, tanpa laju dibutuhkan", () => {
    const l = hitungLaju(150, 100, "2026-12-08");
    expect(l).toMatchObject({ persen: 150, status: "tercapai", sisaTarget: 0, lebihTarget: 50, lajuDibutuhkan: null });
  });
  it("tepat 100% = tercapai", () => {
    expect(hitungLaju(100, 100, "2026-12-08")).toMatchObject({ persen: 100, status: "tercapai", sisaTarget: 0, lebihTarget: 0 });
  });
  it("proyeksi tepat sama dengan target = di jalur; sedikit di bawah (>= 90%) = sedikit tertinggal; < 90% = tertinggal", () => {
    // 8 hari berlalu dari 31: proyeksi = omzet / 8 x 31
    expect(hitungLaju(8_000_000, 31_000_000, "2026-12-08").status).toBe("di-jalur");
    expect(hitungLaju(7_300_000, 31_000_000, "2026-12-08").status).toBe("sedikit-tertinggal"); // proyeksi 28,29 jt = 91%
    expect(hitungLaju(7_000_000, 31_000_000, "2026-12-08").status).toBe("tertinggal");          // proyeksi 27,1 jt = 87%
    // tepat di batas 90%
    expect(hitungLaju(100, 1000, "2026-12-01").proyeksi).toBe(3100);
    expect(hitungLaju(2.9032258064516130, 100, "2026-12-01").status).toBe("sedikit-tertinggal"); // proyeksi ~ 90%
  });
  it("persen satu desimal, bar bisa tahu persen waktu terpakai", () => {
    const l = hitungLaju(1_000, 3_000, "2026-12-08");
    expect(l.persen).toBe(33.3);
    expect(l.persenWaktu).toBe(25.8); // 8/31
  });
  it("bulan kabisat: proyeksi memakai 29 hari", () => {
    const l = hitungLaju(10, 1000, "2028-02-10");
    expect(l.hariDalamBulan).toBe(29);
    expect(l.proyeksi).toBeCloseTo((10 / 10) * 29, 6);
    expect(hitungLaju(10, 1000, "2026-02-10").hariDalamBulan).toBe(28);
    expect(hitungLaju(10, 1000, "2026-04-10").hariDalamBulan).toBe(30);
  });
  it("batas WIB: tanggal yang masuk adalah tanggal WIB (23:30 WIB 31 Des = hari terakhir, bukan Januari)", () => {
    // hariIniWIB mengembalikan 2026-12-31 untuk 2026-12-31T16:30Z; 2026-12-31T17:00Z sudah 2027-01-01 WIB (hari ke-1 Januari).
    const sebelum = hitungLaju(5, 10, new Date(Date.parse("2026-12-31T16:59:59Z") + 7 * 3600_000).toISOString().slice(0, 10));
    const sesudah = hitungLaju(5, 10, new Date(Date.parse("2026-12-31T17:00:00Z") + 7 * 3600_000).toISOString().slice(0, 10));
    expect([sebelum.hariKe, sebelum.sisaHari]).toEqual([31, 0]);
    expect([sesudah.hariKe, sesudah.sisaHari, sesudah.hariDalamBulan]).toEqual([1, 30, 31]);
  });
  it("omzet negatif (retur melebihi penjualan): tidak meledak, 0 pada batang, proyeksi negatif = tertinggal", () => {
    const l = hitungLaju(-500, 1000, "2026-12-08");
    expect(l.status).toBe("tertinggal");
    expect(l.sisaTarget).toBe(1500);
    expect(Number.isFinite(l.persen as number)).toBe(true);
  });
});

describe("bacaTargetOmset (hasil fungsi database dibaca ketat)", () => {
  const dasar = {
    hari: "2026-12-08", awal: "2026-12-01", periode: "2026-12", semua_cabang: true, omzet_total: "1200000.50", omzet_tanpa_cabang: 0,
    dasar: "cabang", target: "5000000.00", omzet_dibandingkan: 1_000_000, omzet_tanpa_target: 200_000.5,
    cabang: [{ id: "c1", nama: "Cabang Satu", omzet: "1000000", trx: 12, target: "5000000" }, { id: "c2", nama: "Cabang Dua", omzet: 200000.5, trx: 3, target: null }],
  };
  it("angka string numeric dari PostgREST dikonversi; target null tetap null", () => {
    const d = bacaTargetOmset(dasar);
    expect(d.omzetTotal).toBe(1200000.5);
    expect(d.target).toBe(5_000_000);
    expect(d.cabang[0]).toMatchObject({ omzet: 1_000_000, target: 5_000_000 });
    expect(d.cabang[1].target).toBeNull();
  });
  it("belum_ada wajib bertarget null; dasar lain wajib bertarget angka", () => {
    expect(() => bacaTargetOmset({ ...dasar, dasar: "belum_ada" })).toThrow(TargetOmsetTidakLengkap);
    expect(() => bacaTargetOmset({ ...dasar, dasar: "perusahaan", target: null })).toThrow(TargetOmsetTidakLengkap);
    expect(bacaTargetOmset({ ...dasar, dasar: "belum_ada", target: null, omzet_dibandingkan: 1_200_000.5, omzet_tanpa_target: 0 }).target).toBeNull();
  });
  it.each([
    ["kosong", null], ["array", []], ["tanpa omzet", { ...dasar, omzet_total: undefined }], ["omzet bukan angka", { ...dasar, omzet_total: "abc" }],
    ["omzet boolean", { ...dasar, omzet_total: true }], ["dasar tak dikenal", { ...dasar, dasar: "lain" }], ["tanggal buruk", { ...dasar, hari: "8 Des" }],
    ["cabang bukan array", { ...dasar, cabang: null }], ["cabang tanpa nama", { ...dasar, cabang: [{ id: "x", omzet: 1, trx: 1, target: null }] }],
    ["semua_cabang bukan boolean", { ...dasar, semua_cabang: "ya" }],
  ])("tidak lengkap: %s", (_n, raw) => {
    expect(() => bacaTargetOmset(raw)).toThrow(TargetOmsetTidakLengkap);
  });
});

describe("susunCabang", () => {
  const c = (nama: string, omzet: number, target: number | null): CabangTarget => ({ id: nama, nama, omzet, trx: 1, target });
  it("yang punya target dulu, paling tertinggal di atas; tanpa target di akhir menurut nama", () => {
    const urut = susunCabang([c("Z tanpa", 5, null), c("B", 80, 100), c("A tanpa", 9, null), c("C", 10, 100), c("D", 120, 100)], "2026-12-08").map((x) => x.nama);
    expect(urut).toEqual(["C", "B", "D", "A tanpa", "Z tanpa"]);
  });
  it("sama persen: menurut nama; tiap baris membawa laju sendiri", () => {
    const baris = susunCabang([c("B", 50, 100), c("A", 50, 100)], "2026-12-08");
    expect(baris.map((x) => x.nama)).toEqual(["A", "B"]);
    expect(baris[0].laju.persen).toBe(50);
  });
});

describe("peran dan teks", () => {
  it("hanya peran yang melihat omzet di Dashboard; Admin Online / staf / dokter / tanpa peran tidak", () => {
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE", "owner"]) expect(bolehLihatTargetOmset(r)).toBe(true);
    for (const r of ["ADMIN_ONLINE", "STAFF", "DOCTOR", "", null, undefined]) expect(bolehLihatTargetOmset(r as string | null)).toBe(false);
  });
  it("tautan isi target hanya untuk yang boleh menulis sales_targets (Owner, Admin, Admin Umum), bukan Finance (hanya baca)", () => {
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "admin"]) expect(bolehIsiTarget(r)).toBe(true);
    for (const r of ["FINANCE", "ADMIN_ONLINE", "STAFF", null]) expect(bolehIsiTarget(r as string | null)).toBe(false);
  });
  it("nama bulan Indonesia", () => {
    expect(namaBulan("2026-12")).toBe("Desember 2026");
    expect(namaBulan("2026-01")).toBe("Januari 2026");
  });
  it("label rentang hari", () => {
    expect(rentangHariLabel("2026-12-08")).toBe("1–8 Des 2026");
    expect(rentangHariLabel("2026-12-01")).toBe("1 Des 2026");
    expect(rentangHariLabel("2027-01-31")).toBe("1–31 Jan 2027");
  });
  it("format rupiah", () => {
    expect(rp(160_356_000)).toBe("Rp 160.356.000");
    expect(rp(-1500)).toBe("-Rp 1.500");
    expect(rpJt(1_872_480_000)).toBe("Rp 1,87 M");
    expect(rpJt(2_000_000_000)).toBe("Rp 2 M");
    expect(rpJt(12_340_000)).toBe("Rp 12,3 jt");
    expect(rpJt(12_000_000)).toBe("Rp 12 jt");
    expect(rpJt(950_000)).toBe("Rp 950.000");
    expect(persenTeks(null)).toBe("—");
    expect(persenTeks(62.4)).toBe("62,4%");
    expect(persenTeks(100)).toBe("100%");
  });
});
