import { describe, expect, it } from "vitest";
import { bacaLaporanOrder, parseDaftar, parseHasilAksi, parseLaporan, pesanGalatRpc, pesanLaporan } from "@/lib/opname-laporan";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const qty = { jumlah_barang: 2, jumlah_dihitung: 2, jumlah_belum_dihitung: 0, jumlah_minus: 1, jumlah_plus: 1, jumlah_sama: 0, qty_minus: 2, qty_plus: 4, jumlah_bendera: 0, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null };
const nilai = { hpp_minus: -200, hpp_plus: 448, hpp_neto: 248, jual_minus: -2000, jual_plus: 4000, jual_neto: 2000, jumlah_hpp_kosong: 0 };
const baris = (withNilai: boolean) => ({
  item_id: U(5), kode: "A", nama: "Barang A", satuan: "PCS", qty_sistem: 10, qty_fisik: 8, selisih: -2, stok_saat_simpan: 10, terjual_sejak_kunci: 0, masuk_sejak_kunci: 0, dikunci_at: null, belum_dihitung: false, bendera: [],
  ...(withNilai ? { hpp_satuan: 100, nilai_hpp: -200, hpp_sumber: "FIFO lapisan sekarang", harga_jual: 1000, nilai_jual: -2000 } : {}),
});
const revisi = (withNilai: boolean) => ({ nomor: 1, jenis: "simpan", tanggal: "2026-12-04", alasan: null, disimpan_oleh_nama: "Owner Fiktif", disimpan_at: "2026-12-04T03:00:00Z", ringkasan: qty, ...(withNilai ? { ringkasan_nilai: nilai } : {}) });
const laporan = (withNilai: boolean) => ({
  nilai_terlihat: withNilai,
  laporan: { id: U(1), order_id: U(2), no_opname: "OPO.1", no_bukti: "LSP.00001", tanggal: "2026-12-04", status: "aktif", revisi_terakhir: 1, warehouse_id: U(3), gudang: "Gudang", cabang: "Cabang", dibuat_oleh_nama: "Owner Fiktif", dibuat_at: "2026-12-04T03:00:00Z", batal_at: null, batal_oleh_nama: null, batal_alasan: null },
  revisi_daftar: [revisi(withNilai)], revisi: revisi(withNilai), baris: [baris(withNilai)],
});

describe("parseLaporan", () => {
  it("jawaban Owner/Finance (dengan nilai) diterima", () => { expect(parseLaporan(laporan(true))?.laporan.no_bukti).toBe("LSP.00001"); });
  it("jawaban peran lain (tanpa nilai) diterima", () => { expect(parseLaporan(laporan(false))?.nilai_terlihat).toBe(false); });
  it("peran tanpa hak nilai yang menerima kolom nilai pada baris DITOLAK (tidak ditampilkan)", () => {
    const j = laporan(false) as unknown as { baris: Record<string, unknown>[] };
    j.baris[0].nilai_hpp = -200;
    expect(parseLaporan(j)).toBeNull();
  });
  it("peran tanpa hak nilai yang menerima ringkasan_nilai (revisi / daftar revisi) DITOLAK", () => {
    const a = laporan(false) as unknown as { revisi: Record<string, unknown> };
    a.revisi.ringkasan_nilai = nilai;
    expect(parseLaporan(a)).toBeNull();
    const b = laporan(false) as unknown as { revisi_daftar: Record<string, unknown>[] };
    b.revisi_daftar[0].ringkasan_nilai = nilai;
    expect(parseLaporan(b)).toBeNull();
  });
  it("bentuk tidak dikenal ditolak: kosong, string, status asing, uuid rusak, angka NaN", () => {
    for (const bad of [null, undefined, "x", [], {}, { ...laporan(true), nilai_terlihat: "ya" }]) expect(parseLaporan(bad)).toBeNull();
    const st = laporan(true) as unknown as { laporan: Record<string, unknown> };
    st.laporan.status = "hapus"; expect(parseLaporan(st)).toBeNull();
    const id = laporan(true) as unknown as { laporan: Record<string, unknown> };
    id.laporan.id = "bukan-uuid"; expect(parseLaporan(id)).toBeNull();
    const nan = laporan(true) as unknown as { baris: Record<string, unknown>[] };
    nan.baris[0].qty_sistem = Number.NaN; expect(parseLaporan(nan)).toBeNull();
  });
});

describe("parseDaftar / parseHasilAksi", () => {
  it("daftar valid dan rusak", () => {
    const row = { laporan_id: U(1), order_id: U(2), no_opname: "OPO.1", no_bukti: "LSP.00001", tanggal: "2026-12-04", status: "aktif", revisi_terakhir: 1, warehouse_id: U(3), gudang: "G", cabang: "C", disimpan_at: "2026-12-04T03:00:00Z", ringkasan: qty };
    expect(parseDaftar({ total: 1, baris: [row] })?.total).toBe(1);
    expect(parseDaftar({ total: 1, baris: [{ ...row, status: "?" }] })).toBeNull();
    expect(parseDaftar({ total: "1", baris: [] })).toBeNull();
  });
  it("hasil aksi", () => {
    expect(parseHasilAksi({ laporan_id: U(1), no_bukti: "LSP.00001", status: "aktif" })?.no_bukti).toBe("LSP.00001");
    expect(parseHasilAksi({ laporan_id: "x", no_bukti: "LSP.00001", status: "aktif" })).toBeNull();
    expect(parseHasilAksi(null)).toBeNull();
  });
});

describe("pesan", () => {
  it("kode bisnis dikenal dilepas dari awalan; lainnya null", () => {
    expect(pesanLaporan("OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh mengubah laporan SO sebagian.")).toBe("Hanya Owner yang boleh mengubah laporan SO sebagian.");
    expect(pesanLaporan("duplicate key value violates unique constraint")).toBeNull();
    expect(pesanLaporan(undefined)).toBeNull();
  });
  it("galat RPC: kode bisnis diteruskan; galat teknis tidak bocor", () => {
    expect(pesanGalatRpc({ code: "42501", message: "OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner." })).toBe("Hanya Owner.");
    expect(pesanGalatRpc({ code: "42501", message: "Akses ditolak" })).toContain("tidak punya hak");
    expect(pesanGalatRpc({ code: "P0001", message: "Opname tidak terbuka. Periksa hasil atau pembatalan asal." })).toBe("Opname tidak terbuka. Periksa hasil atau pembatalan asal.");
    const t = pesanGalatRpc({ code: "XX000", message: "relation public.opname_laporan secret detail" });
    expect(t).not.toContain("secret");
    expect(t).toContain("belum dapat dipastikan");
    expect(pesanGalatRpc(null)).toContain("belum dapat dipastikan");
  });
  it("PR #662: simpan laporan oleh akun yang bukan petugas saat SO mewajibkan petugas: kalimat petugas diteruskan, bukan kalimat umum 'tidak punya hak'", () => {
    const wajib = "OPNAME_PETUGAS_WAJIB: SO ini mewajibkan petugas. Akun kamu bukan petugas yang ditugaskan untuk barang ini; minta penanggung jawab menugaskanmu dulu.";
    expect(pesanLaporan(wajib)).toBe("SO ini mewajibkan petugas. Akun kamu bukan petugas yang ditugaskan untuk barang ini; minta penanggung jawab menugaskanmu dulu.");
    expect(pesanGalatRpc({ code: "42501", message: wajib })).toContain("SO ini mewajibkan petugas");
    expect(pesanGalatRpc({ code: "42501", message: wajib })).not.toContain("tidak punya hak");
    expect(pesanGalatRpc({ code: "23514", message: "OPNAME_BUKA_ALASAN: alasan wajib" })).toContain("belum dapat dipastikan");
  });
});

describe("bacaLaporanOrder", () => {
  const db = (res: { data?: unknown; error?: { code?: string; message?: string } | null }) => ({ rpc: async () => ({ data: res.data ?? null, error: res.error ?? null }) }) as never;
  it("laporan ada -> objek; tidak ada/tidak boleh (42501) -> null; fungsi belum terpasang -> null", async () => {
    expect((await bacaLaporanOrder(db({ data: laporan(true) }), U(2)))?.laporan.id).toBe(U(1));
    expect(await bacaLaporanOrder(db({ error: { code: "42501", message: "x" } }), U(2))).toBeNull();
    expect(await bacaLaporanOrder(db({ error: { code: "PGRST202", message: "missing" } }), U(2))).toBeNull();
    expect(await bacaLaporanOrder(db({ error: { code: "42883", message: "missing" } }), U(2))).toBeNull();
  });
  it("galat lain atau jawaban rusak -> throw (tidak dianggap 'tidak ada laporan')", async () => {
    await expect(bacaLaporanOrder(db({ error: { code: "XX000", message: "boom" } }), U(2))).rejects.toThrow("belum dapat dipastikan");
    await expect(bacaLaporanOrder(db({ data: { aneh: 1 } }), U(2))).rejects.toThrow("belum dapat dipastikan");
  });
  it("memanggil baca_opname_laporan dengan order dan revisi", async () => {
    const calls: unknown[] = [];
    await bacaLaporanOrder({ rpc: async (n: string, p: unknown) => { calls.push([n, p]); return { data: laporan(true), error: null }; } } as never, U(2), 3);
    expect(calls).toEqual([["baca_opname_laporan", { p_laporan_id: null, p_order_id: U(2), p_revisi: 3 }]]);
  });
});
