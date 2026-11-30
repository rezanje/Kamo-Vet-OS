// OKR & Task Manager (permintaan Aldi, 30 Nov 2026): logika progres, angka otomatis, periode, rekap tugas, dan pagar migrasi.
// Perilaku database (data awal, RLS, fungsi tulis) diuji di PostgreSQL sungguhan: scripts/test-okr-task-manager-postgres.py.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bacaAngkaIsian, bacaPeriodeOkr, bacaSumber, bolehOkr, hitungBaris, hitungProgres, nilaiOtomatis, proyeksiAkhirBulan, rapikanPic,
  rekapPerPic, rekapTugas, rentangBulan, SUMBER_OKR, SUMBER_OTOMATIS, tugasTerlambat, ukuranMenumpuk, validasiTautan, warnaProgres,
  type BarisTugas,
} from "../okr";
import { pesanGalatOkr } from "../okr-server";
import { bacaRingkasan } from "../ringkasan-transaksi";
import { mentah } from "./fixtures/ringkasan-mentah";

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/20261222000000_okr_task_manager.sql"), "utf8");

describe("progres = (berjalan − awal) ÷ (target − awal), 0–100%", () => {
  it("cocok dengan dashboard lama (screenshot Aldi, Nov 2026)", () => {
    expect(hitungProgres(62853, 68500, 67734)!.toFixed(2)).toBe("86.44"); // ALL PETSHOP rata-rata transaksi
    expect(hitungProgres(14248, 15672, 13012)).toBe(0);                  // ALL PETSHOP jumlah customer (di bawah awal)
    expect(hitungProgres(385752, 405040, 284124)).toBe(0);               // ALL KLINIK rata-rata transaksi
    expect(hitungProgres(2164, 2380, 2416)).toBe(100);                   // ALL KLINIK jumlah customer (lewat target)
  });
  it("target turun, target = awal, angka kosong", () => {
    expect(hitungProgres(60, 50, 55)).toBe(50);
    expect(hitungProgres(10, 10, 10)).toBe(100);
    expect(hitungProgres(10, 10, 9)).toBe(0);
    expect(hitungProgres(null, 100, 25)).toBe(25);
    expect(hitungProgres(0, null, 5)).toBeNull();
    expect(hitungProgres(0, 100, null)).toBeNull();
  });
  it("warna", () => {
    expect([warnaProgres(null), warnaProgres(10), warnaProgres(50), warnaProgres(86)]).toEqual(["abu", "merah", "kuning", "hijau"]);
  });
});

describe("periode bulan OKR (WIB)", () => {
  it("bulan berjalan dipotong sampai hari ini, bulan lewat penuh, bulan depan belum", () => {
    expect(rentangBulan(2026, 11, "2026-11-30")).toEqual({ dari: "2026-11-01", sampai: "2026-11-30", hariBerjalan: 30, hariSebulan: 30, status: "berjalan" });
    expect(rentangBulan(2026, 11, "2026-11-08")).toMatchObject({ sampai: "2026-11-08", hariBerjalan: 8, status: "berjalan" });
    expect(rentangBulan(2026, 10, "2026-11-08")).toMatchObject({ dari: "2026-10-01", sampai: "2026-10-31", hariBerjalan: 31, status: "lewat" });
    expect(rentangBulan(2026, 12, "2026-11-30")).toMatchObject({ hariBerjalan: 0, status: "belum" });
    expect(rentangBulan(2028, 2, "2029-01-01").hariSebulan).toBe(29);
  });
  it("periode dari URL: tidak valid = bulan ini", () => {
    expect(bacaPeriodeOkr("2026", "9", "2026-11-30")).toEqual({ tahun: 2026, bulan: 9 });
    expect(bacaPeriodeOkr("abc", "13", "2026-11-30")).toEqual({ tahun: 2026, bulan: 11 });
    expect(bacaPeriodeOkr(["2025"], ["0"], "2026-11-30")).toEqual({ tahun: 2025, bulan: 11 });
  });
});

describe("angka otomatis dari ringkasan transaksi", () => {
  const r = bacaRingkasan(mentah());
  it("Petshop/Klinik/gabungan memakai bagian yang benar", () => {
    expect(nilaiOtomatis("petshop_rata_trx", r, 10)).toBe(110000);   // 1.100.000 ÷ 10
    expect(nilaiOtomatis("petshop_trx", r, 10)).toBe(10);
    expect(nilaiOtomatis("petshop_trx_per_hari", r, 4)).toBe(2.5);
    expect(nilaiOtomatis("klinik_rata_trx", r, 10)).toBe(150000);    // 1.200.000 ÷ 8
    expect(nilaiOtomatis("klinik_trx", r, 10)).toBe(8);
    expect(nilaiOtomatis("klinik_kedatangan", r, 10)).toBe(4);
    expect(nilaiOtomatis("klinik_kedatangan_per_hari", r, 2)).toBe(2);
    expect(nilaiOtomatis("klinik_pelanggan_baru", r, 10)).toBe(1);
    expect(nilaiOtomatis("grup_omzet", r, 10)).toBe(2_300_000);
    expect(nilaiOtomatis("grup_pelanggan", r, 10)).toBe(6);
    expect(nilaiOtomatis("petshop_omzet_per_hari", r, 0)).toBeNull();
  });
  it("hitungBaris: manual, otomatis + perkiraan akhir bulan, cadangan bila ringkasan tidak ada", () => {
    const rentang = rentangBulan(2026, 11, "2026-11-10");
    expect(hitungBaris({ nilai_awal: 0, target: 20, nilai_manual: 5, sumber: "manual" }, r, rentang))
      .toEqual({ berjalan: 5, otomatis: false, cadangan: false, progres: 25, proyeksi: null });
    const oto = hitungBaris({ nilai_awal: 0, target: 30, nilai_manual: 999, sumber: "petshop_trx" }, r, rentang);
    expect(oto).toMatchObject({ berjalan: 10, otomatis: true, cadangan: false, proyeksi: 30 });
    expect(oto.progres).toBeCloseTo(33.333, 2);
    expect(hitungBaris({ nilai_awal: 0, target: 30, nilai_manual: 999, sumber: "petshop_rata_trx" }, r, rentang).proyeksi).toBeNull();
    expect(hitungBaris({ nilai_awal: 0, target: 1000, nilai_manual: 500, sumber: "petshop_trx" }, null, rentang))
      .toMatchObject({ berjalan: 500, otomatis: false, cadangan: true, progres: 50 });
  });
  it("menumpuk vs rata-rata; proyeksi hanya bulan berjalan", () => {
    expect(ukuranMenumpuk("petshop_trx")).toBe(true);
    expect(ukuranMenumpuk("klinik_rata_trx")).toBe(false);
    expect(ukuranMenumpuk("petshop_trx_per_hari")).toBe(false);
    expect(ukuranMenumpuk("manual")).toBe(false);
    expect(proyeksiAkhirBulan(100, rentangBulan(2026, 10, "2026-11-30"))).toBeNull();
  });
});

describe("tugas", () => {
  const t = (status: BarisTugas["status"], tenggat: string | null, pic: string | null = "Andri"): BarisTugas => ({
    id: Math.random().toString(), tahun: 2026, bulan: 11, key_result_id: null, kode_kr_lama: null, tugas: "x", pic, status, tenggat,
    tenggat_teks: null, laporan: null, tautan: null, urutan: 0,
  });
  it("terlambat = belum selesai & tenggat lewat (Tidak selesai dihitung sendiri)", () => {
    expect(tugasTerlambat(t("Dalam Proses", "2026-11-20"), "2026-11-30")).toBe(true);
    expect(tugasTerlambat(t("Belum Dimulai", "2026-11-30"), "2026-11-30")).toBe(false);
    expect(tugasTerlambat(t("Selesai", "2026-11-01"), "2026-11-30")).toBe(false);
    expect(tugasTerlambat(t("Tidak selesai", "2026-11-01"), "2026-11-30")).toBe(false);
    expect(tugasTerlambat(t("Dalam Proses", null), "2026-11-30")).toBe(false);
  });
  it("rekap & per PIC (huruf besar disatukan)", () => {
    const xs = [t("Selesai", null, "ANDRI"), t("Selesai", null, "andri"), t("Dalam Proses", "2026-11-01", "Faizal"), t("Tidak selesai", null, null)];
    expect(rekapTugas(xs, "2026-11-30")).toEqual({ total: 4, selesai: 2, proses: 1, belum: 0, tidak: 1, terlambat: 1 });
    expect(rekapPerPic(xs, "2026-11-30").map((x) => `${x.pic}:${x.rekap.total}`)).toEqual(["Andri:2", "(tanpa PIC):1", "Faizal:1"]);
    expect(rapikanPic("  nisa  ")).toBe("Nisa");
    expect(rapikanPic(" ")).toBeNull();
  });
});

describe("isian form", () => {
  it("angka: bentuk baku, koma desimal, titik ribuan jelas, kosong, salah", () => {
    expect(bacaAngkaIsian("68500")).toBe(68500);
    expect(bacaAngkaIsian("1.54")).toBe(1.54);
    expect(bacaAngkaIsian("1,54")).toBe(1.54);
    expect(bacaAngkaIsian("35.500.000")).toBe(35_500_000);
    expect(bacaAngkaIsian("Rp 1.234.567,5")).toBe(1_234_567.5);
    expect(bacaAngkaIsian("")).toBeNull();
    expect(bacaAngkaIsian("12abc")).toBeNaN();
  });
  it("tautan hanya http(s); sumber asing = manual; peran", () => {
    expect(validasiTautan("https://drive.google.com/x")).toBe("https://drive.google.com/x");
    expect(validasiTautan("javascript:alert(1)")).toBe("");
    expect(validasiTautan(" ")).toBeNull();
    expect(bacaSumber("klinik_trx")).toBe("klinik_trx");
    expect(bacaSumber("drop table")).toBe("manual");
    expect(["OWNER", "admin", "ADMIN_UMUM", "FINANCE"].every(bolehOkr)).toBe(true);
    expect(["STAFF", "DOCTOR", "ADMIN_ONLINE", "", null].some(bolehOkr)).toBe(false);
  });
  it("pesan galat database dibersihkan dari kode", () => {
    expect(pesanGalatOkr({ message: "OKR_MASIH_DIPAKAI: objective ini masih punya key result. Hapus dulu." })).toBe("objective ini masih punya key result. Hapus dulu.");
    expect(pesanGalatOkr({ message: "permission denied", code: "42501" })).toBe("Akun ini tidak berhak mengubah OKR.");
    expect(pesanGalatOkr(null)).toBe("Perubahan belum tersimpan. Coba lagi.");
  });
});

describe("migrasi 20261222000000_okr_task_manager.sql", () => {
  const tanpaKomentar = SQL.replace(/--.*$/gm, "");
  it("daftar sumber di cek constraint == SUMBER_OKR (kedua tabel)", () => {
    const blok = [...SQL.matchAll(/constraint okr_(objectives|key_results)_sumber_ck check \(sumber in \(([\s\S]*?)\)\)/g)];
    expect(blok).toHaveLength(2);
    for (const b of blok) {
      const isi = [...b[2].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
      expect(isi.sort()).toEqual([...SUMBER_OKR].sort());
    }
    expect(Object.keys(SUMBER_OTOMATIS)).toHaveLength(SUMBER_OKR.length - 1);
  });
  it("satu transaksi, lock_timeout, pagar Admin Online, tanpa hak tulis tabel untuk klien", () => {
    expect(SQL.split("\n").slice(0, 4).join("\n").toLowerCase()).toContain("apply as one transaction");
    expect(SQL).toContain("set local lock_timeout = '5s';");
    expect(tanpaKomentar).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(SQL.trimEnd().endsWith("select admin_online_private.guard_all();\nselect admin_online_private.fence_all();")).toBe(true);
    expect(tanpaKomentar).not.toMatch(/grant\s+(all|insert|update|delete)[^;]*\bto\s+authenticated/i);
    expect(tanpaKomentar).not.toMatch(/\bdrop table\b|\btruncate\b|\bdelete from public\.(?!okr_)/i);
    for (const f of ["okr_simpan", "okr_hapus"]) {
      expect(SQL).toMatch(new RegExp(`create function public\\.${f}\\([^)]*\\)[^$]*security definer set search_path = ''`));
      expect(SQL).toMatch(new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon, service_role;`));
    }
    expect((SQL.match(/perform admin_online_private\.deny_admin_online\(\);/g) ?? []).length).toBe(2);
  });
  it("peran yang boleh == PERAN_OKR; data awal dari sheet dicek jumlahnya; sub-menu laporan.okr", () => {
    expect(SQL).toContain("v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')");
    expect(SQL).toContain("v_o <> 19 or v_k <> 55 or v_t <> 161 or v_tk <> 18");
    expect((SQL.match(/^ \('OKR-\d+'/gm) ?? []).length).toBe(19);
    expect((SQL.match(/^ \('KR-\d+'/gm) ?? []).length).toBe(55);
    expect((SQL.match(/^ \('TSK-\d+'/gm) ?? []).length).toBe(161);
    expect(SQL).not.toContain("TSK-1792659424241, 2026");
    expect(SQL).toMatch(/^\('laporan\.okr','laporan'\)$/m);
    // Hanya 4 objective November yang otomatis.
    expect((SQL.match(/, 2026, 11, 'ALL (PETSHOP|KLINIK)', '[^']+', [\d.]+, [\d.]+, [\d.]+, '(petshop|klinik)_(rata_trx|trx)'/g) ?? []).length).toBe(4);
  });
});
