import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bacaBaris, hariIniWib, kodeGalat, KALIMAT_GALAT, parseJumlah, pesanGalat, pilihCabang } from "../bahan-operasional-medis";
import { splitClinicItems } from "../clinic-item-categories";

const MIGRASI = readFileSync(join(process.cwd(), "supabase/migrations/20261226200000_bahan_operasional_medis.sql"), "utf8");
// BOM_CHECK hanya muncul saat pemasangan (do $check$), tidak pernah di layar.
const kodeMigrasi = () => new Set([...MIGRASI.matchAll(/'(BOM_[A-Z_]+):/g)].map(m => m[1]).filter(k => k !== "BOM_CHECK"));
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("parseJumlah", () => {
  it("menerima angka > 0, koma Indonesia, maks. 4 desimal", () => {
    expect(parseJumlah("2")).toBe(2);
    expect(parseJumlah("0,5")).toBe(0.5);
    expect(parseJumlah(" 0.0001 ")).toBe(0.0001);
    expect(parseJumlah("1.234.5")).toBeNull();
  });
  it("menolak kosong, nol, negatif, 5 desimal, teks, dan terlalu besar", () => {
    for (const bad of ["", "0", "0,0000", "-1", "0.00001", "abc", "1e3", "1000001", null, undefined]) expect(parseJumlah(bad)).toBeNull();
  });
});

describe("bacaBaris", () => {
  it("melewati baris kosong dan menormalkan satuan", () => {
    const r = bacaBaris([{ item_id: "", qty: "" }, { item_id: ID1, qty: "3", unit: " PAIR " }, { item_id: ID2, qty: "1,5", unit: "" }]);
    expect(r).toEqual({ ok: true, rows: [{ item_id: ID1, qty: 3, unit: "PAIR" }, { item_id: ID2, qty: 1.5, unit: null }] });
  });
  it("menolak daftar kosong, barang ganda, jumlah salah, barang tanpa jumlah, id bukan uuid", () => {
    expect(bacaBaris([])).toMatchObject({ ok: false });
    expect(bacaBaris([{ item_id: "", qty: "" }])).toMatchObject({ ok: false });
    expect(bacaBaris([{ item_id: ID1, qty: "1" }, { item_id: ID1, qty: "2" }])).toMatchObject({ ok: false, error: expect.stringContaining("sama") });
    expect(bacaBaris([{ item_id: ID1, qty: "0" }])).toMatchObject({ ok: false });
    expect(bacaBaris([{ item_id: ID1, qty: "" }])).toMatchObject({ ok: false });
    expect(bacaBaris([{ item_id: "bukan-uuid", qty: "1" }])).toMatchObject({ ok: false });
    expect(bacaBaris("x")).toMatchObject({ ok: false });
    expect(bacaBaris(Array.from({ length: 101 }, (_, i) => ({ item_id: ID1, qty: String(i + 1) })))).toMatchObject({ ok: false });
    expect(bacaBaris([null])).toMatchObject({ ok: false });
  });
});

describe("pesanGalat", () => {
  it("setiap kode BOM_ di migrasi punya kalimat sendiri (kode baru tanpa kalimat = merah)", () => {
    const kode = [...kodeMigrasi()];
    expect(kode.length).toBeGreaterThanOrEqual(18);
    const tanpa = kode.filter(k => !KALIMAT_GALAT[k]);
    expect(tanpa).toEqual([]);
  });
  it("kalimat basi tidak ada di tabel: setiap kunci tabel dipakai di migrasi", () => {
    const kode = kodeMigrasi();
    expect(Object.keys(KALIMAT_GALAT).filter(k => !kode.has(k))).toEqual([]);
  });
  it("tidak menampilkan kalimat database mentah; nama barang dan sisa stok ikut untuk kode stok", () => {
    const raw = 'BOM_STOK: stok "Gloves Fiktif" di gudang ini kurang (tersedia 7.5000). Catat pembelian atau pemindahan stok dulu';
    expect(kodeGalat(raw)).toBe("BOM_STOK");
    expect(pesanGalat(raw)).toBe("Gloves Fiktif: Stok tidak cukup. Catat pembelian atau pemindahan stok dulu, lalu coba lagi. (stok tersedia 7.5000)");
    expect(pesanGalat("BOM_OWNER: hanya Owner yang boleh melakukan ini")).toBe(KALIMAT_GALAT.BOM_OWNER);
    expect(pesanGalat("duplicate key value violates unique constraint pg_xyz")).toBe("Tidak tersimpan. Muat ulang halaman lalu coba lagi.");
    expect(pesanGalat("Periode akuntansi sudah ditutup sampai 2026-12-01")).toBe(KALIMAT_GALAT.BOM_PERIODE);
    expect(pesanGalat(undefined)).toBe("Tidak tersimpan. Muat ulang halaman lalu coba lagi.");
  });
});

describe("hariIniWib / pilihCabang", () => {
  it("tanggal WIB melewati tengah malam UTC", () => {
    expect(hariIniWib(new Date("2026-12-17T18:30:00Z"))).toBe("2026-12-18");
    expect(hariIniWib(new Date("2026-12-17T16:59:00Z"))).toBe("2026-12-17");
  });
  it("cabang aktif sesi mengalahkan pilihan; tanpa pilihan = cabang pertama", () => {
    const a = { id: "a", name: "A" }, b = { id: "b", name: "B" };
    expect(pilihCabang([a, b], "b", null)).toBe(b);
    expect(pilihCabang([a, b], "zzz", null)).toBe(a);
    expect(pilihCabang([a, b], "b", "a")).toBe(a);
    expect(pilihCabang([a], undefined, "b")).toBeNull();
    expect(pilihCabang([], undefined, null)).toBeNull();
  });
});

describe("kategori khusus tidak muncul di pilihan klinik (tidak dobel dengan BMHP)", () => {
  const base = { is_compound_material: false, item_type: "Persediaan" as const };
  const glove = { ...base, id: "glove", category_id: "bom" };
  const benang = { ...base, id: "benang", category_id: "bmhp" };
  const bahanBaku = { ...base, id: "bahan", category_id: "bom", is_compound_material: true };
  it("barang kategori yang ditandai keluar dari daftar obat/BMHP dan bahan racikan", () => {
    const kat = [{ id: "bom", name: "BAHAN OPERASIONAL MEDIS", bahan_operasional_medis: true }, { id: "bmhp", name: "BMHP" }];
    const g = splitClinicItems([glove, benang, bahanBaku], kat, new Set());
    expect(g.obat.map(i => i.id)).toEqual(["benang"]);
    expect(g.bahan).toEqual([]);
  });
  it("tanpa penanda (atau gagal baca) daftar lama tidak berubah", () => {
    const kat = [{ id: "bom", name: "BAHAN OPERASIONAL MEDIS" }, { id: "bmhp", name: "BMHP" }];
    expect(splitClinicItems([glove, benang], kat, new Set()).obat.map(i => i.id)).toEqual(["glove", "benang"]);
  });
  it("kategori anak dari kategori khusus ditandai terpisah (hanya kategori yang persis ditandai yang disaring)", () => {
    const kat = [{ id: "bom", name: "X", bahan_operasional_medis: true }, { id: "anak", name: "Y", parent_id: "bom" }];
    const anak = { ...base, id: "i", category_id: "anak" };
    expect(splitClinicItems([anak], kat, new Set()).obat).toHaveLength(1);
  });
});
