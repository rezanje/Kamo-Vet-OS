// Rute unduh Excel/CSV selisih langsung (review #665 M5): hak, validasi masukan sebelum RPC, sel tanpa rumus, galat database tidak bocor.
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

import { GET } from "./route";

const ID = "00000000-0000-4000-8000-000000000001";
const baris = (o: Record<string, unknown>) => ({
  item_id: "i1", kode: "A1", nama: "Barang", satuan: "PCS", belum_dihitung: false, arah: "kurang",
  qty_sistem_saat_kunci: 10, qty_hitung: 8, selisih_qty: -2, stok_sekarang: 7, bergerak_sejak_kunci: -3, terjual_sejak_kunci: 3, masuk_sejak_kunci: 0, keluar_lain_sejak_kunci: 0,
  kunci_pertama_at: "2026-12-04T01:00:00Z", hpp_satuan_estimasi: 100, hpp_sumber: "FIFO lapisan gudang", nilai_hpp_estimasi: -200, harga_jual: 150, nilai_jual: -300,
  potensi_nilai_hpp: null, potensi_nilai_jual: null, flag_hpp_kosong: false, flag_perlu_ulang: false, flag_di_luar_lingkup: false, flag_barang_tidak_valid: false, flag_saldo_tak_konsisten: false, ...o,
});
const jawab = (peran: string, rows: Record<string, unknown>[] = [baris({})], ring: Record<string, unknown> = {}) => ({
  versi: 1, baris: rows, ringkasan: {
    cakupan: "global", status: "Terbuka", order_id: "o1", no_opname: "OPO.00001", gudang_id: "w1", gudang: "Gudang A", cabang_id: "b1", metode_biaya: "fifo", dihitung_pada: "2026-12-04T02:00:00Z",
    perkiraan: true, catatan: "PERKIRAAN", jumlah_dihitung: 1, jumlah_kurang: 1, jumlah_lebih: 0, jumlah_sama: 0, jumlah_belum_dihitung: 0, jumlah_belum_dihitung_stok_nol: 0,
    minus_qty: 2, minus_hpp: 200, minus_jual: 300, plus_qty: 0, plus_hpp: 0, plus_jual: 0, neto_qty: -2, neto_hpp: -200, neto_jual: -300,
    terjual_sejak_kunci_qty: 3, masuk_sejak_kunci_qty: 0, keluar_lain_sejak_kunci_qty: 0, jumlah_bergerak_sejak_kunci: 1,
    belum_dihitung_qty: 0, belum_dihitung_potensi_hpp: 0, belum_dihitung_potensi_jual: 0, jumlah_hpp_kosong_kurang: 0, jumlah_hpp_kosong_lebih: 0, jumlah_hpp_kosong_belum_dihitung: 0,
    jumlah_perlu_ulang: 0, jumlah_di_luar_lingkup: 0, jumlah_barang_tidak_valid: 0, jumlah_saldo_tak_konsisten: 0, posting_akan_ditolak: false, alasan_posting_ditolak: [], peran_lihat: peran, ...ring },
});
const minta = (id: string, qs: string) => GET(new Request(`http://x/laporan/hasil-opname/selisih/${id}/unduh?${qs}`), { params: Promise.resolve({ id }) });

beforeEach(() => rpc.mockReset());

describe("GET unduh selisih langsung", () => {
  it("42501 dari database = 403 tanpa berkas dan tanpa isi galat database", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Akses selisih opname ditolak SECRET-DETAIL" } });
    const r = await minta(ID, "format=csv");
    expect(r.status).toBe(403);
    expect(await r.text()).not.toContain("SECRET-DETAIL");
  });
  it("format salah atau id bukan uuid = 400 TANPA memanggil RPC", async () => {
    expect((await minta(ID, "format=pdf")).status).toBe(400);
    expect((await minta(ID, "")).status).toBe(400);
    expect((await minta("1;drop", "format=csv")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("PETUGAS (boleh melihat di layar hitung) TIDAK boleh mengunduh: 403 tanpa berkas; Owner dan Finance boleh", async () => {
    rpc.mockResolvedValue({ data: jawab("PETUGAS"), error: null });
    const t = await minta(ID, "format=csv");
    expect(t.status).toBe(403);
    expect(t.headers.get("Content-Disposition")).toBeNull();
    for (const peran of ["OWNER", "FINANCE"]) {
      rpc.mockResolvedValue({ data: jawab(peran), error: null });
      expect((await minta(ID, "format=csv")).status).toBe(200);
    }
    rpc.mockResolvedValue({ data: jawab("ADMIN"), error: null });
    expect((await minta(ID, "format=csv")).status).toBe(403);
  });
  it("CSV: sel teks diawali = + - @ tab atau spasi+= diamankan (tidak menjadi rumus); angka tetap angka", async () => {
    const jahat = ["=HYPERLINK(\"x\")", "+1+1", "-2+3", "@SUM(1)", "\t=1", " =2"];
    rpc.mockResolvedValue({ data: jawab("OWNER", jahat.map((n, i) => baris({ item_id: `i${i}`, kode: `K${i}`, nama: n }))), error: null });
    const r = await minta(ID, "format=csv");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("text/csv");
    const t = await r.text();
    const sel = [...t.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replaceAll('""', '"'));
    expect(sel.length).toBeGreaterThan(30);
    for (const x of sel) expect(/^[\s\u0000-\u001f]*[=+@\-\t\r]/u.test(x) && !/^-\d+(\.\d+)?$/.test(x)).toBe(false); // hanya angka negatif murni yang boleh berawalan minus
    for (const n of jahat) expect(sel).toContain(`'${n}`);
    expect(sel).toContain("-200"); // angka tetap angka (nilai HPP kurang), tidak diberi apostrof
  });
  it("XLSX: tidak ada sel rumus (nama berawalan = + - @ tab dikutip sebagai teks); lembar Selisih, Belum dihitung, Ringkasan", async () => {
    const jahat = ["=HYPERLINK(\"x\")", "+1+1", "-2+3", "@SUM(1)", "\t=1", " =2"];
    rpc.mockResolvedValue({ data: jawab("FINANCE", [...jahat.map((n, i) => baris({ item_id: `i${i}`, kode: `K${i}`, nama: n })), baris({ item_id: "ib", kode: "B1", nama: "=BELUM", belum_dihitung: true, arah: null, qty_sistem_saat_kunci: null, qty_hitung: null, selisih_qty: null, bergerak_sejak_kunci: null, terjual_sejak_kunci: null, masuk_sejak_kunci: null, keluar_lain_sejak_kunci: null, kunci_pertama_at: null, hpp_satuan_estimasi: null, hpp_sumber: null, nilai_hpp_estimasi: null, nilai_jual: null, potensi_nilai_hpp: 10, potensi_nilai_jual: 20 })], { catatan: "=CATATAN", gudang: "@GUDANG" }), error: null });
    const r = await minta(ID, "format=xlsx");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("spreadsheetml");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await r.arrayBuffer());
    expect(book.worksheets.map((w) => w.name)).toEqual(["Selisih langsung", "Belum dihitung", "Ringkasan dan filter"]);
    let rumus = 0, teks = 0;
    for (const w of book.worksheets) w.eachRow((row) => row.eachCell((c) => {
      if (typeof c.value === "object" && c.value !== null && ("formula" in c.value || "sharedFormula" in c.value)) rumus++;
      if (typeof c.value === "string") { teks++; expect(/^[=+\-@\t]/.test(c.value) && !/^-\d/.test(c.value)).toBe(false); }
    }));
    expect(rumus).toBe(0);
    expect(teks).toBeGreaterThan(10);
  });
  it("SO-KURANG-TANPA-HPP: unduhan memuat peringatan tak-memblokir dan teks 'lolos dengan nilai Rp 0' pada baris; 'Posting akan ditolak' = Tidak", async () => {
    const msg = "1 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti";
    rpc.mockResolvedValue({ data: jawab("OWNER", [baris({ kode: "DC0005", nama: "Happy Cat Minkas", flag_hpp_kosong: true, hpp_satuan_estimasi: 0, nilai_hpp_estimasi: 0 })], { jumlah_hpp_kosong_kurang: 1, peringatan_posting: [msg] }), error: null });
    const t = await (await minta(ID, "format=csv")).text();
    expect(t).toContain("Peringatan posting (tidak memblokir)"); expect(t).toContain(msg); expect(t).toContain("Tanpa harga modal: lolos dengan nilai Rp 0 (isi HPP nanti)");
    expect(t).not.toMatch(/Posting akan ditolak[^\n]*Ya/);
  });
  it("galat database lain tidak bocor: pesan umum 500; fungsi belum ada 503; SO selesai 409; jawaban rusak 500", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "relation public.rahasia_internal hilang" } });
    let r = await minta(ID, "format=csv");
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain("rahasia_internal");
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "x" } });
    expect((await minta(ID, "format=csv")).status).toBe(503);
    rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "OPNAME_SELISIH_BUKAN_TERBUKA: sudah Selesai" } });
    expect((await minta(ID, "format=csv")).status).toBe(409);
    rpc.mockResolvedValueOnce({ data: { versi: 9 }, error: null });
    r = await minta(ID, "format=xlsx");
    expect(r.status).toBe(500);
    rpc.mockRejectedValueOnce(new Error("boom rahasia"));
    r = await minta(ID, "format=csv");
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain("rahasia");
  });
});
