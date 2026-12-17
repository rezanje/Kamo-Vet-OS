// Daftar Penjualan Online: ringkasan (order, produk, qty, total harga) untuk SELURUH hasil saringan, saringan aktif tampil,
// order batal dipisah, rincian per produk + unduhan, tabel tetap 200 terbaru, galat ringkasan tidak mematikan daftar.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { klienPenjualanOnline, orderTiruan, type CatatanKlien, type OrderTiruan } from "@/test-support/klien-penjualan-online";

const state = vi.hoisted(() => ({ klien: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.klien }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, back() {}, refresh() {} }), usePathname: () => "/penjualan/online", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a> }));
vi.mock("./actions", () => ({ tandaiCair: vi.fn(), cairkanSekaligus: vi.fn() }));

import Page from "./page";

const pasang = (tabel: OrderTiruan[], opsi: Parameters<typeof klienPenjualanOnline>[1] = {}) => { const k = klienPenjualanOnline(tabel, opsi); state.klien = k.db; return k.catatan; };
const buka = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));
const teks = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const kartu = (h: string, label: string) => new RegExp(`data-kartu="${label}"[^>]*>.*?<div[^>]*>([^<]*)</div><div[^>]*>([^<]*)</div>`).exec(h)?.[2];

let catatan: CatatanKlien[] = [];
beforeEach(() => { catatan = []; });

describe("Penjualan Online: ringkasan atas daftar", () => {
  it("1.800 order (> 200 baris tabel, > 3 halaman baca): angka = SELURUH himpunan, tabel tetap 200", async () => {
    const tabel = Array.from({ length: 1800 }, (_, i) => orderTiruan(i));
    catatan = pasang(tabel);
    const h = await buka();
    expect(kartu(h, "Jumlah order")).toBe("1.800");
    expect(kartu(h, "Produk berbeda")).toBe("2");
    expect(kartu(h, "Total qty")).toBe("3.600");
    expect(kartu(h, "Total harga")).toBe("Rp 36.000.000");
    expect((h.match(/<tr>\s*<td style="font-weight:500/g) ?? []).length).toBe(200);
    expect(teks(h)).toContain("tabel menampilkan 200 terbaru");
  });
  it("order batal tidak ikut angka dan tidak tampil di tabel, tapi jumlahnya dilaporkan", async () => {
    catatan = pasang([orderTiruan(1), orderTiruan(2), orderTiruan(3, { voided_at: "2026-12-06T00:00:00Z", total: 999999 })]);
    const h = await buka();
    expect(kartu(h, "Jumlah order")).toBe("2");
    expect(kartu(h, "Total harga")).toBe("Rp 40.000");
    expect(h).toContain('data-dibatalkan="1"');
    expect(teks(h)).toContain("Order dibatalkan (void) tidak ikut dihitung: 1 order");
  });
  it("saringan aktif ditampilkan dan diteruskan ke SEMUA bacaan (tabel, ringkasan, batal)", async () => {
    catatan = pasang([orderTiruan(1), orderTiruan(2, { created_at: "2026-11-01T03:00:00Z" }), orderTiruan(3, { channel: "Tokopedia" }), orderTiruan(4, { marketplace_status: "cair" })]);
    const h = await buka({ dari: "2026-12-01", sampai: "2026-12-09", channel: "Shopee", status: "piutang" });
    expect(h).toMatch(/data-saringan-aktif[^>]*>1 Des 2026 – 9 Des 2026 · Shopee · Belum cair</);
    expect(kartu(h, "Jumlah order")).toBe("1");
    // Bacaan piutang pencairan (tanpa saringan) memang terpisah; yang dicek = tabel, ringkasan, dan hitungan batal.
    const bacaan = catatan.filter((c) => c.tabel === "sales" && c.filters.includes("channel not null")).map((c) => c.filters.join("|"));
    expect(bacaan.length).toBeGreaterThanOrEqual(3);
    for (const f of bacaan) {
      expect(f).toContain("channel=Shopee"); expect(f).toContain("marketplace_status=piutang");
      expect(f).toContain("created_at>=2026-12-01T00:00:00+07:00"); expect(f).toContain("created_at<2026-12-10T00:00:00+07:00");
    }
    expect(h).toContain("Hapus saringan");
  });
  it("tanpa saringan: label bawaan, tanpa tombol hapus saringan; alamat asing dibuang", async () => {
    catatan = pasang([orderTiruan(1)]);
    const h = await buka({ dari: "bukan-tanggal", channel: "Lazada", status: "x" });
    expect(h).toMatch(/data-saringan-aktif[^>]*>Semua tanggal · Semua channel · Semua status</);
    expect(h).not.toContain("Hapus saringan");
  });
  it("rincian per produk: kode, produk, order, qty, total; baris jumlah = total harga; unduhan CSV & Excel membawa saringan", async () => {
    catatan = pasang([orderTiruan(1), orderTiruan(2), orderTiruan(3)]);
    const h = await buka({ channel: "Shopee", dari: "2026-12-01" });
    expect(h).toContain("Rincian per produk (2 produk)");
    expect(h).toMatch(/data-produk="id:i1"[^>]*>.*?BOLT.*?Bolt.*?pcs.*?4.*?Rp 40\.000/);
    expect(h).toMatch(/data-produk="id:i2"[^>]*>.*?JIO.*?Jio.*?pcs.*?2.*?Rp 20\.000/);
    expect(h).toContain('href="/penjualan/online/unduh?format=csv&amp;dari=2026-12-01&amp;channel=Shopee"');
    expect(h).toContain('href="/penjualan/online/unduh?format=xlsx&amp;dari=2026-12-01&amp;channel=Shopee"');
    expect(h).toContain("<details");
  });
  it("definisi angka tampil di layar (satu sumber dengan kolom Total)", async () => {
    catatan = pasang([orderTiruan(1)]);
    const t = teks(await buka());
    expect(t).toContain("jumlah kolom Total tiap order");
    expect(t).toContain("satuan jual");
  });
  it("total order ≠ jumlah barisnya: peringatan terlihat, tidak diam-diam", async () => {
    catatan = pasang([orderTiruan(1, { total: 18000 })]);
    const h = await buka();
    expect(teks(h)).toContain("Total harga berbeda Rp 2.000");
  });
  it("galat baca ringkasan: ada peringatan, daftar order dan saringan tetap tampil (tidak ada total sebagian)", async () => {
    catatan = pasang([orderTiruan(1), orderTiruan(2)], { galatRingkasan: true });
    const h = await buka();
    expect(h).toContain("Ringkasan belum dapat dimuat lengkap");
    expect(h).not.toContain('data-kartu="Total harga"');
    expect(h).toContain("ONL-1"); expect(h).toContain("ONL-2");
    expect(h).toContain('aria-label="Saringan penjualan online"');
  });
  it("kosong: nol semua dan pesan tabel kosong sesuai ada/tidaknya saringan", async () => {
    catatan = pasang([]);
    const h = await buka();
    expect(kartu(h, "Jumlah order")).toBe("0"); expect(h).toContain("Belum ada order online.");
    expect(await buka({ channel: "WA" })).toContain("Tidak ada order online sesuai saringan.");
  });
  it("kolom Total di tabel tidak berubah (tetap sales.total per baris) dan komisi tetap tampil", async () => {
    catatan = pasang([orderTiruan(1, { total: 55000, komisi: 4000 })]);
    const h = await buka();
    expect(h).toContain("Rp 55.000"); expect(h).toContain("Rp 4.000");
  });
  it("tidak ada kolom harga beli/HPP yang dibaca", async () => {
    catatan = pasang([orderTiruan(1)]);
    await buka();
    expect(catatan.map((c) => c.select).join(" ")).not.toMatch(/hpp|harga_beli|cost/i);
  });
});

describe("Penjualan Online: formulir saringan tidak boleh terkirim lewat Enter", () => {
  it("formulir GET ke /penjualan/online dengan tombol Terapkan dan pagar Enter terpasang di sumber", async () => {
    catatan = pasang([orderTiruan(1)]);
    const h = await buka();
    expect(h).toMatch(/<form aria-label="Saringan penjualan online"[^>]*action="\/penjualan\/online" method="get"/);
    expect(h).toContain("Terapkan");
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./SaringanOnlineForm.tsx", import.meta.url), "utf8");
    expect(src).toContain("onKeyDownCapture={jagaEnterForm}");
  });
});

describe("Penjualan Online: piutang marketplace tidak boleh terpotong batas baris PostgREST (1.000)", () => {
  // Production: 2.251 order Shopee belum cair, Rp 93.265.803, tetapi kartu menampilkan Rp 40.714.619 (hanya 1.000 baris terbaca).
  const piutang = (jumlah: number, mulai = 0) => Array.from({ length: jumlah }, (_, i) => orderTiruan(mulai + i, {
    total: 10_000 + ((mulai + i) % 7) * 1_000, branch_id: (mulai + i) % 3 === 0 ? "b2" : "b1", branches: { name: (mulai + i) % 3 === 0 ? "Toko B" : "Toko A" },
  }));
  const jumlahTotal = (rows: OrderTiruan[]) => rows.reduce((a, o) => a + o.total, 0);
  const rpId = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

  it("2.251 order belum cair (> 1.000): 'Dana marketplace belum cair' = jumlah SEMUA order, bukan 1.000 pertama", async () => {
    const tabel = piutang(2251);
    catatan = pasang(tabel);
    const h = await buka();
    expect(jumlahTotal(tabel)).not.toBe(jumlahTotal(tabel.slice(0, 1000)));
    expect(teks(h)).toContain(`Dana marketplace belum cair: ${rpId(jumlahTotal(tabel))}.`);
  });
  it("daftar Pencairan Sekaligus: tiap toko memuat SEMUA ordernya (hitungan dan jumlah per toko)", async () => {
    const tabel = piutang(2251);
    catatan = pasang(tabel);
    const h = teks(await buka());
    const toko = (id: string) => tabel.filter((o) => o.branch_id === id);
    expect(h).toContain(`Shopee · Toko A — ${toko("b1").length} order · ${rpId(jumlahTotal(toko("b1")))}`);
    expect(h).toContain(`Shopee · Toko B — ${toko("b2").length} order · ${rpId(jumlahTotal(toko("b2")))}`);
  });
  it("jumlah kotak centang di form = jumlah order toko pertama (tidak terpotong)", async () => {
    const tabel = piutang(2251);
    catatan = pasang(tabel);
    const html = await buka();
    const toko = tabel.filter((o) => o.branch_id === tabel[0].branch_id).length; // toko pertama = toko order terlama
    expect((html.match(/<input[^>]*type="checkbox"[^>]*name="sale_id"/g) ?? []).length).toBe(toko);
  });
  it("tepat di batas: 1.000 dan 1.001 order sama-sama dihitung penuh", async () => {
    for (const n of [1000, 1001]) {
      const tabel = piutang(n);
      catatan = pasang(tabel);
      expect(teks(await buka())).toContain(`Dana marketplace belum cair: ${rpId(jumlahTotal(tabel))}.`);
    }
  });
  it("order sudah cair / batal tidak ikut piutang, walau banyak", async () => {
    const tabel = [...piutang(1200), ...Array.from({ length: 1300 }, (_, i) => orderTiruan(5000 + i, { marketplace_status: "cair", total: 99_999 })), orderTiruan(9000, { voided_at: "2026-12-06T00:00:00Z", total: 77_777 })];
    catatan = pasang(tabel);
    expect(teks(await buka())).toContain(`Dana marketplace belum cair: ${rpId(jumlahTotal(piutang(1200)))}.`);
  });
  it("galat baca piutang: tidak ada angka sebagian; halaman memberi peringatan, bukan Rp rendah", async () => {
    catatan = pasang(piutang(1500), { galatPiutang: true });
    const h = teks(await buka());
    expect(h).not.toMatch(/Dana marketplace belum cair: Rp/);
    expect(h).toContain("Dana belum cair belum dapat dimuat lengkap");
  });
});
