import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { susunTransit, type DokPemindahan, type DokPermintaan, type LapisBiaya, type BarisTransit } from "@/lib/stok-transit";

const SEKARANG = new Date();
const lalu = (jam: number) => new Date(SEKARANG.getTime() - jam * 3600_000).toISOString();

const state = vi.hoisted(() => ({ akses: true, dibaca: 0, galat: "", baris: [] as unknown[] }));
vi.mock("@/lib/stok-transit-server", () => ({
  periksaAksesTransit: async () => state.akses,
  muatCabangTransit: async () => [{ id: "b-dc", name: "Kamo DC" }, { id: "b-cms", name: "Kamo CMS" }],
  muatTransit: async () => { state.dibaca++; if (state.galat) throw new Error(state.galat); return state.baris; },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a> }));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ siap, children, ringkasan, filter, aksi }: { siap: boolean; children?: unknown; ringkasan?: unknown; filter?: unknown; aksi?: unknown }) => <div>{aksi as never}{filter as never}{siap ? <>{ringkasan as never}{children as never}</> : "BELUM"}</div>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <div>{items.map((i) => `${i.label}=${i.nilai}`).join("|")}</div>,
  TabelKosong: ({ pesan }: { pesan: string }) => <tr><td>{pesan}</td></tr>,
}));
import Page from "./page";

const gudang = (id: string, code: string, name: string, cabang: string, cabangId: string) => ({ id, code, name, branch_id: cabangId, branches: { id: cabangId, name: cabang } });
const brg = (id: string, code: string, name: string) => ({ id, code, name, unit: "PCS" });
const kirim: DokPemindahan = {
  id: "t3", no_pemindahan: "IT.2026.12.00003", tanggal: "2026-12-01", created_at: lalu(13 * 24), status: "Sedang dikirim", keterangan: null,
  from: gudang("w-dc", "DC_VET_CMGG", "DC VET CMGG", "Kamo DC", "b-dc"), to: gudang("w-cms", "WH_VET_CMS", "WH VET CMS", "Kamo CMS", "b-cms"), pembuat: { full_name: "Amanda" },
  stock_transfer_items: [{ item_id: "i1", qty: 9, selected_qty: 9, satuan: "PCS", faktor: 1, items: brg("i1", "A1", "Royal Canin 2kg") }],
};
const baru: DokPemindahan = { ...kirim, id: "t9", no_pemindahan: "IT.2026.12.00299", created_at: lalu(5), tanggal: "2026-12-14" };
const dua: DokPemindahan = { ...kirim, id: "t5", no_pemindahan: "IT.2026.12.00100", created_at: lalu(50) };
const permintaan: DokPermintaan = {
  id: "p1", no_request: "PRM-20261207-0002", status: "Dikirim", shipped_at: lalu(30), created_at: lalu(80),
  sender: gudang("w-dc", "DC_VET_CMGG", "DC VET CMGG", "Kamo DC", "b-dc"), tujuan: { id: "b-pj", name: "Hpy Pets Clinic Pejuang" }, pengirim: { full_name: "AMANDA" },
  stock_request_items: [{ item_id: "i1", nama: "Royal Canin 2kg", satuan: "BOX", faktor: 10, qty_dikirim: 2, items: brg("i1", "A1", "Royal Canin 2kg") }],
};
const lapis: LapisBiaya[] = [
  { source_ref: "IT.2026.12.00003", source: "transfer", item_id: "i1", qty_in: 9, unit_cost: 1000 },
  { source_ref: "IT.2026.12.00100", source: "transfer", item_id: "i1", qty_in: 9, unit_cost: 1000 },
  { source_ref: "PRM-20261207-0002", source: "kirim-permintaan", item_id: "i1", qty_in: 20, unit_cost: 1500 },
];
const susun = (): BarisTransit[] => susunTransit({ pemindahan: [kirim, baru, dua], terima: [], permintaan: [permintaan], lapis }, SEKARANG);

beforeEach(() => { state.akses = true; state.dibaca = 0; state.galat = ""; state.baris = susun(); });
const render = async (sp: Record<string, string>) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));

it("tanpa akses: ditolak dan data tidak dibaca", async () => {
  state.akses = false;
  expect(await render({ tampil: "1" })).toContain("belum diizinkan");
  expect(state.dibaca).toBe(0);
});
it("belum menekan Tampilkan: laporan tidak dibaca", async () => {
  expect(await render({})).toContain("BELUM");
  expect(state.dibaca).toBe(0);
});
it("bawaan: hanya kiriman lebih dari 1 hari; kartu ringkasan; kiriman baru tidak ikut tetapi terhitung di 'seluruh transit'", async () => {
  const html = await render({ tampil: "1" });
  expect(html).toContain("IT.2026.12.00003");
  expect(html).toContain("IT.2026.12.00100");
  expect(html).toContain("PRM-20261207-0002");
  expect(html).not.toContain("IT.2026.12.00299");
  expect(html).toContain("Kiriman transit=3 kiriman");
  expect(html).toContain("Lebih dari 1 hari=3 kiriman");
  expect(html).toContain("Lebih dari 3 hari=1 kiriman");
  expect(html).toContain("Total sisa qty=38"); // 9 + 9 + 20
  expect(html).toContain("Total nilai (HPP saat kirim)=Rp 48.000"); // 9000 + 9000 + 30000
  expect(html).toContain("Seluruh transit saat ini: 4 kiriman, 3 di antaranya lebih dari 1 hari");
});
it("umur 0 = semua kiriman termasuk yang baru", async () => {
  const html = await render({ tampil: "1", umur: "0" });
  expect(html).toContain("IT.2026.12.00299");
  expect(html).toContain("Kiriman transit=4 kiriman");
});
it("umur: kuning untuk lebih dari 1 hari, merah untuk lebih dari 3 hari, label hari penuh", async () => {
  const html = await render({ tampil: "1", umur: "0" });
  expect(html).toMatch(/data-bucket="lewat3"[^>]*>[\s\S]*?13 hari/);
  expect(html).toContain('data-bucket="lewat1"');
  expect(html).toContain("2 hari"); // 50 jam
  expect(html).toContain("&lt; 1 hari"); // 5 jam
  expect(html).toContain("#b91c1c");
  expect(html).toContain("#b45309");
});
it("tabel: tautan dokumen, dari/ke (gudang + cabang), pengirim, barang dan sisa", async () => {
  const html = await render({ tampil: "1" });
  expect(html).toContain('href="/pos/pemindahan/t3"');
  expect(html).toContain('href="/pos/permintaan/p1"');
  expect(html).toContain("DC VET CMGG");
  expect(html).toContain("WH VET CMS");
  expect(html).toContain("Kamo CMS");
  expect(html).toContain("Hpy Pets Clinic Pejuang");
  expect(html).toContain("Amanda");
  expect(html).toContain("Royal Canin 2kg");
  expect(html).toContain("Rp 9.000");
  expect(html).toContain("Rp 30.000");
  expect(html).toContain("Pemindahan Barang");
  expect(html).toContain("Permintaan Barang");
  expect(html).toContain("data-transit-item");
});
it("filter diterapkan di server: asal, tujuan, jenis, status", async () => {
  expect(await render({ tampil: "1", umur: "0", jenis: "permintaan" })).not.toContain("IT.2026.12.00003");
  expect(await render({ tampil: "1", umur: "0", tujuan: "b-pj" })).toContain("PRM-20261207-0002");
  expect(await render({ tampil: "1", umur: "0", tujuan: "b-pj" })).not.toContain("IT.2026.12.00003");
  expect(await render({ tampil: "1", umur: "0", asal: "b-tidak-ada" })).toContain("Tidak ada kiriman transit yang cocok");
  expect(await render({ tampil: "1", umur: "0", status: "Dikirim" })).not.toContain("IT.2026.12.00003");
});
it("tidak ada transit sama sekali: pesan kosong yang jelas", async () => {
  state.baris = [];
  expect(await render({ tampil: "1" })).toContain("Tidak ada barang yang sedang di transit.");
});
it("nilai tidak lengkap diberi tanda * dan dijelaskan; tidak ada nilai karangan", async () => {
  state.baris = susunTransit({ pemindahan: [kirim], terima: [], permintaan: [], lapis: [] }, SEKARANG);
  const html = await render({ tampil: "1" });
  expect(html).toContain("tidak punya catatan HPP kirim");
  expect(html).toContain("Total nilai (HPP saat kirim)=Rp 0");
});
it("galat baca: pesan galat terklasifikasi, bukan data sebagian dan bukan teks mentah database", async () => {
  state.galat = "canceling statement due to statement timeout";
  const html = await render({ tampil: "1" });
  expect(html).toContain("melewati batas waktu");
  expect(html).not.toContain("canceling statement");
  expect(html).not.toContain("data-transit-row");
});
it("formulir filter memakai GET (bawaan LaporanPage) dan memuat semua kontrol", async () => {
  const html = await render({});
  for (const n of ["umur", "asal", "tujuan", "jenis", "status"]) expect(html).toContain(`name="${n}"`);
  expect(html).toContain("Lebih dari 1 hari");
});
