import { describe, expect, it } from "vitest";
import { muatRingkasanOnline, terapkanSaringanOnline } from "../online-ringkasan-server";
import { SARINGAN_KOSONG } from "../online-ringkasan";

import { klienPenjualanOnline, orderTiruan as mk } from "@/test-support/klien-penjualan-online";

const klien = klienPenjualanOnline;

describe("muatRingkasanOnline", () => {
  it("menjumlah SELURUH himpunan (1.200 order = 3 halaman 500), bukan satu halaman", async () => {
    const tabel = Array.from({ length: 1200 }, (_, i) => mk(i));
    const { db, catatan } = klien(tabel);
    const { ringkasan, dibatalkan } = await muatRingkasanOnline(db, SARINGAN_KOSONG);
    expect(ringkasan).toMatchObject({ pesanan: 1200, produk: 2, qty: 2400, total: 1200 * 20000, selisihBaris: 0 });
    expect(ringkasan.produkRinci.map((p) => [p.kode, p.qty, p.total])).toEqual([["BOLT", 1200, 600 * 20000], ["JIO", 1200, 600 * 20000]]);
    expect(dibatalkan).toBe(0);
    expect(catatan.filter((c) => !c.head).map((c) => c.range)).toEqual([[0, 499], [500, 999], [1000, 1499]]);
  });
  it("order batal tidak masuk total, dihitung terpisah dengan saringan yang sama (tanggal/channel/status)", async () => {
    const tabel = [mk(1), mk(2), mk(3, { voided_at: "2026-12-06T00:00:00Z" }), mk(4, { voided_at: "2026-12-06T00:00:00Z", created_at: "2026-11-01T00:00:00Z" })];
    const s = { dari: "2026-12-01", sampai: "2026-12-09", channel: "Shopee", status: "piutang" as const };
    const { db, catatan } = klien(tabel);
    const r = await muatRingkasanOnline(db, s);
    expect(r.ringkasan.pesanan).toBe(2);
    expect(r.dibatalkan).toBe(1); // #4 di luar rentang tanggal
    const f = catatan.map((c) => c.filters.join("|"));
    expect(f[0]).toContain("voided_at is null"); expect(f[0]).toContain("channel=Shopee"); expect(f[0]).toContain("marketplace_status=piutang");
    expect(f[0]).toContain("created_at>=2026-12-01T00:00:00+07:00"); expect(f[0]).toContain("created_at<2026-12-10T00:00:00+07:00");
    expect(f.some((x) => x.includes("voided_at not null") && x.includes("channel=Shopee"))).toBe(true);
  });
  it("status Lunas = marketplace_status kosong; hanya order bersaluran (channel tidak null)", async () => {
    const tabel = [mk(1, { marketplace_status: null }), mk(2), mk(3, { marketplace_status: null, channel: null })];
    const { db } = klien(tabel);
    const r = await muatRingkasanOnline(db, { ...SARINGAN_KOSONG, status: "lunas" });
    expect(r.ringkasan.pesanan).toBe(1);
  });
  it("tidak memakai limit 200 dan tidak mengirim kolom harga beli/HPP", async () => {
    const { db, catatan } = klien([mk(1)]);
    await muatRingkasanOnline(db, SARINGAN_KOSONG);
    const sel = catatan.map((c) => c.select).join(" ");
    expect(sel).not.toMatch(/hpp|harga_beli|cost/i);
    expect(sel).toContain("sale_items(");
  });
  it("galat baca → melempar (gagal tertutup), tidak pernah total sebagian", async () => {
    await expect(muatRingkasanOnline(klien([mk(1)], { galatRingkasan: true }).db, SARINGAN_KOSONG)).rejects.toThrow();
  });
  it("data berubah di tengah pembacaan (jumlah halaman berbeda) → melempar, bukan total campur", async () => {
    const tabel = Array.from({ length: 1200 }, (_, i) => mk(i));
    await expect(muatRingkasanOnline(klien(tabel, { ubahSetelahHalamanPertama: true }).db, SARINGAN_KOSONG)).rejects.toThrow();
  });
  it("terapkanSaringanOnline dipakai bersama oleh daftar: order aktif vs batal", () => {
    const hasil: string[] = [];
    const q: Record<string, unknown> = {};
    for (const k of ["eq", "is", "not", "gte", "lt"]) q[k] = (...a: unknown[]) => { hasil.push(`${k}:${a.join(",")}`); return q; };
    terapkanSaringanOnline(q, SARINGAN_KOSONG, false);
    expect(hasil).toEqual(["not:channel,is,", "is:voided_at,"]);
  });
});
