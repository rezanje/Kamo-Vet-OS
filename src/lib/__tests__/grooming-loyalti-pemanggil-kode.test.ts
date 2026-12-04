import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Penjaga SUMBER (statik, bukan perilaku): setiap tempat server yang menerjemahkan kode yang diketik kasir/dokter harus MENYERAHKAN pelanggan transaksi ke pembaca kode
// (kode loyalti tidak terbaca lewat select tabel: RLS, putaran 6; tanpa pelanggan kode LYL dianggap tidak ditemukan). Perilaku dua jalur (klinik tunggal, rombongan klinik) diuji
// pada grooming-loyalti-tagihan-klinik / grooming-loyalti-rombongan; kasir petshop dan POS back-office belum punya uji perilaku (harness aksi server terlalu besar), jadi dijaga di sini.
const baca = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");

describe("pemanggil pembaca kode menyerahkan pelanggan transaksi", () => {
  it("kasir petshop (checkout.ts): kode kampanye, voucher mentah, cek voucher-lewat-kampanye", () => {
    const t = baca("src/app/kasir/checkout.ts");
    expect(t).toContain("bacaKodeKampanye(supabase, kodeMasuk, { customerId })");
    expect(t).toContain("cekVoucherLewatKampanye(supabase, voucherCode, { customerId })");
    expect(t).toContain("bacaVoucherKode(supabase, voucherCode, customerId)");
    expect(t).not.toMatch(/from\("vouchers"\)/);
  });
  it("POS back-office (pos/transaksi/actions.ts)", () => {
    const t = baca("src/app/(app)/pos/transaksi/actions.ts");
    expect(t).toContain("bacaKodeKampanye(supabase, kodeMasuk, { customerId })");
    expect(t).toContain("bacaVoucherKode(supabase, voucherCode, customerId)");
    expect(t).not.toMatch(/from\("vouchers"\)/);
  });
  it("klinik: tagihan tunggal (tagihan-klinik.ts) dan rombongan (actions.ts)", () => {
    const k = baca("src/lib/tagihan-klinik.ts");
    expect(k).toContain("bacaKodeKampanye(supabase, kodeMasuk, { customerId: opts.customerId ?? null })");
    expect(k).toContain("cekVoucherLewatKampanye(supabase, kode, { customerId: opts.customerId ?? null })");
    expect(k).toContain("bacaVoucherKode(supabase, kode, opts.customerId ?? null)");
    const a = baca("src/app/(app)/klinik/pembayaran/[visitId]/actions.ts");
    expect(a).toContain("bacaKodeKampanye(supabase, kodeDiketik, { customerId: r?.customerId ?? null })");
    expect(a).toContain("bacaVoucherKode(supabase, voucherCode, rombongan.customerId ?? null)");
    expect(a).toMatch(/cekVoucherLewatKampanye\(supabase, kodeDiketik, \{ customerId: \/\^LYLV-\/i\.test/);
    expect(a).not.toMatch(/from\("vouchers"\)/);
  });
  it("pemuat daftar umum tidak lagi membaca baris LYL lewat select (hanya penyaring 'bukan LYL'); kode pemilik hanya lewat RPC", () => {
    const v = baca("src/lib/voucher-loader.ts"); const c = baca("src/lib/kode-kampanye.ts");
    expect(v).not.toMatch(/\.like\("code", `\$\{AWALAN_VOUCHER_LOYALTI\}%`\)/);
    expect(v).toContain("bacaKodeLoyaltiPemilik");
    expect(c).not.toMatch(/\.like\("code", "LYLV-%"\)/);
    expect(c).toContain("bacaKodeLoyaltiPemilik");
  });
});
