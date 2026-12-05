// PR B: panel pantau selisih langsung + unduhan. Aturan: hanya Owner/Finance (database menjawab 42501 untuk peran lain -> panel tidak tampil),
// total minus/plus/neto/belum dihitung/terjual sejak kunci tampil terpisah, peringatan posting-akan-ditolak, label PERKIRAAN, saringan + Excel,
// Keputusan pemilik 4 Des 2026: petugas yang boleh menghitung melihat angka langsung di LAYAR HITUNG (opname_hitung_langsung, HitungLangsung.test.tsx); panel Owner/Finance ini
// tidak ditampilkan untuk peran PETUGAS dan layar hitung tidak memuat panel/pustaka panel ini.
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ rpc: null as null | { data: unknown; error: unknown }, calls: [] as unknown[][] }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async (...a: unknown[]) => { st.calls.push(a); return st.rpc; } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { SelisihLangsungPanel } from "./SelisihLangsungPanel";
import { SelisihLangsungTabel } from "./SelisihLangsungTabel";
import { GET } from "@/app/(app)/laporan/hasil-opname/selisih/[id]/unduh/route";
import { bacaSelisihLangsung } from "@/lib/opname-selisih-langsung";

const OID = "11111111-1111-4111-8111-111111111111";
const baris = (o: Record<string, unknown>) => ({
  item_id: `id-${o.kode}`, nama: `Barang ${o.kode}`, satuan: "PCS", belum_dihitung: false, arah: "kurang", qty_sistem_saat_kunci: 10, qty_hitung: 8, selisih_qty: -2, stok_sekarang: 7,
  bergerak_sejak_kunci: -3, terjual_sejak_kunci: 3, masuk_sejak_kunci: 0, keluar_lain_sejak_kunci: 0, kunci_pertama_at: "2026-12-04T01:00:00Z", hpp_satuan_estimasi: 100,
  hpp_sumber: "FIFO lapisan gudang", nilai_hpp_estimasi: -200, harga_jual: 150, nilai_jual: -300, potensi_nilai_hpp: null, potensi_nilai_jual: null,
  flag_hpp_kosong: false, flag_perlu_ulang: false, flag_di_luar_lingkup: false, flag_barang_tidak_valid: false, ...o,
});
const belumBaris = (kode: string) => baris({ kode, belum_dihitung: true, arah: null, qty_sistem_saat_kunci: null, qty_hitung: null, selisih_qty: null, bergerak_sejak_kunci: null, terjual_sejak_kunci: null,
  masuk_sejak_kunci: null, keluar_lain_sejak_kunci: null, kunci_pertama_at: null, hpp_satuan_estimasi: null, hpp_sumber: null, nilai_hpp_estimasi: null, nilai_jual: null, potensi_nilai_hpp: 300, potensi_nilai_jual: 500, stok_sekarang: 5 });
const jawaban = (ring: Record<string, unknown> = {}, rows?: unknown[]) => ({
  versi: 1,
  ringkasan: { cakupan: "global", status: "Terbuka", order_id: OID, no_opname: "OPO.00035", tanggal_mulai: "2026-12-03", gudang_id: "w1", gudang: "WH VET GRND", cabang_id: "b1", metode_biaya: "fifo",
    dihitung_pada: "2026-12-04T03:00:00Z", perkiraan: true, catatan: "PERKIRAAN: …", jumlah_dihitung: 3, jumlah_kurang: 2, jumlah_lebih: 1, jumlah_sama: 0, jumlah_belum_dihitung: 1, jumlah_belum_dihitung_stok_nol: 0,
    minus_qty: 1383, minus_hpp: 4114964, minus_jual: 15631843, plus_qty: 120, plus_hpp: 1403020, plus_jual: 1490279, neto_qty: -1263, neto_hpp: -2711944, neto_jual: -14141564,
    terjual_sejak_kunci_qty: 3, masuk_sejak_kunci_qty: 2, keluar_lain_sejak_kunci_qty: 1, jumlah_bergerak_sejak_kunci: 2, belum_dihitung_qty: 5, belum_dihitung_potensi_hpp: 300, belum_dihitung_potensi_jual: 500,
    jumlah_hpp_kosong_kurang: 0, jumlah_hpp_kosong_lebih: 0, jumlah_hpp_kosong_belum_dihitung: 0, jumlah_perlu_ulang: 0, jumlah_di_luar_lingkup: 0, jumlah_barang_tidak_valid: 0,
    posting_akan_ditolak: false, alasan_posting_ditolak: [], peran_lihat: "OWNER", ...ring },
  baris: rows ?? [baris({ kode: "A1" }), baris({ kode: "B2", arah: "lebih", selisih_qty: 1, qty_hitung: 11, nilai_hpp_estimasi: 50, nilai_jual: 80, stok_sekarang: 10, bergerak_sejak_kunci: 0, terjual_sejak_kunci: 0 }), belumBaris("D4")],
});
const render = async () => { const el = await SelisihLangsungPanel({ orderId: OID }); return el ? renderToStaticMarkup(el) : ""; };

beforeEach(() => { st.calls = []; });

describe("SelisihLangsungPanel", () => {
  it("Owner/Finance: kartu minus/plus/neto/belum dihitung/sejak kunci, label PERKIRAAN, angka dari jawaban database", async () => {
    st.rpc = { data: jawaban(), error: null };
    const html = await render();
    expect(st.calls[0]).toEqual(["opname_selisih_langsung", { p_order_id: OID }]);
    expect(html).toContain("PANTAU SELISIH (PERKIRAAN)");
    expect(html).toContain("MINUS (2 barang)");
    expect(html).toContain("1.383 unit");
    expect(html).toContain("−Rp 4.114.964");
    expect(html).toContain("−Rp 15.631.843");
    expect(html).toContain("PLUS (1 barang)");
    expect(html).toContain("Rp 1.403.020");
    expect(html).toContain("−Rp 2.711.944");
    expect(html).toContain("BELUM DIHITUNG (tidak dianggap nol)");
    expect(html).toContain("Tidak masuk total minus/plus");
    expect(html).toContain("Terjual 3 · masuk 2 · keluar lain 1");
    expect(html).toContain("hanya barang yang sudah DIKUNCI");
    expect(html).not.toContain("DITOLAK");
  });
  it("posting benar-benar akan ditolak (alasan lain): banner merah dengan alasan", async () => {
    st.rpc = { data: jawaban({ posting_akan_ditolak: true, alasan_posting_ditolak: ["Gudang SO ini tidak aktif (posting menolak)"] }), error: null };
    const html = await render();
    expect(html).toContain("posting akan DITOLAK: Gudang SO ini tidak aktif");
    expect(html).not.toContain("data-tanpa-harga-kurang");
  });
  it("SO-KURANG-TANPA-HPP: kurang tanpa harga modal = banner AMBER (bukan merah) dengan jumlah, nama, qty, gudang; tidak lagi 'DITOLAK'", async () => {
    const tanpa = (kode: string, qty: number) => baris({ kode, nama: `Barang ${kode}`, selisih_qty: -qty, qty_hitung: 10 - qty, flag_hpp_kosong: true, hpp_satuan_estimasi: 0, nilai_hpp_estimasi: 0, nilai_jual: -150 * qty });
    st.rpc = { data: jawaban({ jumlah_hpp_kosong_kurang: 2, peringatan_posting: ["2 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti"] }, [tanpa("DC0005", 5), tanpa("WT01", 2), baris({ kode: "OK1" })]), error: null };
    const html = await render();
    expect(html).toContain("data-tanpa-harga-kurang");
    expect(html).toContain("2 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti");
    expect(html).toContain("Barang DC0005 (DC0005) · kurang 5 PCS · gudang WH VET GRND");
    expect(html).toContain("Barang WT01 (WT01) · kurang 2 PCS · gudang WH VET GRND");
    expect(html).not.toContain("Barang OK1 (OK1) · kurang");
    expect(html).toContain("#fffbeb");
    expect(html).not.toContain("posting akan DITOLAK"); expect(html).not.toContain("#fef2f2"); expect(html).not.toContain("#b91c1c;\"\u003eTanpa harga modal");
    expect((html.match(/data-baris-tanpa-harga=/g) ?? []).length).toBe(2); // dua baris amber di tabel (bukan merah)
    expect(html).toContain("Kurang tanpa HPP (lolos Rp 0): <b>2</b>");
  });
  it("SO-KURANG-TANPA-HPP: tanpa barang kurang tanpa harga = tanpa banner amber; selisih lebih tanpa harga tidak memunculkannya", async () => {
    st.rpc = { data: jawaban({}, [baris({ kode: "A1" }), baris({ kode: "B2", arah: "lebih", selisih_qty: 1, qty_hitung: 11, nilai_hpp_estimasi: 0, flag_hpp_kosong: true })]), error: null };
    expect(await render()).not.toContain("data-tanpa-harga-kurang");
  });
  it("SO-KURANG-TANPA-HPP: server lama tanpa peringatan_posting tetap menampilkan banner dari baris (kalimat dihitung dari baris)", async () => {
    const r = jawaban({ jumlah_hpp_kosong_kurang: 1 }, [baris({ kode: "DC0005", flag_hpp_kosong: true, hpp_satuan_estimasi: 0, nilai_hpp_estimasi: 0 })]) as { ringkasan: Record<string, unknown> };
    delete r.ringkasan.peringatan_posting;
    st.rpc = { data: r, error: null };
    expect(await render()).toContain("1 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti");
  });
  it("tabel awal: hanya baris yang sudah dihitung; belum dihitung hanya lewat saringannya", async () => {
    st.rpc = { data: jawaban(), error: null };
    const html = await render();
    expect(html).toContain("A1"); expect(html).toContain("B2");
    expect(html).not.toContain("Barang D4");
  });
  it.each(["42501", "PGRST202", "42883"])("kode %s (peran lain / DB belum diperbarui): panel TIDAK tampil sama sekali", async (code) => {
    st.rpc = { data: null, error: { code, message: "x" } };
    expect(await render()).toBe("");
  });
  it("klien database tanpa rpc / melempar galat: panel menjadi pesan, halaman tidak jatuh", async () => {
    st.rpc = null; // klien tiruan mengembalikan undefined -> destructuring gagal di dalam panel
    const html = await render();
    expect(html).toContain("belum dapat dimuat");
  });
  it("galat lain: pesan gagal, tanpa angka", async () => {
    st.rpc = { data: null, error: { code: "57014", message: "timeout" } };
    const html = await render();
    expect(html).toContain("belum dapat dimuat");
    expect(html).not.toContain("MINUS");
  });
  it("bentuk jawaban tidak sah: pesan, tidak menebak", async () => {
    st.rpc = { data: { versi: 1, ringkasan: {}, baris: [] }, error: null };
    const html = await render();
    expect(html).toContain("tidak valid");
    expect(html).not.toContain("MINUS");
  });
});

describe("SelisihLangsungTabel", () => {
  const rows = bacaSelisihLangsung(jawaban())!.baris;
  const html = renderToStaticMarkup(<SelisihLangsungTabel orderId={OID} baris={rows} stokNolTakTampil={0} />);
  it("tautan Excel/CSV menunjuk rute unduhan dengan saringan", () => {
    expect(html).toContain(`/laporan/hasil-opname/selisih/${OID}/unduh?format=xlsx&amp;arah=semua&amp;cari=`);
    expect(html).toContain(`/laporan/hasil-opname/selisih/${OID}/unduh?format=csv&amp;arah=semua&amp;cari=`);
  });
  it("pilihan saringan: minus saja, plus saja, belum dihitung, bendera, bergerak", () => {
    for (const t of ["Minus saja", "Plus saja", "Belum dihitung", "Bermasalah (bendera)", "Bergerak sejak kunci"]) expect(html).toContain(t);
  });
  it("total terfilter dan nilai per baris bertanda", () => {
    expect(html).toContain("2 baris tampil");
    expect(html).toContain("−2"); expect(html).toContain("+1");
    expect(html).toContain("−Rp 200"); expect(html).toContain("Rp 50");
  });
  it("tanpa baris: pesan belum ada hitungan dikunci", () => {
    expect(renderToStaticMarkup(<SelisihLangsungTabel orderId={OID} baris={[]} stokNolTakTampil={0} />)).toContain("Belum ada hitungan yang dikunci");
  });
  it("penomoran: 250 baris -> 100 pertama + petunjuk halaman", () => {
    const banyak = bacaSelisihLangsung(jawaban({}, Array.from({ length: 250 }, (_, i) => baris({ kode: `K${String(i).padStart(3, "0")}` }))))!.baris;
    const h = renderToStaticMarkup(<SelisihLangsungTabel orderId={OID} baris={banyak} stokNolTakTampil={0} />);
    expect(h.match(/<tr/g)!.length).toBe(101);
    expect(h).toContain("Baris 1–100 dari 250");
  });
});

describe("unduhan", () => {
  const get = (q: string, id = OID) => GET(new Request(`http://x/laporan/hasil-opname/selisih/${id}/unduh?${q}`), { params: Promise.resolve({ id }) });
  it("xlsx: lembar Selisih langsung (hanya sesuai saringan), Belum dihitung, Ringkasan; angka tetap angka; rumus diamankan", async () => {
    st.rpc = { data: jawaban({}, [baris({ kode: "=CMD()", nama: "+Racun" }), baris({ kode: "B2", arah: "lebih", selisih_qty: 1, qty_hitung: 11, nilai_hpp_estimasi: 50, nilai_jual: 80 }), belumBaris("D4")]), error: null };
    const res = await get("format=xlsx&arah=minus");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
    expect(book.worksheets.map((w) => w.name)).toEqual(["Selisih langsung", "Belum dihitung", "Ringkasan dan filter"]);
    const s1 = book.getWorksheet("Selisih langsung")!;
    expect(s1.rowCount).toBe(2); // judul + 1 baris minus (B2 plus dan D4 belum dihitung tidak ikut)
    expect(s1.getRow(2).getCell(1).value).toBe("'=CMD()");
    expect(s1.getRow(2).getCell(2).value).toBe("'+Racun");
    expect(s1.getRow(2).getCell(7).value).toBe(-2);
    expect(typeof s1.getRow(2).getCell(14).value).toBe("number");
    expect(book.getWorksheet("Belum dihitung")!.rowCount).toBe(2);
    const info = book.getWorksheet("Ringkasan dan filter")!;
    const teks = info.getSheetValues().flat().join("|");
    expect(teks).toContain("PERKIRAAN");
    expect(teks).toContain("Minus saja");
  });
  it("csv: berisi bagian belum dihitung dan ringkasan", async () => {
    st.rpc = { data: jawaban(), error: null };
    const res = await get("format=csv&arah=semua");
    const t = await res.text();
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(t).toContain("Belum dihitung (tidak dianggap nol)");
    expect(t).toContain("Ringkasan dan filter");
    expect(t).toContain("A1");
  });
  it("peran lain 42501 -> 403 tanpa data; DB belum diperbarui -> 503; SO tidak terbuka -> 409", async () => {
    st.rpc = { data: null, error: { code: "42501", message: "x" } };
    expect((await get("format=xlsx")).status).toBe(403);
    st.rpc = { data: null, error: { code: "PGRST202", message: "x" } };
    expect((await get("format=xlsx")).status).toBe(503);
    st.rpc = { data: null, error: { code: "P0001", message: "OPNAME_SELISIH_BUKAN_TERBUKA: sudah Selesai" } };
    expect((await get("format=xlsx")).status).toBe(409);
  });
  it("format salah / id bukan uuid -> 400 tanpa memanggil database", async () => {
    st.rpc = { data: jawaban(), error: null };
    expect((await get("format=pdf")).status).toBe(400);
    expect((await get("format=xlsx", "bukan-uuid")).status).toBe(400);
    expect(st.calls).toHaveLength(0);
  });
  it("saringan dari query tak dikenal jatuh ke 'semua' (tidak membocorkan belum dihitung sebagai nol)", async () => {
    st.rpc = { data: jawaban(), error: null };
    const res = await get("format=csv&arah=ngawur");
    const t = await res.text();
    expect(t).toContain("A1"); expect(t).toContain("B2");
  });
});

describe("layar hitung dan panel Owner/Finance terpisah", () => {
  it("peran PETUGAS (gerbang database mengizinkan menghitung): panel Owner/Finance tidak tampil (angkanya ada di layar hitung)", async () => {
    st.rpc = { data: jawaban({ peran_lihat: "PETUGAS" }), error: null };
    expect(await render()).toBe("");
    st.rpc = { data: jawaban({ peran_lihat: "OWNER" }), error: null };
    expect(await render()).toContain("PANTAU SELISIH (PERKIRAAN)");
    st.rpc = { data: jawaban({ peran_lihat: "FINANCE" }), error: null };
    expect(await render()).toContain("PANTAU SELISIH (PERKIRAAN)");
  });
  it("layar hitung memanggil HANYA opname_hitung_langsung (lewat DaftarHitung dan server action), tidak fungsi panel", () => {
    const d = path.resolve(__dirname, "../../../../kasir/opname/[id]");
    expect(readFileSync(path.join(d, "DaftarHitung.tsx"), "utf8")).toContain('rpc("opname_hitung_langsung"');
    expect(readFileSync(path.join(d, "hitung-langsung-actions.ts"), "utf8")).toContain('rpc("opname_hitung_langsung"');
  });
  const dir = path.resolve(__dirname, "../../../../kasir/opname/[id]");
  it("tidak satu pun berkas layar hitung kasir/petugas memuat panel, fungsi panel, atau pustaka panel selisih langsung", () => {
    const files = readdirSync(dir).filter((f) => /\.(tsx?|ts)$/.test(f) && !f.endsWith(".test.tsx") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) {
      const src = readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/opname_selisih_langsung|SelisihLangsung|opname-selisih-langsung/);
    }
  });
  it("halaman detail memasang panel sebagai blok terpisah hanya untuk SO Terbuka", () => {
    const src = readFileSync(path.resolve(__dirname, "page.tsx"), "utf8");
    expect(src).toContain('order.status === "Terbuka" && !partialResult ? await SelisihLangsungPanel({ orderId: order.id }) : null');
  });
});
