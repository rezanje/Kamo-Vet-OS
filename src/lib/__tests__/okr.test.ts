import { describe, expect, it } from "vitest";
import {
  adalahTanggal, adalahUuid, awalBulan, bacaAngka, bacaBulan, bacaDetail, bacaItem, bacaKatalog, formatNilai, formatProgres, geserBulan, kembaliAman, namaBulan, pesanOkr,
  progresMentah, progresTampil, rataProgres, tanggalPendek, titikTren, validasiItem, validasiTugas, warnaAman, type IsianItem, type ItemOkr,
} from "../okr";

const ok: IsianItem = { nama: "Transaksi per hari", satuan: "transaksi", arah: "naik", jenis: "level", start: 458, target: 518, metricKey: "", cabang: [], param: null, dari: "", sampai: "" };

describe("progres (cermin okr_progres_mentah)", () => {
  it("level naik: (nilai-awal)/(target-awal)", () => {
    expect(progresMentah(458, 518, 488, "naik", "level")).toBeCloseTo(50, 6);
    expect(progresMentah(458, 518, 458, "naik", "level")).toBe(0);
    expect(progresMentah(458, 518, 518, "naik", "level")).toBeCloseTo(100, 6);
    expect(progresMentah(458, 518, 448, "naik", "level")).toBeCloseTo(-16.6667, 3); // di bawah awal = negatif mentah, dijepit saat tampil
  });
  it("level turun: target < awal tetap benar", () => {
    expect(progresMentah(100, 80, 90, "turun", "level")).toBeCloseTo(50, 6);
    expect(progresMentah(100, 80, 70, "turun", "level")).toBeCloseTo(150, 6);
    expect(progresMentah(100, 80, 110, "turun", "level")).toBeCloseTo(-50, 6);
  });
  it("kumulatif naik: nilai/target (rumus sheet)", () => {
    expect(progresMentah(0, 71000, 59199, "naik", "kumulatif")).toBeCloseTo(83.3789, 3);
    expect(progresMentah(null, 100, 50, "naik", "kumulatif")).toBe(50);
    expect(progresMentah(0, 0, 5, "naik", "kumulatif")).toBeNull(); // target 0 tidak dapat dibagi
  });
  it("kumulatif turun memakai rumus level", () => {
    expect(progresMentah(100, 50, 75, "turun", "kumulatif")).toBe(50);
  });
  it("kosong atau awal = target: tidak terhitung (null), bukan NaN", () => {
    expect(progresMentah(10, 10, 12, "naik", "level")).toBeNull();
    expect(progresMentah(10, 20, null, "naik", "level")).toBeNull();
    expect(progresMentah(10, null, 5, "naik", "level")).toBeNull();
    expect(progresMentah(null, 20, 5, "naik", "level")).toBeNull();
  });
  it("tampil dijepit 0..100, null tetap null", () => {
    expect(progresTampil(150)).toBe(100); expect(progresTampil(-20)).toBe(0); expect(progresTampil(33.3)).toBe(33.3); expect(progresTampil(null)).toBeNull();
  });
});

describe("angka dan format", () => {
  it("bacaAngka: koma desimal, titik ribuan, kosong, sampah", () => {
    expect(bacaAngka("1.234,5")).toBe(1234.5);
    expect(bacaAngka("1234.5")).toBe(1234.5);
    expect(bacaAngka("12.345")).toBe(12345);
    expect(bacaAngka("1,54")).toBe(1.54);
    expect(bacaAngka("Rp 26.400.000")).toBe(26400000);
    expect(bacaAngka("-5")).toBe(-5);
    expect(bacaAngka("0")).toBe(0);
    expect(bacaAngka("")).toBeNull(); expect(bacaAngka("  ")).toBeNull(); expect(bacaAngka(null)).toBeNull(); expect(bacaAngka(undefined)).toBeNull();
    for (const bad of ["abc", "1e5", "Infinity", "NaN", "1.2.3,4,5", "--1", "1,,2", "12abc", "0x10"]) expect(bacaAngka(bad), bad).toBeNaN();
    expect(bacaAngka("99999999999999")).toBeNaN(); // di luar batas
  });
  it("formatNilai per satuan", () => {
    expect(formatNilai(67734, "rupiah")).toBe("Rp 67.734");
    expect(formatNilai(87.98, "persen")).toBe("88%");
    expect(formatNilai(1.655, "angka")).toBe("1,66");
    expect(formatNilai(13012, "transaksi")).toBe("13.012");
    expect(formatNilai(null, "rupiah")).toBe("—"); expect(formatNilai(undefined, "angka")).toBe("—"); expect(formatNilai(NaN, "angka")).toBe("—");
    expect(formatProgres(83.38)).toBe("83,4%"); expect(formatProgres(null)).toBe("—");
  });
});

describe("bulan dan tanggal", () => {
  it("awalBulan / geserBulan / namaBulan", () => {
    expect(awalBulan("2026-11")).toBe("2026-11-01"); expect(awalBulan("2026-11-15")).toBe("2026-11-01");
    for (const bad of ["2026-13", "2026-00", "abc", "", null, undefined, 5, "1999-01", "2101-01"]) expect(awalBulan(bad), String(bad)).toBeNull();
    expect(geserBulan("2026-11-01", 1)).toBe("2026-12-01"); expect(geserBulan("2026-12-01", 1)).toBe("2027-01-01"); expect(geserBulan("2026-01-01", -1)).toBe("2025-12-01");
    expect(namaBulan("2026-11-01")).toBe("November 2026"); expect(namaBulan("xx")).toBe("xx");
    expect(tanggalPendek("2026-11-05")).toBe("5 Nov 2026"); expect(tanggalPendek(null)).toBe("—"); expect(tanggalPendek("bukan")).toBe("—");
  });
  it("adalahTanggal menolak tanggal fiktif", () => {
    expect(adalahTanggal("2026-02-28")).toBe(true); expect(adalahTanggal("2026-02-30")).toBe(false); expect(adalahTanggal("2026-13-01")).toBe(false); expect(adalahTanggal("26-1-1")).toBe(false);
  });
  it("adalahUuid", () => { expect(adalahUuid("11111111-1111-4111-8111-111111111111")).toBe(true); expect(adalahUuid("x")).toBe(false); expect(adalahUuid(null)).toBe(false); });
});

describe("validasi isian Objective/KR", () => {
  it("lolos", () => { expect(validasiItem(ok, "2026-11-01")).toBeNull(); });
  it("target = awal ditolak", () => { expect(validasiItem({ ...ok, target: 458 }, "2026-11-01")).toMatch(/berbeda/); });
  it("angka tidak valid ditolak", () => {
    expect(validasiItem({ ...ok, start: NaN }, "2026-11-01")).toMatch(/awal.*valid/i);
    expect(validasiItem({ ...ok, target: NaN }, "2026-11-01")).toMatch(/Target.*valid/);
    expect(validasiItem({ ...ok, param: NaN }, "2026-11-01")).toMatch(/Ambang/);
  });
  it("awal/target kosong ditolak", () => { expect(validasiItem({ ...ok, target: null }, "2026-11-01")).toMatch(/Target wajib/); expect(validasiItem({ ...ok, start: null }, "2026-11-01")).toMatch(/awal wajib/i); });
  it("arah konsisten dengan awal/target", () => {
    expect(validasiItem({ ...ok, arah: "naik", start: 100, target: 80 }, "2026-11-01")).toMatch(/Arah naik/);
    expect(validasiItem({ ...ok, arah: "turun", start: 80, target: 100 }, "2026-11-01")).toMatch(/Arah turun/);
    expect(validasiItem({ ...ok, arah: "turun", start: 100, target: 80 }, "2026-11-01")).toBeNull();
  });
  it("nama, satuan, jenis, arah", () => {
    expect(validasiItem({ ...ok, nama: " a " }, "2026-11-01")).toMatch(/Nama/);
    expect(validasiItem({ ...ok, nama: "x".repeat(301) }, "2026-11-01")).toMatch(/Nama/);
    expect(validasiItem({ ...ok, satuan: "dolar" }, "2026-11-01")).toMatch(/Satuan/);
    expect(validasiItem({ ...ok, jenis: "lain" }, "2026-11-01")).toMatch(/Jenis/);
    expect(validasiItem({ ...ok, arah: "samping" }, "2026-11-01")).toMatch(/Arah/);
  });
  it("periode metrik harus di dalam bulan dan berurutan", () => {
    expect(validasiItem({ ...ok, dari: "2026-11-08", sampai: "2026-11-21" }, "2026-11-01")).toBeNull();
    expect(validasiItem({ ...ok, dari: "2026-10-31" }, "2026-11-01")).toMatch(/dalam bulan/);
    expect(validasiItem({ ...ok, sampai: "2026-12-01" }, "2026-11-01")).toMatch(/dalam bulan/);
    expect(validasiItem({ ...ok, dari: "2026-11-20", sampai: "2026-11-10" }, "2026-11-01")).toMatch(/sesudah/);
    expect(validasiItem({ ...ok, dari: "2026-02-30" }, "2026-11-01")).toMatch(/tidak valid/);
  });
  it("cabang harus uuid", () => { expect(validasiItem({ ...ok, cabang: ["x"] }, "2026-11-01")).toMatch(/cabang/i); expect(validasiItem({ ...ok, cabang: ["11111111-1111-4111-8111-111111111111"] }, "2026-11-01")).toBeNull(); });
});

describe("validasi tugas", () => {
  it("lolos dan ditolak", () => {
    expect(validasiTugas("Kunjungan toko", "Belum", "2026-11-20", 5)).toBeNull();
    expect(validasiTugas("a", "Belum", "", null)).toMatch(/Judul/);
    expect(validasiTugas("Kunjungan", "Batal", "", null)).toMatch(/Status/);
    expect(validasiTugas("Kunjungan", "Selesai", "20-11-2026", null)).toMatch(/Tenggat/);
    expect(validasiTugas("Kunjungan", "Selesai", "", NaN)).toMatch(/Nilai/);
  });
});

describe("pesan galat dan alamat kembali", () => {
  it("pesanOkr membuang kode", () => {
    expect(pesanOkr("OKR_TARGET: target harus berbeda dari nilai awal.")).toBe("target harus berbeda dari nilai awal.");
    expect(pesanOkr("ERROR: OKR_DITOLAK: butuh hak okr.kelola.")).toBe("butuh hak okr.kelola.");
    expect(pesanOkr("ADMIN_ONLINE_FUNCTION_DENIED")).toMatch(/Admin Online/);
    expect(pesanOkr("permission denied for table okr_objective")).toMatch(/tidak punya hak/);
    expect(pesanOkr("lain")).toBe("lain");
  });
  it("kembaliAman hanya /okr internal", () => {
    expect(kembaliAman("/okr?bulan=2026-11&unit=ALL_PETSHOP")).toBe("/okr?bulan=2026-11&unit=ALL_PETSHOP");
    expect(kembaliAman("/okr/kr/11111111-1111-4111-8111-111111111111")).toBe("/okr/kr/11111111-1111-4111-8111-111111111111");
    for (const bad of ["https://evil.test", "//evil.test", "/okr//evil.test", "/okrx", "/kas-bank", "javascript:alert(1)", "/okr?x=<script>", "", null, 5]) expect(kembaliAman(bad), String(bad)).toBe("/okr");
  });
});

describe("pembaca hasil database tahan data aneh", () => {
  it("bacaItem: nilai tak terduga jadi aman", () => {
    const i = bacaItem({ id: "a", tipe: "kr", nama: "X", bulan: "2026-11-01", satuan: "dolar", arah: "miring", jenis: "x", start_value: "5", target_value: "abc", nilai: "", warna: "ungu", tren: [{ t: "2026-11-01", v: "3" }, { t: "2026-11-02", v: null }], krs: [{ id: "b", nama: "Y" }] });
    expect(i.satuan).toBe("angka"); expect(i.arah).toBe("naik"); expect(i.jenis).toBe("level"); expect(i.start_value).toBe(5); expect(i.target_value).toBeNull(); expect(i.nilai).toBeNull();
    expect(i.warna).toBe("abu"); expect(i.tren).toEqual([{ t: "2026-11-01", v: 3 }, { t: "2026-11-02", v: null }]); expect(i.krs?.[0].nama).toBe("Y");
    expect(warnaAman("hijau")).toBe("hijau");
  });
  it("bacaBulan / bacaDetail / bacaKatalog dengan masukan kosong", () => {
    expect(bacaBulan(null).objectives).toEqual([]); expect(bacaBulan({}).hari_bulan).toBe(30);
    const d = bacaDetail({ item: { id: "k" }, tugas: [{ id: "t", kr_id: "k", judul: "J", status: "Aneh" }], snapshot: [{ tanggal: "2026-11-02", nilai: "7" }], riwayat: [{ id: 3, objek: "kr", aksi: "ubah", at: "2026-11-02T01:00:00Z" }] });
    expect(d.tugas?.[0].status).toBe("Belum"); expect(d.snapshot[0].nilai).toBe(7); expect(d.riwayat[0].dibuat_pada).toBe("2026-11-02T01:00:00Z");
    expect(bacaKatalog(null)).toEqual([]); expect(bacaKatalog([{ key: "k", label: "L", satuan: "x" }])[0].satuan).toBe("angka");
  });
  it("rataProgres dan titikTren", () => {
    const k = (p: number | null) => ({ progres: p }) as ItemOkr;
    expect(rataProgres([k(100), k(50), k(null)])).toBe(75); expect(rataProgres([k(null)])).toBeNull(); expect(rataProgres([])).toBeNull();
    expect(titikTren([{ t: "a", v: 10 }, { t: "b", v: 20 }, { t: "c", v: null }])).toEqual([0, 1]);
    expect(titikTren([{ t: "a", v: 5 }, { t: "b", v: 5 }])).toEqual([0.5, 0.5]); expect(titikTren([])).toEqual([]);
  });
});
