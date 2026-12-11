// Laporan Grooming Loyalti: halaman harus membaca kunci yang BENAR-BENAR dikembalikan RPC loyalti_grooming_laporan
// (per_bulan.voucher_ditebus/nilai_ditebus, voucher_rinci, anomali). Kasus nyata: voucher LYL-JUBP-8HA7 (Ibu Krisna, Ciawi) ditebus 10 Des 2026 Rp 90.000
// tetapi laporan menampilkan 0 karena halaman membaca kunci lama (gratis / nilai_gratis / gratis_rinci).
// Bentuk jawaban di bawah = bentuk asli dari database hosted (dibaca 11 Des 2026, tanpa nama pelanggan lain).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

type Balas = { data: unknown; error: unknown };
const state = vi.hoisted(() => ({
  role: "OWNER" as string | null,
  rpc: [] as { name: string; args: Record<string, unknown> }[],
  // jawaban per panggilan RPC laporan, berurutan; fungsi = dihitung dari argumen (meniru filter tanggal terbit RPC asli)
  balas: [] as (Balas | ((args: Record<string, unknown>) => Balas))[],
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.role ? { role: state.role } : null }) }) }) }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpc.push({ name, args });
      const b = state.balas.shift();
      if (!b) return { data: null, error: { code: "XX000", message: "habis" } };
      return typeof b === "function" ? b(args) : b;
    },
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => "/crm/grooming-loyalti/laporan", useSearchParams: () => new URLSearchParams() }));

import Page from "./page";

const CIAWI = "Kamo Pets Clinic Ciawi";
// per_bulan asli: SATU BARIS PER HARI (RPC mengelompokkan juga per tanggal); bulan dan cabang sama berulang.
const harian = (hitungan: number, o: Record<string, unknown> = {}) => ({ bulan: "2026-12", cabang: CIAWI, hitungan, nilai_ditebus: 0, voucher_terbit: 5, voucher_ditebus: 0, promo_dikecualikan: 0, periode_tidak_dihitung: 0, ...o });
const PER_BULAN = [harian(5), harian(3), harian(2, { voucher_ditebus: 1, nilai_ditebus: 90000 }), harian(8)]; // jumlah hitungan 18, tebus 1, Rp 90.000
const KRISNA = { kode: "LYL-JUBP-8HA7", jenis: "loyalti", nilai: 300000, cabang: CIAWI, status: "ditebus", terbit: "2026-12-09", pemilik: "Ibu Krisna", nilai_ditebus: 90000, berlaku_sampai: "2027-03-30", ditebus_tanggal: "2026-12-10", anomali_stempel_batal: false };
const AKTIF = { kode: "LYL-AAAA-1111", jenis: "loyalti", nilai: 300000, cabang: CIAWI, status: "aktif", terbit: "2026-12-08", pemilik: "Pemilik Dua", nilai_ditebus: 0, berlaku_sampai: "2027-03-29", ditebus_tanggal: null, anomali_stempel_batal: false };
const SEMUA_VOUCHER = [AKTIF, KRISNA];
const jawab = (o: Record<string, unknown> = {}) => ({ aktif: true, per_bulan: PER_BULAN, voucher_rinci: SEMUA_VOUCHER, anomali: { kode_tanpa_tebus: 0, stempel_pendukung_batal: 0 }, belum_tercatat: 0, ...o });
// RPC asli menyaring voucher_rinci menurut TANGGAL TERBIT (berlaku_dari) di dalam [p_dari, p_sampai]
const sepertiRpcAsli = (o: Record<string, unknown> = {}) => (args: Record<string, unknown>): Balas => ({
  data: jawab({ voucher_rinci: SEMUA_VOUCHER.filter((v) => v.terbit >= String(args.p_dari) && v.terbit <= String(args.p_sampai)), ...o }), error: null,
});
const buka = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ tampil: "1", dari: "2026-12-01", sampai: "2026-12-11", ...sp }) }));
const kartu = (h: string, label: string) => { const m = h.match(new RegExp(`${label}</div><div[^>]*>([^<]*)</div>`)); return m?.[1] ?? null; };

beforeEach(() => { state.role = "OWNER"; state.rpc = []; state.balas = []; });

describe("Laporan Grooming Loyalti: membaca kunci asli RPC", () => {
  it("kartu: Gratis diberikan = 1 dan Nilai gratis = Rp 90.000 (voucher_ditebus / nilai_ditebus), hitungan dijumlah dari baris harian", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const h = await buka();
    expect(kartu(h, "Grooming terhitung")).toBe("18");
    expect(kartu(h, "Gratis diberikan")).toBe("1");
    expect(kartu(h, "Nilai gratis \\(biaya promo\\)")).toBe("Rp 90.000");
  });

  it("baris per bulan digabung per bulan + cabang (bukan satu baris per hari); voucher terbit tidak dijumlahkan berulang", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const h = await buka();
    const tabel = h.match(/<table[^>]*aria-label="Grooming loyalti per bulan per cabang"[\s\S]*?<\/table>/)?.[0] ?? "";
    const baris = tabel.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1].match(/<tr>/g) ?? [];
    expect(baris).toHaveLength(1);
    const sel = [...tabel.match(/<tbody>[\s\S]*?<tr>([\s\S]*?)<\/tr>/)![1].matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(sel).toEqual(["2026-12", CIAWI, "18", "1", "Rp 90.000", "0", "0", "5"]);
  });

  it("tabel voucher: LYL-JUBP-8HA7 tampil, status Ditebus, tanggal tebus 2026-12-10, nilai ditebus Rp 90.000; voucher aktif tampil 'Aktif'", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const h = await buka();
    const tabel = h.match(/<table[^>]*aria-label="Voucher grooming gratis"[\s\S]*?<\/table>/)?.[0] ?? "";
    expect(tabel).not.toBe("");
    const krisna = tabel.match(/<tr>(?:(?!<\/tr>)[\s\S])*LYL-JUBP-8HA7[\s\S]*?<\/tr>/)?.[0] ?? "";
    expect(krisna).toContain("Ibu Krisna"); expect(krisna).toContain(CIAWI); expect(krisna).toContain("Ditebus");
    expect(krisna).toContain("2026-12-09"); expect(krisna).toContain("2027-03-30"); expect(krisna).toContain("2026-12-10");
    expect(krisna).toContain("Rp 300.000"); expect(krisna).toContain("Rp 90.000");
    const aktif = tabel.match(/<tr>(?:(?!<\/tr>)[\s\S])*LYL-AAAA-1111[\s\S]*?<\/tr>/)?.[0] ?? "";
    expect(aktif).toContain("Aktif"); expect(aktif).not.toContain("Ditebus");
  });

  it("rentang yang mulai 10 Des (voucher terbit 9 Des, ditebus 10 Des): tetap tampil karena daftar juga memuat voucher yang DITEBUS dalam rentang", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const h = await buka({ dari: "2026-12-10", sampai: "2026-12-10" });
    expect(h).toContain("LYL-JUBP-8HA7");
    expect(h).not.toContain("LYL-AAAA-1111"); // terbit 8 Des, belum ditebus: di luar rentang 10 Des
    // dua panggilan RPC yang sama bentuknya: rentang pilihan + rentang lebar (hanya untuk daftar voucher)
    expect(state.rpc.map((r) => r.name)).toEqual(["loyalti_grooming_laporan", "loyalti_grooming_laporan"]);
    expect(state.rpc[0].args).toEqual({ p_dari: "2026-12-10", p_sampai: "2026-12-10" });
    const lebar = state.rpc[1].args as { p_dari: string; p_sampai: string };
    expect(lebar.p_sampai).toBe("2026-12-10"); expect(lebar.p_dari < "2026-12-10").toBe(true);
    const hari = (Date.parse(lebar.p_sampai) - Date.parse(lebar.p_dari)) / 86400000; expect(hari).toBeLessThanOrEqual(800);
  });

  it("catatan jelas: voucher dipilih menurut tanggal terbit/tebus; kartu menghitung penebusan menurut tanggal tebus", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const h = await buka();
    expect(h).toContain("terbit atau ditebus"); expect(h).toContain("tanggal tebus");
  });

  it("jika RPC rentang lebar gagal: kartu tetap benar, daftar voucher hanya yang terbit pada rentang, dengan catatan; tanpa galat mentah", async () => {
    state.balas = [sepertiRpcAsli(), { data: null, error: { code: "57014", message: "statement timeout RAHASIA" } }];
    const h = await buka({ dari: "2026-12-10", sampai: "2026-12-10" });
    expect(kartu(h, "Gratis diberikan")).toBe("1");
    expect(h).toContain("hanya voucher yang terbit pada rentang"); expect(h).not.toContain("RAHASIA");
    expect(h).not.toContain("LYL-JUBP-8HA7"); // terbit 9 Des, di luar rentang 10 Des; terbaca hanya lewat rentang lebar
  });

  it("anomali: baris peringatan hanya bila > 0, dengan kata biasa dan tanpa nama kunci teknis", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const nol = await buka();
    expect(nol).not.toContain("perlu dicek");
    state.balas = [sepertiRpcAsli({ anomali: { kode_tanpa_tebus: 2, stempel_pendukung_batal: 1 } }), sepertiRpcAsli()];
    const ada = await buka();
    expect(ada).toContain("2 nota memakai kode loyalti"); expect(ada).toContain("1 voucher sudah ditebus"); expect(ada).toContain("perlu dicek");
    expect(ada).not.toContain("kode_tanpa_tebus"); expect(ada).not.toContain("stempel_pendukung_batal");
    state.balas = [sepertiRpcAsli({ anomali: { kode_tanpa_tebus: 0, stempel_pendukung_batal: 3 } }), sepertiRpcAsli()];
    const satu = await buka();
    expect(satu).toContain("3 voucher sudah ditebus"); expect(satu).not.toContain("nota memakai kode loyalti");
  });

  it("voucher dengan anomali_stempel_batal ditandai 'Perlu dicek' di barisnya", async () => {
    const aneh = { ...KRISNA, anomali_stempel_batal: true };
    state.balas = [() => ({ data: jawab({ voucher_rinci: [aneh] }), error: null }), () => ({ data: jawab({ voucher_rinci: [aneh] }), error: null })];
    const h = await buka();
    expect(h).toMatch(/LYL-JUBP-8HA7[\s\S]*?Perlu dicek/);
  });

  it("status lain: Kedaluwarsa dan Batal tampil dengan kata biasa", async () => {
    const lain = [{ ...AKTIF, kode: "LYL-KDLW-0001", status: "kedaluwarsa" }, { ...AKTIF, kode: "LYL-BATL-0002", status: "batal" }];
    state.balas = [() => ({ data: jawab({ voucher_rinci: lain }), error: null }), () => ({ data: jawab({ voucher_rinci: lain }), error: null })];
    const h = await buka();
    expect(h).toMatch(/LYL-KDLW-0001[\s\S]*?Kedaluwarsa/); expect(h).toMatch(/LYL-BATL-0002[\s\S]*?Batal/);
  });

  it("tanpa nomor telepon di halaman (aturan laporan ini)", async () => {
    state.balas = [sepertiRpcAsli(), sepertiRpcAsli()];
    const h = await buka();
    expect(h).not.toMatch(/(?:\+62|\b0)8\d{8,12}\b/);
    expect(h).not.toMatch(/\bhp\b/i);
  });

  it("belum menekan Tampilkan: tidak menarik data (tidak ada RPC)", async () => {
    const h = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(state.rpc).toHaveLength(0); expect(h).not.toContain("Gratis diberikan");
  });

  it("galat akses / galat umum: pesan ramah, tidak ada kartu angka palsu 0", async () => {
    state.balas = [{ data: null, error: { message: "LG_AKSES: laporan grooming loyalti hanya untuk Owner" } }, { data: null, error: { message: "LG_AKSES" } }];
    const h = await buka();
    expect(h).toContain("hanya untuk Owner, Admin, Admin Umum, dan Finance"); expect(h).not.toContain("Gratis diberikan");
  });

  it("tidak ada baris sama sekali: pesan kosong, tidak ada tabel voucher kosong", async () => {
    state.balas = [() => ({ data: jawab({ per_bulan: [], voucher_rinci: [] }), error: null }), () => ({ data: jawab({ per_bulan: [], voucher_rinci: [] }), error: null })];
    const h = await buka();
    expect(h).toContain("Belum ada grooming loyalti pada rentang ini");
    expect(h).not.toContain('aria-label="Voucher grooming gratis"');
  });

  it("daftar voucher penuh (2000 baris) diberi peringatan terpotong", async () => {
    const banyak = Array.from({ length: 2000 }, (_, i) => ({ ...AKTIF, kode: `LYL-X-${i}` }));
    state.balas = [() => ({ data: jawab({ voucher_rinci: banyak }), error: null }), () => ({ data: jawab({ voucher_rinci: banyak }), error: null })];
    const h = await buka();
    expect(h).toContain("dibatasi 2000 baris");
  });
});
