import { describe, expect, it } from "vitest";
import {
  KOLOM_EXCEL, KOLOM_EXCEL_ANGKA, PER_HALAMAN, SEGMEN, argumenRpc, bacaFilterSegmen, bacaJawabanSegmen, barisExcel, parameterFilter, pesanGalatSegmen, ringkasSaringan, statusBaris, tautanKartuPelanggan, tautanSegmen,
  type BarisSegmen,
} from "../grooming-loyalti-segmen";

const CAB = "b0000000-0000-4000-8000-000000000002";
const baris = (o: Partial<BarisSegmen> = {}): BarisSegmen => ({
  id: "c1", nama: "Rina Sari", hp: "081200000005", stempel: 4, sisa: 1, berhak: false, kartu_mulai: "2026-11-01", kartu_berakhir: "2027-04-30", hampir_kedaluwarsa: false, terakhir_grooming: "2026-12-01",
  cabang_id: CAB, cabang: "Petshop Dua", unit: "keduanya", pernah: true, aktif: true, nota_petshop: 3, nota_klinik: 4, belanja_petshop_90: 150000, belanja_klinik_90: 300000, anjing: 1, kucing: 2, ...o,
});
const jawab = (o: Record<string, unknown> = {}) => ({
  hari: "2026-12-08", ambang: 6, kedaluwarsa_hari: 180, program_aktif: false, peran: "OWNER", nomor_penuh: true,
  ringkasan: { pelanggan_semua: 100, pelanggan_aktif: 50, belum_pernah_aktif: 40, belum_pernah_semua: 90, pct_belum_aktif: "80.0", pct_belum_semua: 90, unit: { petshop: { aktif: 30, belum_pernah: 29, pct: 96.7 }, klinik: { aktif: 15, belum_pernah: 8, pct: 53.3 }, keduanya: { aktif: 5, belum_pernah: 3, pct: 60 } },
    stempel: { s1: 3, s2: 2, s3: 1, s4: 1, s5_atau_lebih: 2 }, tinggal_1: 1, tinggal_2: 1, tinggal_3: 2, berhak: 2, hampir_kedaluwarsa: 1, aktif_punya_anjing: 4, belum_pernah_punya_anjing: 3, belum_pernah_belanja_3x: 6 },
  per_cabang: [{ cabang_id: CAB, cabang: "Petshop Dua", cabang_kode: "P2", pelanggan_aktif: 10, belum_pernah: 8, pct_belum: 80, berhak: 1, tinggal_1_sampai_3: 2 }],
  total: 1, halaman: 1, per: 50, baris: [baris()], ...o,
});

describe("bacaFilterSegmen", () => {
  it("bawaan bila kosong atau nilai asing (tidak pernah melempar)", () => {
    expect(bacaFilterSegmen({})).toEqual({ segmen: "semua", cabang: null, unit: null, anjing: null, cari: "", urut: "stempel", hal: 1 });
    expect(bacaFilterSegmen({ segmen: "x'; drop", cabang: "bukan-uuid", unit: "online", anjing: "mungkin", urut: "acak", hal: "-3" })).toEqual({ segmen: "semua", cabang: null, unit: null, anjing: null, cari: "", urut: "stempel", hal: 1 });
    expect(bacaFilterSegmen({ hal: "abc" }).hal).toBe(1);
    expect(bacaFilterSegmen({ hal: "100001" }).hal).toBe(1);
  });
  it("membaca saringan sah; nilai ganda mengambil yang pertama; cari dirapikan dan dibatasi 60 huruf", () => {
    const f = bacaFilterSegmen({ segmen: ["tinggal_2", "berhak"], cabang: CAB.toUpperCase(), unit: "klinik", anjing: "ya", cari: "  Rina   Sari  ", urut: "nama", hal: "3" });
    expect(f).toEqual({ segmen: "tinggal_2", cabang: CAB, unit: "klinik", anjing: true, cari: "Rina Sari", urut: "nama", hal: 3 });
    expect(bacaFilterSegmen({ anjing: "tidak" }).anjing).toBe(false);
    expect(bacaFilterSegmen({ cari: "a".repeat(200) }).cari).toHaveLength(60);
  });
  it("segmen kartu hampir kedaluwarsa mengurutkan paling cepat berakhir secara bawaan", () => {
    expect(bacaFilterSegmen({ segmen: "hampir_kedaluwarsa" }).urut).toBe("kedaluwarsa");
    expect(bacaFilterSegmen({ segmen: "hampir_kedaluwarsa", urut: "nama" }).urut).toBe("nama");
  });
  it("tujuh segmen persis", () => { expect(SEGMEN.map((s) => s.id)).toEqual(["semua", "belum_pernah", "tinggal_1", "tinggal_2", "tinggal_3", "berhak", "hampir_kedaluwarsa"]); });
});

describe("argumenRpc dan alamat", () => {
  it("argumen RPC: semua nama p_*, cari < 2 huruf = null, halaman dan per halaman, unduhan = p_ekspor tanpa halaman", () => {
    const f = bacaFilterSegmen({ segmen: "belum_pernah", unit: "petshop", anjing: "ya", cari: "a", hal: "4" });
    expect(argumenRpc(f)).toEqual({ p_segmen: "belum_pernah", p_cabang: null, p_unit: "petshop", p_anjing: true, p_cari: null, p_urut: "stempel", p_halaman: 4, p_per: PER_HALAMAN, p_ekspor: false });
    expect(argumenRpc({ ...f, cari: "Rina" }, { ekspor: true })).toMatchObject({ p_cari: "Rina", p_halaman: 1, p_ekspor: true });
  });
  it("alamat: bawaan tidak ditulis; saringan lengkap bisa dibaca ulang (bolak-balik)", () => {
    expect(tautanSegmen("/crm/grooming-loyalti/segmen", {})).toBe("/crm/grooming-loyalti/segmen");
    const f = bacaFilterSegmen({ segmen: "tinggal_1", cabang: CAB, unit: "keduanya", anjing: "tidak", cari: "Rina", urut: "belanja", hal: "2" });
    const href = tautanSegmen("/crm/grooming-loyalti/segmen", f);
    const q = Object.fromEntries(new URL("http://x" + href).searchParams);
    expect(bacaFilterSegmen(q)).toEqual(f);
    expect(parameterFilter({ segmen: "semua", urut: "stempel", hal: 1 }).toString()).toBe("");
  });
});

describe("bacaJawabanSegmen", () => {
  it("jawaban sah: angka dalam bentuk teks diperlakukan angka; baris dipetakan", () => {
    const j = bacaJawabanSegmen(jawab())!;
    expect(j.ringkasan.pct_belum_aktif).toBe(80);
    expect(j.ringkasan.unit.petshop).toEqual({ aktif: 30, belum_pernah: 29, pct: 96.7 });
    expect(j.baris[0]).toMatchObject({ nama: "Rina Sari", stempel: 4, sisa: 1, unit: "keduanya", cabang: "Petshop Dua", anjing: 1 });
    expect(j.nomor_penuh).toBe(true);
  });
  it("bentuk tidak dikenali = null (layar menampilkan galat, tidak menebak)", () => {
    for (const x of [null, undefined, "x", 3, [], {}, { ringkasan: {}, baris: [], per_cabang: [] }, { ...jawab(), baris: "x" }, { ...jawab(), hari: 5 }]) expect(bacaJawabanSegmen(x)).toBeNull();
  });
  it("unit asing -> tidak_ada; bidang hilang -> nilai aman (0/null/false); nomor_penuh hanya true bila persis true", () => {
    const j = bacaJawabanSegmen({ ...jawab({ nomor_penuh: "true" }), baris: [{ id: "z", unit: "online" }] })!;
    expect(j.nomor_penuh).toBe(false);
    expect(j.baris[0]).toMatchObject({ id: "z", nama: "-", unit: "tidak_ada", stempel: 0, berhak: false, kartu_berakhir: null, belanja_petshop_90: 0 });
  });
});

describe("teks, tautan, Excel", () => {
  it("pesan galat tidak membocorkan teks mentah database", () => {
    expect(pesanGalatSegmen({ code: "42501", message: "LG_AKSES_UNDUH: rahasia" })).toBe("Unduhan segmen hanya untuk Owner, Admin, dan Admin Umum.");
    expect(pesanGalatSegmen({ code: "42501", message: "LG_AKSES: x" })).toMatch(/Owner, Admin, Admin Umum, dan Finance/);
    expect(pesanGalatSegmen({ code: "PGRST202", message: "Could not find the function public.loyalti_grooming_segmen" })).toMatch(/belum tersedia/);
    expect(pesanGalatSegmen({ code: "P0001", message: "LG_SEGMEN_PARAM: SECRET" })).toBe("Saringan tidak valid. Ubah saringan lalu coba lagi.");
    for (const e of [{ code: "XX000", message: "relation public.customers SECRET" }, null, undefined]) expect(pesanGalatSegmen(e)).not.toContain("SECRET");
  });
  it("status baris", () => {
    expect(statusBaris(baris({ berhak: true, stempel: 7, sisa: 0 }))).toBe("Berhak gratis");
    expect(statusBaris(baris())).toBe("Tinggal 1 lagi");
    expect(statusBaris(baris({ stempel: 0, sisa: 5, pernah: true }))).toMatch(/sudah pernah grooming/);
    expect(statusBaris(baris({ stempel: 0, sisa: 5, pernah: false }))).toBe("Belum pernah grooming");
  });
  it("tautan kartu pelanggan: nomor lengkap untuk yang berhak melihat, nama untuk Finance (nomor tersamar); id pilih selalu ikut", () => {
    const penuh = new URL("http://x" + tautanKartuPelanggan(baris(), true)).searchParams;
    expect([penuh.get("cari"), penuh.get("pilih")]).toEqual(["081200000005", "c1"]);
    const finance = new URL("http://x" + tautanKartuPelanggan(baris({ hp: "••••0005" }), false)).searchParams;
    expect([finance.get("cari"), finance.get("pilih")]).toEqual(["Rina Sari", "c1"]);
    expect(new URL("http://x" + tautanKartuPelanggan(baris({ hp: "••••0005" }), true)).searchParams.get("cari")).toBe("Rina Sari");
  });
  it("baris Excel: panjang = kolom, angka di kolom angka, status/unit berbahasa Indonesia", () => {
    const r = barisExcel(baris());
    expect(r).toHaveLength(KOLOM_EXCEL.length);
    for (const i of KOLOM_EXCEL_ANGKA) expect(typeof r[i], KOLOM_EXCEL[i]).toBe("number");
    expect(r[2]).toBe("Tinggal 1 lagi"); expect(r[10]).toBe("Petshop + klinik"); expect(r[1]).toBe("081200000005");
    expect(barisExcel(baris({ berhak: true, stempel: 6, sisa: 0 }))[4]).toBe(0);
  });
  it("ringkasan saringan untuk lembar keterangan", () => {
    expect(ringkasSaringan(bacaFilterSegmen({}))).toBe("Semua pelanggan");
    expect(ringkasSaringan(bacaFilterSegmen({ segmen: "belum_pernah", unit: "petshop", anjing: "ya", cari: "Rina" }), "Petshop Dua")).toBe('Belum pernah grooming; cabang terakhir: Petshop Dua; Petshop saja; punya anjing; nama memuat "Rina"');
  });
});
