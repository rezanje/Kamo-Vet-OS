import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AKSI_TAHAP, BATAS_CATATAN_PIPELINE, BOOKING_MAKS_HARI, FILTER_PIPELINE_AWAL, JENDELA_DATANG, KOLOM_EXCEL_PIPELINE, MAKS_PERCOBAAN, SEMUA_TAHAP, TAHAP_BUKA, TAHAP_PAPAN, TAHAP_TUTUP, TINDAK_MAKS_HARI,
  adalahAksiPindah, adalahTahap, awalPeriode, bacaFilterPipeline, bacaHasilPapan, bacaHasilRiwayat, bacaHasilTindak, bacaJumlahBaru, bolehCatatLagi, labelTahap, periksaPindah,
  ringkasHewanKartu, tabDariJenis, tambahHariIso, tautanPipeline, teksPercobaan, teksTindakLanjut, type IsianPindah,
} from "../marketing-pipeline";

const MIGRASI = readFileSync(join(process.cwd(), "supabase/migrations/20261222300000_marketing_pipeline.sql"), "utf8");
const UUID = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b7a";

describe("tahap dan angka sama dengan migrasi (satu sumber kebenaran, tidak boleh bergeser diam-diam)", () => {
  it("angka cfg di SQL = konstanta TS", () => {
    const cfg = (k: string) => Number(new RegExp(`'${k}',\\s*(\\d+)`).exec(MIGRASI)![1]);
    expect(cfg("maks_percobaan")).toBe(MAKS_PERCOBAAN);
    expect(cfg("booking_maks_hari")).toBe(BOOKING_MAKS_HARI);
    expect(cfg("tindak_maks_hari")).toBe(TINDAK_MAKS_HARI);
    expect(cfg("datang_hari")).toBe(Math.max(...JENDELA_DATANG));
  });
  it("daftar tahap tersimpan/tampil di SQL = TS", () => {
    const daftar = (nama: string) => [...new RegExp(`when '${nama}'\\s+then array\\[([^\\]]+)\\]`).exec(MIGRASI)![1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    expect(daftar("tampil")).toEqual(SEMUA_TAHAP.slice());
    expect(daftar("buka")).toEqual(TAHAP_BUKA.slice());
    expect(daftar("akhir")).toEqual(["Selesai", ...TAHAP_TUTUP.map(t => t.id)]);
    expect(daftar("simpan")).toEqual(SEMUA_TAHAP.filter(t => t !== "Datang"));
  });
  it("papan: Baru -> Dihubungi -> Menjawab -> Booking -> Datang -> Selesai; tutup: Tidak berminat, Nomor salah, Tidak menjawab", () => {
    expect(TAHAP_PAPAN.map(t => t.id)).toEqual(["Baru", "Dihubungi", "Menjawab", "Booking", "Datang", "Selesai"]);
    expect(TAHAP_TUTUP.map(t => t.id)).toEqual(["Tidak berminat", "Nomor salah", "Tidak menjawab"]);
    expect(adalahTahap("Datang")).toBe(true); expect(adalahTahap("Baru")).toBe(false); expect(adalahTahap("x")).toBe(false);
    expect(labelTahap("Menjawab")).toBe("Menjawab"); expect(labelTahap("asing")).toBe("asing");
  });
  it("matriks tombol = matriks transisi fungsi database (dari -> ke)", () => {
    const ke = (t: (typeof SEMUA_TAHAP)[number]) => AKSI_TAHAP[t].map(a => a.ke);
    expect(ke("Dihubungi")).toEqual(["Booking", "Menjawab", "Tidak berminat", "Nomor salah", "Tidak menjawab"]);
    expect(ke("Menjawab")).toEqual(["Booking", "Menjawab", "Tidak berminat", "Nomor salah", "Tidak menjawab"]);
    expect(ke("Booking")).toEqual(["Booking", "Menjawab", "Tidak berminat", "Tidak menjawab"]);
    expect(ke("Datang")).toEqual(["Selesai"]);
    for (const t of ["Selesai", "Tidak berminat", "Nomor salah", "Tidak menjawab"] as const) expect(ke(t)).toEqual([]);
    // setiap pasangan di SQL (when 'X' then array[...]) sama dengan tombol
    for (const dari of ["Dihubungi", "Menjawab", "Booking", "Datang"] as const) {
      const sql = [...new RegExp(`when '${dari}'\\s+then array\\[([^\\]]+)\\]`).exec(MIGRASI.slice(MIGRASI.indexOf("v_boleh := case")))![1].matchAll(/'([^']+)'/g)].map(m => m[1]);
      expect(ke(dari).slice().sort()).toEqual(sql.sort());
    }
  });
  it("hanya Booking memakai tanggal booking; hanya Menjawab memakai tindak lanjut; Datang -> Selesai tanpa tanggal", () => {
    const semua = Object.values(AKSI_TAHAP).flat();
    expect(new Set(semua.filter(a => a.tanggal === "booking").map(a => a.ke))).toEqual(new Set(["Booking"]));
    expect(new Set(semua.filter(a => a.tanggal === "tindak").map(a => a.ke))).toEqual(new Set(["Menjawab"]));
    expect(AKSI_TAHAP.Datang[0]).toMatchObject({ ke: "Selesai", tanggal: null });
    expect(adalahAksiPindah("Selesai")).toBe(true); expect(adalahAksiPindah("Datang")).toBe(false); expect(adalahAksiPindah("Dihubungi")).toBe(false); expect(adalahAksiPindah(null)).toBe(false);
  });
  it("catat kontak lagi: semua tahap kecuali Selesai", () => {
    expect(bolehCatatLagi("Menjawab")).toBe(true); expect(bolehCatatLagi("Tidak berminat")).toBe(true); expect(bolehCatatLagi("Selesai")).toBe(false);
  });
});

describe("saringan URL", () => {
  it("bawaan bila kosong; nilai asing kembali ke bawaan (tidak dilempar ke database)", () => {
    expect(bacaFilterPipeline({})).toEqual(FILTER_PIPELINE_AWAL);
    const f = bacaFilterPipeline({ cabang: "x;drop", jenis: "ngawur", staf: "bukan-uuid", periode: "5", hari: "99", tahap: "Baru", cari: "  Bu  di  ", riwayat: "x" });
    expect(f).toEqual({ ...FILTER_PIPELINE_AWAL, cari: "Bu di" });
  });
  it("nilai sah dibaca: cabang uuid/kosong, jenis, staf, periode 0 (semua), hari 7, tahap, riwayat", () => {
    expect(bacaFilterPipeline({ cabang: UUID, jenis: "grooming", staf: UUID, periode: "0", hari: "7", tahap: "Booking", riwayat: UUID }))
      .toMatchObject({ cabang: UUID, jenis: "grooming", staf: UUID, periode: 0, hari: 7, tahap: "Booking", riwayat: UUID });
    expect(bacaFilterPipeline({ cabang: "kosong" }).cabang).toBe("kosong");
    expect(bacaFilterPipeline({ periode: ["180", "30"] }).periode).toBe(180);
    expect(bacaFilterPipeline({ cari: "x".repeat(100) }).cari).toHaveLength(60);
  });
  it("tautan hanya memuat nilai bukan bawaan dan selalu tab=pipeline; bolak-balik stabil", () => {
    expect(tautanPipeline(FILTER_PIPELINE_AWAL)).toBe("/crm/follow-up?tab=pipeline");
    const f = { ...FILTER_PIPELINE_AWAL, cabang: UUID, periode: 0 as const, hari: 14 as const, tahap: "Menjawab" as const, cari: "Budi" };
    const url = tautanPipeline(f);
    expect(url).toBe(`/crm/follow-up?tab=pipeline&cabang=${UUID}&periode=0&hari=14&tahap=Menjawab&cari=Budi`);
    expect(bacaFilterPipeline(Object.fromEntries(new URL("http://x" + url).searchParams))).toEqual(f);
    expect(tautanPipeline(FILTER_PIPELINE_AWAL, { riwayat: UUID })).toBe(`/crm/follow-up?tab=pipeline&riwayat=${UUID}`);
    expect(tautanPipeline({ ...f, riwayat: UUID }, { riwayat: "" })).not.toContain("riwayat");
  });
  it("tanggal: tambahHariIso melewati batas bulan/tahun; awalPeriode 30 hari = 29 hari sebelum hari ini", () => {
    expect(tambahHariIso("2026-12-01", -1)).toBe("2026-11-30"); expect(tambahHariIso("2026-12-31", 1)).toBe("2027-01-01"); expect(tambahHariIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(awalPeriode(30, "2026-12-01")).toBe("2026-11-02"); expect(awalPeriode(0, "2026-12-01")).toBeNull();
  });
  it("jenis -> tab pencatat kontak", () => {
    expect(tabDariJenis("grooming")).toBe("grooming"); expect(tabDariJenis("followup_klinik")).toBe("hari_ini"); expect(tabDariJenis("baru_belum_balik")).toBe("baru");
    expect(tabDariJenis("lama_tidak_balik")).toBe("lama"); expect(tabDariJenis(null)).toBe("lama"); expect(tabDariJenis("asing")).toBe("lama");
  });
});

describe("validasi isian pindah tahap (cermin fungsi database)", () => {
  const H = "2026-12-01";
  const isi = (o: Partial<IsianPindah>): IsianPindah => ({ ke: "Booking", tanggalBooking: "", tindakLanjut: "", hasil: "", catatan: "", ...o });
  it("Booking: tanggal wajib, tidak lewat, paling jauh 60 hari", () => {
    expect(periksaPindah(isi({}), H)).toBe("Isi tanggal booking.");
    expect(periksaPindah(isi({ tanggalBooking: "kemarin" }), H)).toBe("Isi tanggal booking.");
    expect(periksaPindah(isi({ tanggalBooking: "2026-11-30" }), H)).toBe("Tanggal booking tidak boleh sudah lewat.");
    expect(periksaPindah(isi({ tanggalBooking: "2026-12-01" }), H)).toBeNull();
    expect(periksaPindah(isi({ tanggalBooking: "2026-12-04" }), H)).toBeNull();
    expect(periksaPindah(isi({ tanggalBooking: tambahHariIso(H, BOOKING_MAKS_HARI) }), H)).toBeNull();
    expect(periksaPindah(isi({ tanggalBooking: tambahHariIso(H, BOOKING_MAKS_HARI + 1) }), H)).toContain("paling jauh 60 hari");
  });
  it("Menjawab: Nanti wajib tanggal; tanggal tidak lewat dan paling jauh 180 hari; Tertarik boleh tanpa tanggal", () => {
    expect(periksaPindah(isi({ ke: "Menjawab", hasil: "Nanti" }), H)).toBe("Hasil Nanti wajib punya tanggal tindak lanjut.");
    expect(periksaPindah(isi({ ke: "Menjawab", hasil: "Nanti", tindakLanjut: "2026-12-08" }), H)).toBeNull();
    expect(periksaPindah(isi({ ke: "Menjawab", hasil: "Tertarik" }), H)).toBeNull();
    expect(periksaPindah(isi({ ke: "Menjawab" }), H)).toBeNull();
    expect(periksaPindah(isi({ ke: "Menjawab", tindakLanjut: "2026-11-30" }), H)).toBe("Tanggal tindak lanjut tidak boleh sudah lewat.");
    expect(periksaPindah(isi({ ke: "Menjawab", tindakLanjut: tambahHariIso(H, TINDAK_MAKS_HARI) }), H)).toBeNull();
    expect(periksaPindah(isi({ ke: "Menjawab", tindakLanjut: tambahHariIso(H, TINDAK_MAKS_HARI + 1) }), H)).toContain("paling jauh 180 hari");
    expect(periksaPindah(isi({ ke: "Menjawab", tindakLanjut: "bukan tanggal" }), H)).toBe("Tanggal tindak lanjut tidak sah.");
  });
  it("tahap lain tanpa tanggal; catatan maksimal 500 huruf", () => {
    for (const ke of ["Selesai", "Tidak berminat", "Nomor salah", "Tidak menjawab"] as const) expect(periksaPindah(isi({ ke }), H)).toBeNull();
    expect(periksaPindah(isi({ ke: "Selesai", catatan: "x".repeat(BATAS_CATATAN_PIPELINE) }), H)).toBeNull();
    expect(periksaPindah(isi({ ke: "Selesai", catatan: "x".repeat(BATAS_CATATAN_PIPELINE + 1) }), H)).toContain("maksimal 500");
    expect(periksaPindah(isi({ ke: "Selesai", catatan: " ".repeat(600) }), H)).toBeNull();
  });
});

describe("bentuk hasil database dibaca ketat (bentuk tak dikenal = null, tidak menebak)", () => {
  const tahap = Object.fromEntries(SEMUA_TAHAP.map(t => [t, 0]));
  const papan = { hari_ini: "2026-12-01", jendela: 30, total: 1, tahap, terlambat: 0, hari_ini_n: 0, ditampilkan: 1, cabang: [], staf: [], baris: [{ customer_id: "c1", nama: "Budi", tahap: "Menjawab", hewan: [] }] };
  it("papan", () => {
    expect(bacaHasilPapan(papan)).not.toBeNull();
    expect(bacaHasilPapan(null)).toBeNull(); expect(bacaHasilPapan([])).toBeNull(); expect(bacaHasilPapan({ ...papan, baris: "x" })).toBeNull();
    expect(bacaHasilPapan({ ...papan, tahap: { ...tahap, Booking: undefined } })).toBeNull();
    expect(bacaHasilPapan({ ...papan, baris: [{ customer_id: "c1", nama: "Budi", tahap: "Datang?", hewan: [] }] })).toBeNull();
    expect(bacaHasilPapan({ ...papan, total: "1" })).toBeNull();
  });
  it("tindak, riwayat, jumlah baru", () => {
    const tindak = { hari_ini: "2026-12-01", total: 1, terlambat: 1, hari_ini_n: 0, akan_datang: 0, baris: [{ customer_id: "c", nama: "A", tahap: "Dihubungi", tindak_lanjut: "2026-11-30", terlambat_hari: 1 }] };
    expect(bacaHasilTindak(tindak)).not.toBeNull(); expect(bacaHasilTindak({ ...tindak, akan_datang: undefined })).toBeNull();
    expect(bacaHasilTindak({ ...tindak, baris: [{ ...tindak.baris[0], terlambat_hari: "1" }] })).toBeNull();
    const r = { hari_ini: "2026-12-01", customer_id: "c", nama: "A", tahap: null, baris: [] };
    expect(bacaHasilRiwayat(r)).not.toBeNull(); expect(bacaHasilRiwayat({ ...r, tahap: "Ngawur" })).toBeNull(); expect(bacaHasilRiwayat({ ...r, baris: [{ id: "1", ke: "Ngawur", at: "x" }] })).toBeNull();
    expect(bacaJumlahBaru({ lama: 1, grooming: 2, hari_ini: 3, baru: 4 })).toEqual({ lama: 1, grooming: 2, hari_ini: 3, baru: 4 });
    expect(bacaJumlahBaru({ lama: 1 })).toBeNull(); expect(bacaJumlahBaru(null)).toBeNull();
  });
});

describe("teks tampilan", () => {
  it("tindak lanjut: terlambat merah, hari ini kuning, mendatang biasa, tanpa tanggal null", () => {
    expect(teksTindakLanjut("2026-11-28", 3)).toEqual({ teks: "Terlambat 3 hari (28 Nov 2026)", nada: "merah" });
    expect(teksTindakLanjut("2026-12-01", 0)).toEqual({ teks: "Tindak lanjut hari ini", nada: "kuning" });
    expect(teksTindakLanjut("2026-12-04", -3)).toEqual({ teks: "Tindak lanjut 4 Des 2026 (3 hari lagi)", nada: "biasa" });
    expect(teksTindakLanjut(null, null)).toBeNull();
    expect(teksTindakLanjut("2026-12-04", null)?.nada).toBe("biasa");
  });
  it("percobaan ke-N hanya untuk Dihubungi; Tidak menjawab = N kali; hewan ringkas", () => {
    expect(teksPercobaan("Dihubungi", 2)).toBe("Percobaan ke-2 dari 3"); expect(teksPercobaan("Tidak menjawab", 3)).toBe("Tidak diangkat 3 kali");
    expect(teksPercobaan("Menjawab", 2)).toBeNull(); expect(teksPercobaan("Dihubungi", null)).toBeNull();
    expect(ringkasHewanKartu([])).toBe("Hewan tidak tercatat"); expect(ringkasHewanKartu(["Mochi", "Luna"])).toBe("Mochi, Luna");
  });
  it("kolom Excel pipeline tidak memuat nomor HP", () => {
    expect(KOLOM_EXCEL_PIPELINE.join("|").toLowerCase()).not.toMatch(/hp|telepon|nomor|wa\b|whatsapp|phone/);
    expect(KOLOM_EXCEL_PIPELINE).toContain("Terlambat (hari)");
  });
});
