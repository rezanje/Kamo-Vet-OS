import { describe, expect, it } from "vitest";
import {
  AMBANG_MELEWATI_BATAS_SO_PARSIAL, TAMPILKAN_RUPIAH_SO_PARSIAL_KASIR, melewatiAmbang, muatRingkasanSoParsial, parseRingkasanSoParsial,
} from "@/lib/so-parsial-closing";

// Ringkasan SO PARSIAL di layar tutup shift = INFORMASI saja (baca). Aplikasi tidak menghitung angka: database yang menentukan siapa boleh melihat.
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const qty = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_belum_dihitung: 1, jumlah_minus: 2, jumlah_plus: 1, jumlah_sama: 1, qty_minus: 3, qty_plus: 2, jumlah_bendera: 2, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null };
const nilai = (hppMinus: number) => ({ hpp_minus: hppMinus, hpp_plus: 50_000, hpp_neto: hppMinus + 50_000, jual_minus: -800_000, jual_plus: 70_000, jual_neto: -730_000, jumlah_hpp_kosong: 0 });
const baris = (n: number) => ({
  laporan_id: U(n), order_id: U(n + 100), no_bukti: `LSP.0000${n}`, tanggal: "2026-12-07", gudang: "Gudang toko", cabang: "Toko A", revisi_terakhir: 1, ringkasan: qty,
  barang: [{ kode: "B1", nama: "Whiskas 1kg", satuan: "PCS", selisih: -3 }],
});
const total = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_minus: 2, qty_minus: 3, jumlah_plus: 1, qty_plus: 2, jumlah_bendera: 2 };
const raw = (hppMinus = -600_000) => ({ nilai_terlihat: true, total_laporan: 1, total, nilai: nilai(hppMinus), baris: [baris(1)] });
const rawTanpaNilai = { nilai_terlihat: false, total_laporan: 1, total, baris: [baris(1)] };

describe("parseRingkasanSoParsial", () => {
  it("terbaca lengkap: hitungan, total Rupiah perkiraan, barang tanpa modal", () => {
    const r = parseRingkasanSoParsial(raw())!;
    expect(r.nilaiTerlihat).toBe(true);
    expect(r.totalLaporan).toBe(1);
    expect(r.total.jumlahMinus).toBe(2);
    expect(r.nilai?.hpp_minus).toBe(-600_000);
    expect(r.baris[0].no_bukti).toBe("LSP.00001");
    expect(r.baris[0].barang[0].nama).toBe("Whiskas 1kg");
  });
  it("saklar peran mati: hanya hitungan; jawaban yang tetap memuat nilai DITOLAK", () => {
    const r = parseRingkasanSoParsial(rawTanpaNilai)!;
    expect(r.nilaiTerlihat).toBe(false);
    expect(r.nilai).toBeNull();
    expect(parseRingkasanSoParsial({ ...rawTanpaNilai, nilai: nilai(-1) })).toBeNull();
  });
  it("Rupiah per laporan dan modal/harga per barang tidak pernah diterima (hanya total satu cabang satu hari)", () => {
    expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), ringkasan_nilai: nilai(-1) }] })).toBeNull();
    for (const k of ["nilai_hpp", "hpp_satuan", "harga_jual", "nilai_jual"]) {
      expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), barang: [{ kode: "B1", nama: "x", satuan: "PCS", selisih: -1, [k]: 5 }] }] })).toBeNull();
    }
  });
  it("bentuk tidak dikenal ditolak, bukan ditebak", () => {
    expect(parseRingkasanSoParsial(null)).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), total_laporan: "1" })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: "x" })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), nilai: undefined })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), laporan_id: "bukan-uuid" }] })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), barang: "x" }] })).toBeNull();
  });
  it("laporan yang sama dua kali (revisi) dihitung sekali", () => {
    const r = parseRingkasanSoParsial({ ...raw(), total_laporan: 2, baris: [baris(1), baris(1), baris(2)] })!;
    expect(r.baris.map((b) => b.laporan_id)).toEqual([U(1), U(2)]);
  });
});

describe("batas MELEWATI BATAS (khusus SO parsial)", () => {
  it("konstanta Rp300.000 dan kasir boleh melihat Rupiah (keputusan pemilik 7 Des 2026)", () => {
    expect(AMBANG_MELEWATI_BATAS_SO_PARSIAL).toBe(300_000);
    expect(TAMPILKAN_RUPIAH_SO_PARSIAL_KASIR).toBe(true);
  });
  it("modal kurang SAMA DENGAN atau lebih dari 300.000 = melewati; di bawahnya belum", () => {
    expect(melewatiAmbang(parseRingkasanSoParsial(raw(-300_000))!)).toBe(true);
    expect(melewatiAmbang(parseRingkasanSoParsial(raw(-300_001))!)).toBe(true);
    expect(melewatiAmbang(parseRingkasanSoParsial(raw(-299_999))!)).toBe(false);
    expect(melewatiAmbang(parseRingkasanSoParsial(raw(0))!)).toBe(false);
  });
  it("tanpa nilai (saklar peran mati) tidak pernah melewati batas", () => {
    expect(melewatiAmbang(parseRingkasanSoParsial(rawTanpaNilai)!)).toBe(false);
  });
});

describe("muatRingkasanSoParsial", () => {
  const mk = (res: { data: unknown; error: { code: string; message: string } | null }) => {
    const calls: unknown[] = [];
    return { db: { rpc: async (n: string, p: unknown) => { calls.push([n, p]); return res; } } as never, calls };
  };
  const o = { branchId: U(7), tanggal: "2026-12-07" };
  it("memanggil satu fungsi baca dengan cabang, tanggal, dan batas 10", async () => {
    const { db, calls } = mk({ data: raw(), error: null });
    const r = await muatRingkasanSoParsial(db, o);
    expect(calls).toEqual([["ringkasan_so_parsial_tutup_shift", { p_branch: U(7), p_tanggal: "2026-12-07", p_limit: 10 }]]);
    expect(r).not.toBeNull();
    expect(r).not.toBe("gagal");
  });
  it("fungsi belum terpasang = null (bagian tidak tampil, bukan 'tidak ada SO'); ditolak/galat lain dan jawaban rusak = 'gagal'", async () => {
    expect(await muatRingkasanSoParsial(mk({ data: null, error: { code: "PGRST202", message: "x" } }).db, o)).toBeNull();
    expect(await muatRingkasanSoParsial(mk({ data: null, error: { code: "42883", message: "x" } }).db, o)).toBeNull();
    expect(await muatRingkasanSoParsial(mk({ data: null, error: { code: "42501", message: "ditolak" } }).db, o)).toBe("gagal");
    expect(await muatRingkasanSoParsial(mk({ data: { aneh: 1 }, error: null }).db, o)).toBe("gagal");
  });
  it("jaringan putus atau klien tanpa rpc tidak meruntuhkan halaman", async () => {
    expect(await muatRingkasanSoParsial({ rpc: async () => { throw new Error("net"); } } as never, o)).toBe("gagal");
    expect(await muatRingkasanSoParsial({} as never, o)).toBe("gagal");
  });
  it("tidak membaca operational_alert_settings (alert global tidak disentuh)", async () => {
    const db = { rpc: async () => ({ data: raw(), error: null }), from: () => { throw new Error("tidak boleh membaca tabel"); } };
    expect(await muatRingkasanSoParsial(db as never, o)).not.toBe("gagal");
  });
});
