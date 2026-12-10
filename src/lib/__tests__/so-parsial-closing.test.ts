import { describe, expect, it } from "vitest";
import { AMBANG_MELEWATI_BATAS_SO_PARSIAL, bolehBukaDaftarSo, jenisBannerSoParsial, melewatiAmbang, muatRingkasanSoParsial, parseRingkasanSoParsial, selisihBersihJual } from "@/lib/so-parsial-closing";

// Ringkasan SO PARSIAL di layar tutup shift = INFORMASI saja (baca). Rupiah = NILAI JUAL (keputusan Andri 7 Des 2026: modal/HPP tidak dicantumkan untuk peran mana pun).
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const qty = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_belum_dihitung: 1, jumlah_minus: 2, jumlah_plus: 1, jumlah_sama: 1, qty_minus: 3, qty_plus: 2, jumlah_bendera: 2, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null };
const nilai = (jualMinus: number) => ({ jual_minus: jualMinus, jual_plus: 70_000, jual_neto: jualMinus + 70_000 });
const baris = (n: number) => ({
  laporan_id: U(n), order_id: U(n + 100), no_bukti: `LSP.0000${n}`, tanggal: "2026-12-07", gudang: "Gudang toko", cabang: "Toko A", revisi_terakhir: 1, ringkasan: qty,
  barang: [{ kode: "B1", nama: "Whiskas 1kg", satuan: "PCS", selisih: -3 }],
});
const total = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_minus: 2, qty_minus: 3, jumlah_plus: 1, qty_plus: 2, jumlah_bendera: 2 };
const raw = (jualMinus = -600_000) => ({ total_laporan: 1, total, nilai: nilai(jualMinus), baris: [baris(1)] });

describe("parseRingkasanSoParsial", () => {
  it("terbaca lengkap: hitungan, total nilai jual, barang tanpa harga", () => {
    const r = parseRingkasanSoParsial(raw())!;
    expect(r.totalLaporan).toBe(1);
    expect(r.total.jumlahMinus).toBe(2);
    expect(r.nilai.jual_minus).toBe(-600_000);
    expect(r.nilai.jual_neto).toBe(-530_000);
    expect(r.baris[0].no_bukti).toBe("LSP.00001");
    expect(r.baris[0].barang[0].nama).toBe("Whiskas 1kg");
  });
  it("modal/HPP dalam bentuk apa pun DITOLAK (total, per laporan, per barang)", () => {
    expect(parseRingkasanSoParsial({ ...raw(), nilai: { ...nilai(-1), hpp_minus: -5 } })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), nilai: { ...nilai(-1), jumlah_hpp_kosong: 0 } })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), ringkasan_nilai: nilai(-1) }] })).toBeNull();
    for (const k of ["nilai_hpp", "hpp_satuan", "hpp_sumber", "harga_jual", "nilai_jual", "hpp"]) {
      expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), barang: [{ kode: "B1", nama: "x", satuan: "PCS", selisih: -1, [k]: 5 }] }] })).toBeNull();
    }
    expect(parseRingkasanSoParsial({ ...raw(), nilai_terlihat: true })).not.toBeNull(); // kunci lama yang tak dikenal diabaikan, bukan dipercaya
  });
  it("kunci modal/harga DITOLAK di KEDALAMAN MANA PUN: tingkat atas, total, nilai, baris, ringkasan, barang, dan bersarang dalam array/objek", () => {
    const kunci = ["hpp_total", "hpp_minus", "modal", "modal_awal", "harga_beli", "buy_price", "unit_cost", "nilai_hpp", "nilai_jual", "harga_jual", "biaya", "margin", "stock_layers"];
    for (const k of kunci) {
      expect(parseRingkasanSoParsial({ ...raw(), [k]: 5 }), `tingkat atas ${k}`).toBeNull();
      expect(parseRingkasanSoParsial({ ...raw(), total: { ...total, [k]: 5 } }), `total ${k}`).toBeNull();
      expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), [k]: 5 }] }), `baris ${k}`).toBeNull();
      expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), ringkasan: { ...qty, [k]: 5 } }] }), `ringkasan ${k}`).toBeNull();
      expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), barang: [{ kode: "B1", nama: "x", satuan: "PCS", selisih: -1, [k]: 5 }] }] }), `barang ${k}`).toBeNull();
      expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), ekstra: { dalam: [{ [k]: 1 }] } }] }), `bersarang ${k}`).toBeNull();
      expect(parseRingkasanSoParsial({ ...raw(), ekstra: [[{ x: { [k.toUpperCase()]: 1 } }]] }), `huruf besar bersarang ${k}`).toBeNull();
    }
    expect(parseRingkasanSoParsial(raw())).not.toBeNull(); // jawaban sah tidak terkena
  });
  it("struktur terlalu dalam (bukan bentuk yang dikenal) ditolak, bukan ditelusuri tanpa batas", () => {
    let dalam: unknown = { hpp_x: 1 };
    for (let i = 0; i < 40; i++) dalam = { a: dalam };
    expect(parseRingkasanSoParsial({ ...raw(), ekstra: dalam })).toBeNull();
  });
  it("bentuk tidak dikenal ditolak, bukan ditebak", () => {
    expect(parseRingkasanSoParsial(null)).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), total_laporan: "1" })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: "x" })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), nilai: undefined })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), nilai: { jual_minus: 1, jual_plus: 2 } })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), laporan_id: "bukan-uuid" }] })).toBeNull();
    expect(parseRingkasanSoParsial({ ...raw(), baris: [{ ...baris(1), barang: "x" }] })).toBeNull();
  });
  it("laporan yang sama dua kali (revisi) dihitung sekali", () => {
    const r = parseRingkasanSoParsial({ ...raw(), total_laporan: 2, baris: [baris(1), baris(1), baris(2)] })!;
    expect(r.baris.map((b) => b.laporan_id)).toEqual([U(1), U(2)]);
  });
});

describe("batas MELEWATI BATAS (khusus SO parsial, atas SELISIH BERSIH nilai jual = kurang dikurangi lebih; keputusan Andri 10 Des 2026)", () => {
  // kurang/lebih dalam rupiah positif; plus dipasang apa adanya di jawaban database (jual_minus <= 0, jual_plus >= 0)
  const kl = (kurang: number, lebih: number) => parseRingkasanSoParsial({ total_laporan: 1, total, nilai: { jual_minus: -kurang, jual_plus: lebih, jual_neto: lebih - kurang }, baris: [baris(1)] })!;
  it("konstanta Rp300.000", () => { expect(AMBANG_MELEWATI_BATAS_SO_PARSIAL).toBe(300_000); });
  it("kasus LSP.00030 (WH CMS): kurang Rp553.000, lebih Rp556.000 = lebih bersih Rp3.000 -> TIDAK melewati, bukan merah", () => {
    const r = kl(553_000, 556_000);
    expect(selisihBersihJual(r)).toBe(3_000);
    expect(melewatiAmbang(r)).toBe(false);
    expect(jenisBannerSoParsial(r)).toBe("abu");
  });
  it("kurang 800.000 / lebih 100.000 = kurang bersih 700.000 -> melewati (merah)", () => {
    const r = kl(800_000, 100_000);
    expect(selisihBersihJual(r)).toBe(-700_000);
    expect(melewatiAmbang(r)).toBe(true);
    expect(jenisBannerSoParsial(r)).toBe("merah");
  });
  it("tepat di batas: kurang bersih 300.000 = melewati (>=); 299.999 = belum", () => {
    expect(melewatiAmbang(kl(300_000, 0))).toBe(true);
    expect(melewatiAmbang(kl(300_001, 0))).toBe(true);
    expect(melewatiAmbang(kl(299_999, 0))).toBe(false);
    expect(melewatiAmbang(kl(400_000, 100_000))).toBe(true); // bersih tepat 300.000 walau kurang dan lebih besar
    expect(melewatiAmbang(kl(400_000, 100_001))).toBe(false); // bersih 299.999
    expect(melewatiAmbang(kl(0, 0))).toBe(false);
  });
  it("lebih lebih besar dari kurang (lebih bersih) tidak pernah melewati, sebesar apa pun; kurang besar yang ditutup lebih tidak merah", () => {
    expect(melewatiAmbang(kl(0, 5_000_000))).toBe(false);
    expect(melewatiAmbang(kl(900_000, 1_000_000))).toBe(false);
    expect(jenisBannerSoParsial(kl(0, 5_000_000))).toBe("abu");
    expect(jenisBannerSoParsial(kl(900_000, 1_000_000))).toBe("abu");
  });
  it("kurang bersih di bawah batas = ambar (perhatian, bukan alarm); seimbang = abu", () => {
    expect(jenisBannerSoParsial(kl(299_999, 0))).toBe("ambar");
    expect(jenisBannerSoParsial(kl(1_000, 0))).toBe("ambar");
    expect(jenisBannerSoParsial(kl(5_000, 5_000))).toBe("abu");
  });
  it("dihitung dari kurang + lebih yang dikirim database (bukan dari kurang saja), dibulatkan ke rupiah seperti yang tampil", () => {
    expect(selisihBersihJual(parseRingkasanSoParsial(raw(-600_000))!)).toBe(-530_000);
    expect(melewatiAmbang(parseRingkasanSoParsial(raw(-600_000))!)).toBe(true); // 600.000 - 70.000 = 530.000
    expect(melewatiAmbang(parseRingkasanSoParsial(raw(-360_000))!)).toBe(false); // 360.000 - 70.000 = 290.000
    expect(melewatiAmbang(kl(299_999.6, 0))).toBe(true); // tampil Rp300.000
    expect(melewatiAmbang(kl(299_999.4, 0))).toBe(false); // tampil Rp299.999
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
  it("tidak membaca tabel apa pun (alert global dan pengaturan tidak disentuh)", async () => {
    const db = { rpc: async () => ({ data: raw(), error: null }), from: () => { throw new Error("tidak boleh membaca tabel"); } };
    expect(await muatRingkasanSoParsial(db as never, o)).not.toBe("gagal");
  });
});

describe("tautan daftar laporan", () => {
  it("Owner, Admin, dan Admin Umum (peran setingkat admin) saja", () => {
    expect(bolehBukaDaftarSo("OWNER")).toBe(true);
    expect(bolehBukaDaftarSo("ADMIN")).toBe(true);
    expect(bolehBukaDaftarSo("ADMIN_UMUM")).toBe(true);
    expect(bolehBukaDaftarSo("FINANCE")).toBe(false);
    expect(bolehBukaDaftarSo("STAFF")).toBe(false);
    expect(bolehBukaDaftarSo(null)).toBe(false);
  });
});
