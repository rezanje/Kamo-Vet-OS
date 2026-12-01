import { describe, expect, it, vi } from "vitest";
import { FILTER_PIPELINE_AWAL, SEMUA_TAHAP, type KartuPipeline } from "../marketing-pipeline";
import { barisExcelPipeline, muatJumlahBaru, muatPapan, muatRiwayatPelanggan, muatTindak, pesanGalatPipeline, pindahTahap } from "../marketing-pipeline-server";

const UUID = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b7a";
const KUNCI = "6c1a3a54-2a63-4c8a-8c45-9d6c3a1b2f10";
const tahap = Object.fromEntries(SEMUA_TAHAP.map(t => [t, 0]));
const papan = { hari_ini: "2026-12-01", jendela: 30, total: 0, tahap, terlambat: 0, hari_ini_n: 0, ditampilkan: 0, cabang: [], staf: [], baris: [] };
const tindak = { hari_ini: "2026-12-01", total: 0, terlambat: 0, hari_ini_n: 0, akan_datang: 0, baris: [] };

function klien(hasil: Record<string, { data?: unknown; error?: { code?: string; message?: string } }>) {
  const rpc = vi.fn(async (nama: string, args?: unknown) => { void args; return hasil[nama] ?? { data: null, error: { code: "42883" } }; });
  return { rpc };
}

describe("muatPapan / muatTindak / muatRiwayat / muatJumlahBaru", () => {
  it("papan: satu panggilan; saringan menjadi argumen; periode menjadi tanggal awal; tahap kosong = semua", async () => {
    const c = klien({ marketing_pipeline_daftar: { data: papan } });
    await muatPapan(c, { ...FILTER_PIPELINE_AWAL, cabang: UUID, jenis: "grooming", staf: UUID, periode: 30, hari: 14, cari: "Budi" }, { hariIni: "2026-12-01" });
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc.mock.calls[0]).toEqual(["marketing_pipeline_daftar", {
      p_cabang: UUID, p_cabang_kosong: false, p_jenis: "grooming", p_staf: UUID, p_dari: "2026-11-02", p_sampai: null, p_tahap: null, p_cari: "Budi", p_hari: 14, p_limit: 100,
    }]);
  });
  it("cabang 'kosong' = tanpa cabang; periode semua = tanpa tanggal awal; limit bisa diganti", async () => {
    const c = klien({ marketing_pipeline_daftar: { data: papan } });
    await muatPapan(c, { ...FILTER_PIPELINE_AWAL, cabang: "kosong", periode: 0, tahap: "Booking" }, { limit: 500 });
    expect(c.rpc.mock.calls[0][1]).toMatchObject({ p_cabang: null, p_cabang_kosong: true, p_dari: null, p_tahap: "Booking", p_limit: 500 });
  });
  it("galat: fungsi belum terpasang, ditolak, lainnya -> pesan aman tanpa bocor isi galat; bentuk aneh ditolak", async () => {
    await expect(muatPapan(klien({ marketing_pipeline_daftar: { error: { code: "PGRST202", message: "rahasia" } } }), FILTER_PIPELINE_AWAL)).rejects.toThrow("belum terpasang");
    await expect(muatPapan(klien({ marketing_pipeline_daftar: { error: { message: "MARKETING_DITOLAK: x" } } }), FILTER_PIPELINE_AWAL)).rejects.toThrow("belum diberi akses");
    await expect(muatPapan(klien({ marketing_pipeline_daftar: { error: { message: "ADMIN_ONLINE tidak boleh" } } }), FILTER_PIPELINE_AWAL)).rejects.toThrow("belum diberi akses");
    const e = await muatPapan(klien({ marketing_pipeline_daftar: { error: { code: "XX000", message: "stack rahasia" } } }), FILTER_PIPELINE_AWAL).catch((x: Error) => x);
    expect((e as Error).message).toContain("belum dapat dimuat"); expect((e as Error).message).not.toContain("rahasia");
    await expect(muatPapan(klien({ marketing_pipeline_daftar: { data: { total: 1 } } }), FILTER_PIPELINE_AWAL)).rejects.toThrow("belum dapat dibaca lengkap");
  });
  it("tindak: tidak ikut saringan periode/jenis/tahap (tidak boleh ada yang tersembunyi), jendela dan staf ikut", async () => {
    const c = klien({ marketing_pipeline_tindak: { data: tindak } });
    await muatTindak(c, { ...FILTER_PIPELINE_AWAL, jenis: "grooming", periode: 30, tahap: "Booking", staf: UUID, cabang: UUID, hari: 7 });
    expect(c.rpc.mock.calls[0]).toEqual(["marketing_pipeline_tindak", { p_cabang: UUID, p_cabang_kosong: false, p_staf: UUID, p_depan: 0, p_limit: 200, p_hari: 7 }]);
    await expect(muatTindak(klien({ marketing_pipeline_tindak: { data: { baris: [] } } }), FILTER_PIPELINE_AWAL)).rejects.toThrow();
  });
  it("riwayat: hasil atau {galat}; cabang ditolak = pesan khusus; galat lain = pesan umum", async () => {
    const ok = { hari_ini: "2026-12-01", customer_id: UUID, nama: "A", tahap: null, baris: [] };
    expect(await muatRiwayatPelanggan(klien({ marketing_pipeline_riwayat: { data: ok } }), UUID, 30)).toEqual(ok);
    expect(await muatRiwayatPelanggan(klien({ marketing_pipeline_riwayat: { error: { message: "MARKETING_CABANG_DITOLAK" } } }), UUID, 30)).toEqual({ galat: "Cabang pelanggan ini tidak boleh Anda akses." });
    expect(await muatRiwayatPelanggan(klien({ marketing_pipeline_riwayat: { error: { message: "boom rahasia" } } }), UUID, 30)).toEqual({ galat: "Riwayat pelanggan belum dapat dimuat." });
    expect(await muatRiwayatPelanggan(klien({ marketing_pipeline_riwayat: { data: { aneh: 1 } } }), UUID, 30)).toEqual({ galat: "Riwayat pelanggan belum dapat dibaca lengkap." });
  });
  it("jumlah Baru: dari fungsi ringkas; galat/bentuk aneh = null (kolom menampilkan 'belum dapat dihitung')", async () => {
    expect(await muatJumlahBaru(klien({ marketing_followup_ringkas: { data: { lama: 1, grooming: 2, hari_ini: 3, baru: 4 } } }))).toEqual({ lama: 1, grooming: 2, hari_ini: 3, baru: 4 });
    expect(await muatJumlahBaru(klien({ marketing_followup_ringkas: { error: { message: "x" } } }))).toBeNull();
    expect(await muatJumlahBaru(klien({ marketing_followup_ringkas: { data: { lama: 1 } } }))).toBeNull();
    expect(await muatJumlahBaru({ rpc: async () => { throw new Error("jaringan"); } })).toBeNull();
  });
});

describe("pindahTahap", () => {
  const dasar = { customerId: UUID, kunci: KUNCI, ke: "Booking" as const, tanggalBooking: "2026-12-05", tindakLanjut: "", hasil: "" as const, catatan: "  janji  " };
  it("argumen RPC: Booking membawa tanggal; tindak lanjut/hasil hanya untuk Menjawab; catatan dipangkas; kunci dibawa", async () => {
    const c = klien({ marketing_pipeline_move: { data: { already_applied: false } } });
    expect(await pindahTahap(c, dasar, "2026-12-01")).toEqual({ ok: true, sudahAda: false });
    expect(c.rpc.mock.calls[0][1]).toEqual({ p_customer_id: UUID, p_ke: "Booking", p_tanggal_booking: "2026-12-05", p_tindak_lanjut: null, p_catatan: "janji", p_request_key: KUNCI, p_hasil: null });
    await pindahTahap(c, { ...dasar, ke: "Menjawab", tanggalBooking: "2026-12-05", tindakLanjut: "2026-12-08", hasil: "Nanti", catatan: "" }, "2026-12-01");
    expect(c.rpc.mock.calls[1][1]).toEqual({ p_customer_id: UUID, p_ke: "Menjawab", p_tanggal_booking: null, p_tindak_lanjut: "2026-12-08", p_catatan: null, p_request_key: KUNCI, p_hasil: "Nanti" });
    await pindahTahap(c, { ...dasar, ke: "Tidak berminat", tindakLanjut: "2026-12-08", hasil: "Nanti" }, "2026-12-01");
    expect(c.rpc.mock.calls[2][1]).toMatchObject({ p_ke: "Tidak berminat", p_tanggal_booking: null, p_tindak_lanjut: null, p_hasil: null });
  });
  it("sudah diterapkan (kunci sama) dilaporkan sebagai sudahAda", async () => {
    const c = klien({ marketing_pipeline_move: { data: { already_applied: true } } });
    expect(await pindahTahap(c, dasar, "2026-12-01")).toEqual({ ok: true, sudahAda: true });
  });
  it("validasi lebih dulu: database tidak dipanggil bila isian salah atau uuid rusak", async () => {
    const c = klien({ marketing_pipeline_move: { data: {} } });
    expect(await pindahTahap(c, { ...dasar, tanggalBooking: "" }, "2026-12-01")).toEqual({ ok: false, pesan: "Isi tanggal booking." });
    expect(await pindahTahap(c, { ...dasar, ke: "Menjawab", hasil: "Nanti", tindakLanjut: "" }, "2026-12-01")).toMatchObject({ ok: false });
    expect((await pindahTahap(c, { ...dasar, customerId: "x" }, "2026-12-01")).ok).toBe(false);
    expect((await pindahTahap(c, { ...dasar, kunci: "x" }, "2026-12-01")).ok).toBe(false);
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("galat database dipetakan ke pesan Indonesia tanpa bocor; galat tak dikenal = pesan umum; exception = pesan umum", async () => {
    const pesan = async (message: string) => (await pindahTahap(klien({ marketing_pipeline_move: { error: { message } } }), dasar, "2026-12-01") as { pesan: string }).pesan;
    expect(await pesan("MARKETING_DITOLAK: x")).toContain("belum diberi akses");
    expect(await pesan("MARKETING_CABANG_DITOLAK: x")).toContain("tidak boleh Anda akses");
    expect(await pesan("MARKETING_KUNCI_DIPAKAI")).toContain("Muat ulang");
    expect(await pesan("MARKETING_PIPELINE_TUTUP: sudah ditutup")).toContain("sudah ditutup");
    expect(await pesan("MARKETING_PIPELINE_TRANSISI: dari A ke B")).toContain("tidak diizinkan");
    expect(await pesan("MARKETING_PIPELINE_BELUM_ADA")).toContain("belum ada di pipeline");
    expect(await pesan("MARKETING_PIPELINE_BOOKING_RENTANG")).toContain("60 hari");
    expect(await pesan("MARKETING_PIPELINE_TINDAK_RENTANG")).toContain("180 hari");
    expect(await pesan("ADMIN_ONLINE")).toContain("belum diberi akses");
    expect(await pesan("stack rahasia")).toBe("Belum bisa disimpan. Muat ulang halaman lalu coba lagi.");
    expect(pesanGalatPipeline(undefined)).toBe("Belum bisa disimpan. Muat ulang halaman lalu coba lagi.");
    const rusak = { rpc: async () => { throw new Error("jaringan"); } };
    expect(await pindahTahap(rusak, dasar, "2026-12-01")).toEqual({ ok: false, pesan: "Belum bisa disimpan. Muat ulang halaman lalu coba lagi." });
  });
});

describe("barisExcelPipeline", () => {
  const kartu = (o: Partial<KartuPipeline> = {}): KartuPipeline => ({
    customer_id: "c1", pet_id: null, nama: "Budi", hewan: ["Mochi", "Luna"], cabang_id: null, cabang: null, jenis: "grooming", tahap: "Menjawab", tahap_simpan: "Menjawab", hasil: "Tertarik", percobaan: null,
    tanggal_booking: null, tindak_lanjut: "2026-11-28", terlambat_hari: 3, terakhir_at: "2026-11-25T03:00:00Z", mulai_at: "2026-11-20T20:00:00Z", oleh_id: "u1", oleh: "Staf A", datang_at: null, kontak: 2, catatan: "bayi kucing", ...o,
  });
  it("kolom, tanggal WIB, terlambat hanya bila positif, tanpa cabang berlabel", () => {
    expect(barisExcelPipeline(kartu())).toEqual(["Menjawab", "Budi", "Mochi, Luna", "Tanpa cabang", "Grooming", "Tertarik", "", "", "2026-11-28", 3, "2026-11-21", "2026-11-25", "", "Staf A", 2, "bayi kucing"]);
    expect(barisExcelPipeline(kartu({ terlambat_hari: 0 }))[9]).toBe(""); expect(barisExcelPipeline(kartu({ terlambat_hari: null }))[9]).toBe("");
    expect(barisExcelPipeline(kartu({ percobaan: 2, tahap: "Dihubungi", datang_at: "2026-12-01T05:00:00Z" })).slice(6, 7)).toEqual([2]);
    expect(barisExcelPipeline(kartu({ datang_at: "2026-12-01T05:00:00Z" }))[12]).toBe("2026-12-01");
  });
  it("teks rumus diberi petik (anti injeksi rumus Excel) di nama, hewan, cabang, staf, catatan; karakter kontrol dibuang", () => {
    const r = barisExcelPipeline(kartu({ nama: "=HYPERLINK(\"x\")", hewan: ["+cmd"], cabang: "-SUM(A1)", oleh: "@x", catatan: "\u0001=evil\u0008" }));
    expect(r[1]).toBe("'=HYPERLINK(\"x\")"); expect(r[2]).toBe("'+cmd"); expect(r[3]).toBe("'-SUM(A1)"); expect(r[13]).toBe("'@x"); expect(r[15]).toBe("'=evil");
  });
  it("TIDAK memuat nomor HP walau data mentahnya membawanya", () => {
    const k = { ...kartu(), hp: "0812-3456-7890", wa: "6281234567890", phone: "0812" } as unknown as KartuPipeline;
    const teks = JSON.stringify(barisExcelPipeline(k));
    expect(teks).not.toMatch(/0812|6281234567890/);
    expect(barisExcelPipeline(k)).toHaveLength(16);
  });
});
