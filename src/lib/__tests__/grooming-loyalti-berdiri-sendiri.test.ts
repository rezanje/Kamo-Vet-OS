import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Voucher grooming loyalti BERDIRI SENDIRI (Andri 8 Des 2026, opsi 1): pada baris grooming yang ditebus tidak ada potongan lain. Kasir petshop dan POS back-office belum punya harness perilaku
// (aksi server terlalu besar), jadi urutan yang menjaga aturan itu dijaga di SUMBER: pra-pass dari harga KOTOR -> baris dikeluarkan sebelum promo -> dipasang kembali TANPA promo ->
// golongan tanpa baris itu -> poin/diskon manual tidak menyentuh sisanya. Perilaku klinik diuji pada grooming-loyalti-tagihan-klinik / -rombongan; DB pada supabase/tests/grooming_gabung.sql.
const baca = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const urut = (t: string, ...potongan: string[]) => { const idx = potongan.map((p) => t.indexOf(p)); expect(idx.every((i) => i >= 0), potongan.join(" | ")).toBe(true); expect([...idx].sort((a, b) => a - b)).toEqual(idx); };

describe("kasir petshop (checkout.ts)", () => {
  const t = baca("src/app/kasir/checkout.ts");
  it("urutan: pra-pass harga kotor -> keluarkan baris -> promo -> pasang kembali -> subtotal", () => {
    urut(t, "const lylPra = voucherCode && customerId", "rows.splice(lylPra.baris, 1)", "const promoMaster = await loadPromoAktif(", "composeFor", "if (barisLyl) rows.push(barisLyl)", "const subtotal = posSubtotal(rows)");
  });
  it("pra-pass memakai promo 0 (tidak bergantung pada promo); tanpa baris layak: ditolak dengan pesan jelas", () => {
    expect(t).toMatch(/const lylPra = [\s\S]{0,400}promo: 0,/);
    expect(t).toContain("if (lylPra && lylPra.baris === null) redirect(`${failureUrl}${encodeURIComponent(PESAN_LYL_TANPA_BARIS)}`)");
  });
  it("golongan tanpa baris yang ditebus; voucher dibatasi jawaban pra-pass; poin dan diskon manual tidak menyentuh sisa baris", () => {
    expect(t).toContain("aggregateServiceLines(rows.filter((r) => r !== barisLyl))");
    expect(t).toContain("voucherVal = batasiVoucherLoyalti(voucherVal, lylPra)");
    expect(t).toContain("sisaBarisLoyalti(Number(barisLyl.qty), Number(barisLyl.harga), voucherVal)");
    expect(t).toContain("- sisaLyl)");
    expect(t).toContain("PESAN_LYL_DISKON_LAIN");
    expect(t.match(/bacaPotonganKodeLoyalti\(/g)?.length).toBe(1);
  });
});

describe("POS back-office (pos/transaksi/actions.ts)", () => {
  const t = baca("src/app/(app)/pos/transaksi/actions.ts");
  it("urutan: pra-pass harga kotor -> keluarkan baris -> promo -> pasang kembali", () => {
    urut(t, "const lylPra = kampanye?.voucher_code", "rows.splice(lylPra.baris, 1)", "legacyRincian(rows)", "if (barisLyl) rows.push(barisLyl)", "const potonganPromo = totalPotonganPromo(rincianPromo)");
  });
  it("golongan tanpa baris itu; voucher dibatasi pra-pass; diskon manual tidak menyentuh sisa", () => {
    expect(t).toContain("aggregateServiceLines(rows.filter((l) => l !== barisLyl)");
    expect(t).toContain("voucherVal = batasiVoucherLoyalti(voucherVal, lylPra)");
    expect(t).toContain("PESAN_LYL_DISKON_LAIN");
    // peringatan HPP: voucher dibebankan ke baris yang ditebus, bukan dibagi ke semua baris
    expect(t).toContain("barisLyl ? { index: rows.indexOf(barisLyl), potongan: voucherVal } : null");
    expect(t.match(/bacaPotonganKodeLoyalti\(/g)?.length).toBe(1);
  });
});

describe("klinik (actions.ts + tagihan-klinik.ts)", () => {
  const a = baca("src/app/(app)/klinik/pembayaran/[visitId]/actions.ts"); const k = baca("src/lib/tagihan-klinik.ts");
  it("tagihan tunggal: baris yang ditebus tidak ikut promo (daftar harga) maupun golongan; alokasi promo per baris juga melewatinya", () => {
    expect(k).toContain("rows.filter((line) => line !== kecualiRow).map(line => ({");
    expect(a).toContain('"loyalti" in potongan && potongan.loyalti ? [potongan.loyalti.baris] : []');
  });
  it("poin dan diskon manual tidak menyentuh sisa baris; rombongan menghitung ulang hewan pembawa tanpa baris itu", () => {
    expect(a).toContain("subtotal - sebelumPoin - sisaLoyalti");
    expect(a).toContain("kecualiBaris: ri");
    expect(a).toContain("s.loyaltiBaris !== undefined ? [s.loyaltiBaris] : []");
    expect(a).toContain("i === petPembawaLoyalti ? sisaPembawaLoyalti : 0");
  });
});

describe("layar (KasirClient, PosClient, PembayaranForm): baris yang ditebus dikeluarkan dari promo dan golongan, sama dengan server", () => {
  it("KasirClient", () => {
    const t = baca("src/app/kasir/KasirClient.tsx");
    expect(t).toContain("usePraLoyalti(");
    expect(t).toContain("const cartPromo = useMemo(() => (barisLyl === null ? cart : cart.filter((_, i) => i !== barisLyl))");
    expect(t).toContain("legacyPromoRows(cartPromo)");
    expect(t).toContain("rows: cartPromo.map(line =>");
    expect(t).toContain("{ ...cart[barisLyl], promo_discount: 0 }");
    // lantai HPP di layar: voucher dibebankan ke baris yang ditebus (dipasang terakhir)
    expect(t).toContain("barisLyl === null ? null : { index: cartHitung.length - 1, potongan: voucherVal }");
    expect(t).toContain("sisaBarisLoyalti(");
  });
  it("PosClient", () => {
    const t = baca("src/app/(app)/pos/transaksi/PosClient.tsx");
    expect(t).toContain("usePraLoyalti(");
    expect(t).toContain("legacyBaris(cartPromo)");
    expect(t).toContain("aggregateServiceLines(cartPromo)");
  });
  it("PembayaranForm", () => {
    const t = baca("src/app/(app)/klinik/pembayaran/[visitId]/PembayaranForm.tsx");
    expect(t).toContain("usePraLoyalti(");
    expect(t).toContain("barisHitung.filter((row) => row !== barisLyl)");
    expect(t).toContain("sisaBarisLoyalti(");
  });
});
