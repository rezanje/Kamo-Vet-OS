import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOM_AKUN_DEFAULT, BOM_STATUS, BOM_STATUS_LABEL, akunAwal, bacaBaris, bacaStatus, hariIniWib, kodeGalat, KALIMAT_GALAT, parseJumlah, pesanGalat, pilihCabang, statusDariBaris, statusKeRpc } from "../bahan-operasional-medis";
import { splitClinicItems } from "../clinic-item-categories";
import { loadBmhpDiblokir, tanpaBmhpTerblokir } from "../bahan-operasional-medis-bmhp";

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

describe("akun beban default 740024 (sudah ada di COA; tidak ada migrasi pembuat akun)", () => {
  it("default hanya bila belum tersimpan dan akunnya ada/aktif; yang tersimpan menang; tidak ada = kosong", () => {
    expect(BOM_AKUN_DEFAULT).toBe("740024");
    expect(akunAwal(null, [{ code: "740023" }, { code: "740024" }])).toBe("740024");
    expect(akunAwal(null, [{ code: "740023" }])).toBe("");
    expect(akunAwal("740002", [{ code: "740024" }])).toBe("740002");
  });
  it("migrasi tidak membuat akun COA dan tidak menulis coa_accounts", () => {
    expect(MIGRASI).not.toMatch(/(insert\s+into|update)\s+public\.coa_accounts/i);
  });
});

describe("status barang (Tidak / hanya Bahan Operasional / juga BMHP): satu kontrol, tanpa kode untuk barang susulan", () => {
  it("status <-> argumen RPC bolak-balik, tiga status berbeda", () => {
    expect(BOM_STATUS.map(statusKeRpc)).toEqual([{ p_aktif: false, p_dual_bmhp: false }, { p_aktif: true, p_dual_bmhp: false }, { p_aktif: true, p_dual_bmhp: true }]);
    expect(statusDariBaris(null)).toBe("tidak");
    expect(statusDariBaris({ dual_bmhp: false })).toBe("bo");
    expect(statusDariBaris({ dual_bmhp: true })).toBe("dual");
    expect(bacaStatus("dual")).toBe("dual"); expect(bacaStatus("x")).toBeNull(); expect(bacaStatus(undefined)).toBeNull();
    expect(Object.values(BOM_STATUS_LABEL)).toEqual(["Tidak", "Ya (hanya Bahan Operasional)", "Ya (juga boleh di BMHP)"]);
  });
  it("RPC item_set di migrasi menerima persis argumen yang dikirim aksi (id, aktif, dual)", () => {
    expect(MIGRASI).toMatch(/function public\.bahan_ops_medis_item_set\(p_item_id uuid, p_aktif boolean, p_dual_bmhp boolean default false\)/);
  });
  it("pesan barang di luar daftar: kode ada di migrasi dan kalimatnya Indonesia", () => {
    expect(kodeMigrasi().has("BOM_DAFTAR")).toBe(true);
    expect(pesanGalat('BOM_DAFTAR: "Spuit 3 ML" tidak ada di daftar Bahan Operasional Medis')).toContain("Spuit 3 ML");
    expect(KALIMAT_GALAT.BOM_DAFTAR).toMatch(/tidak bisa diinput di sini/);
  });
});

describe("BMHP: barang hanya-Bahan-Operasional disembunyikan dari pemilih hanya bila database mengirim daftarnya (fitur aktif)", () => {
  const items: { id: string; bmhp_diblokir?: boolean }[] = [{ id: "glove", bmhp_diblokir: true }, { id: "pot" }, { id: "benang" }];
  it("pemilih membuang barang terblokir; tanpa penanda tidak ada yang dibuang (fitur mati)", () => {
    expect(tanpaBmhpTerblokir(items).map(i => i.id)).toEqual(["pot", "benang"]);
    expect(tanpaBmhpTerblokir(items.map(({ id }): { id: string; bmhp_diblokir?: boolean } => ({ id }))).map(i => i.id)).toEqual(["glove", "pot", "benang"]);
  });
  it("pembaca: hanya id string; galat/ bukan array/ lempar = kosong (database tetap menolak)", async () => {
    expect(await loadBmhpDiblokir({ rpc: async () => ({ data: ["a", 1, null, "b"], error: null }) })).toEqual(["a", "b"]);
    expect(await loadBmhpDiblokir({ rpc: async () => ({ data: null, error: { message: "PGRST202" } }) })).toEqual([]);
    expect(await loadBmhpDiblokir({ rpc: async () => ({ data: "x", error: null }) })).toEqual([]);
    expect(await loadBmhpDiblokir({ rpc: async () => { throw new Error("jaringan"); } })).toEqual([]);
    let nama = ""; await loadBmhpDiblokir({ rpc: async (n: string) => { nama = n; return { data: [], error: null }; } });
    expect(nama).toBe("bahan_ops_medis_bmhp_diblokir");
  });
  it("daftar penjualan obat TIDAK ikut disaring (hanya pemilih BMHP): splitClinicItems tidak berubah", () => {
    const base = { is_compound_material: false, item_type: "Persediaan" as const };
    const g = splitClinicItems([{ ...base, id: "glove", category_id: "x" }], [{ id: "x", name: "PERLINDUNGAN" }], new Set());
    expect(g.obat.map(i => i.id)).toEqual(["glove"]);
  });
  it("pemilih BMHP di tiga layar lewat satu komponen yang menyaring; trigger DB bernama k03 dan hanya aktif bila setelan.aktif", () => {
    const form = readFileSync(join(process.cwd(), "src/components/TindakanRacikanForm.tsx"), "utf8");
    expect(form).toMatch(/const bmhpItems = tanpaBmhpTerblokir\(bmhpSemua\)/);
    expect(MIGRASI).toMatch(/create trigger k03_bahan_ops_medis_bukan_bmhp before insert or update on public\.prescription_items/);
    expect(MIGRASI).toMatch(/select s\.aktif from public\.bahan_ops_medis_setelan s where s\.id\),false\)\s+then/);
  });
});
