import { describe, expect, it } from "vitest";
import {
  bacaFilterHutang, bulanBerjalan, dalamRentang, pembayaranBerlaku, queryFilterHutang, ringkasFaktur, ringkasPembayaran, tanggalValid,
} from "@/lib/hutang-pembayaran";

describe("filter rincian pembayaran pembelian", () => {
  it("defaults to Semua + bulan berjalan when nothing is in the URL", () => {
    expect(bacaFilterHutang({}, "2026-11-15")).toEqual({ tampilan: "semua", dari: "2026-11-01", sampai: "2026-11-30", ditukar: false });
    expect(bulanBerjalan("2026-02-10")).toEqual({ dari: "2026-02-01", sampai: "2026-02-28" });
    expect(bulanBerjalan("2028-02-10").sampai).toBe("2028-02-29");
    expect(bulanBerjalan("2026-12-03")).toEqual({ dari: "2026-12-01", sampai: "2026-12-31" });
  });

  it("reads tampilan, explicit dates, and treats empty dates as unbounded", () => {
    expect(bacaFilterHutang({ tampilan: "dibayar", dari: "2026-10-05", sampai: "2026-10-20" }, "2026-11-15"))
      .toEqual({ tampilan: "dibayar", dari: "2026-10-05", sampai: "2026-10-20", ditukar: false });
    expect(bacaFilterHutang({ dari: "", sampai: "" }, "2026-11-15")).toMatchObject({ dari: "", sampai: "" });
    expect(bacaFilterHutang({ dari: "2026-11-05" }, "2026-11-15")).toMatchObject({ dari: "2026-11-05", sampai: "2026-11-30" });
    expect(bacaFilterHutang({ tampilan: "apa-saja" }, "2026-11-15").tampilan).toBe("semua");
  });

  it("ignores impossible dates and swaps a reversed range", () => {
    expect(tanggalValid("2026-02-30")).toBe(false);
    expect(tanggalValid("2026-13-01")).toBe(false);
    expect(tanggalValid("2026-11-30")).toBe(true);
    expect(bacaFilterHutang({ dari: "2026-02-30", sampai: "bukan" }, "2026-11-15")).toMatchObject({ dari: "2026-11-01", sampai: "2026-11-30" });
    expect(bacaFilterHutang({ dari: "2026-11-20", sampai: "2026-11-05" }, "2026-11-15")).toEqual({ tampilan: "semua", dari: "2026-11-05", sampai: "2026-11-20", ditukar: true });
  });

  it("includes both boundary days and keeps undated opening invoices only for an unbounded range", () => {
    expect(dalamRentang("2026-11-01", "2026-11-01", "2026-11-30")).toBe(true);
    expect(dalamRentang("2026-11-30", "2026-11-01", "2026-11-30")).toBe(true);
    expect(dalamRentang("2026-10-31", "2026-11-01", "2026-11-30")).toBe(false);
    expect(dalamRentang("2026-12-01", "2026-11-01", "2026-11-30")).toBe(false);
    expect(dalamRentang(null, "2026-11-01", "2026-11-30")).toBe(false);
    expect(dalamRentang(null, "", "")).toBe(true);
    expect(dalamRentang("2020-01-01", "", "2026-11-30")).toBe(true);
  });

  it("builds a shareable query string", () => {
    expect(queryFilterHutang({ tampilan: "dibayar", dari: "2026-11-01", sampai: "2026-11-30" })).toBe("tampil=1&tampilan=dibayar&dari=2026-11-01&sampai=2026-11-30");
    expect(queryFilterHutang({ tampilan: "semua", dari: "", sampai: "" })).toBe("tampil=1&tampilan=semua&dari=&sampai=");
  });
});

describe("total dibayar pada periode", () => {
  const pay = (id: string, tanggal: string, amount: number, extra: Record<string, unknown> = {}) => ({ id, invoice_id: "inv", tanggal, amount, ...extra });

  it("sums only live payments dated inside the range", () => {
    const rows = [
      pay("a", "2026-11-01", 1_000_000),
      pay("b", "2026-11-30", 250_000.5),
      pay("c", "2026-10-31", 999), // sebelum periode
      pay("d", "2026-12-01", 999), // sesudah periode
      pay("e", "2026-11-11", 3_585_410, { voided_at: "2026-11-18T03:00:00Z" }), // dibatalkan
      pay("f", "2026-11-18", -3_585_410, { reversal_of: "e" }), // pembalik
      pay("g", "2026-11-18", 3_585_410), // pengganti: terhitung sekali
    ];
    expect(ringkasPembayaran(rows, "2026-11-01", "2026-11-30")).toEqual({ total: 4_835_410.5, jumlah: 3, dariUangMuka: 0, tunaiBank: 4_835_410.5 });
  });

  it("does not count a cancelled+reversed pair or its replacement twice", () => {
    const rows = [pay("o", "2026-11-03", 518_000, { voided_at: "x" }), pay("r", "2026-11-03", -518_000, { reversal_of: "o" }), pay("n", "2026-11-03", 518_000)];
    expect(ringkasPembayaran(rows, "2026-11-01", "2026-11-30").total).toBe(518_000);
    expect(ringkasPembayaran(rows, "2026-11-01", "2026-11-30").jumlah).toBe(1);
  });

  it("counts the advance-funded part in the total and reports it separately", () => {
    const s = ringkasPembayaran([pay("u", "2026-11-05", 100_000, { dari_uang_muka: "40000.00" }), pay("v", "2026-11-06", 50_000, { dari_uang_muka: null })], "", "");
    expect(s).toEqual({ total: 150_000, jumlah: 2, dariUangMuka: 40_000, tunaiBank: 110_000 });
  });

  it("returns zeros for an empty period and rounds float noise to cents", () => {
    expect(ringkasPembayaran([], "2026-11-01", "2026-11-30")).toEqual({ total: 0, jumlah: 0, dariUangMuka: 0, tunaiBank: 0 });
    expect(ringkasPembayaran([pay("a", "2026-11-01", 0.1), pay("b", "2026-11-01", 0.2)], "", "").total).toBe(0.3);
  });

  it("classifies live payments", () => {
    expect(pembayaranBerlaku({ voided_at: null, reversal_of: null })).toBe(true);
    expect(pembayaranBerlaku({ voided_at: "2026-11-01", reversal_of: null })).toBe(false);
    expect(pembayaranBerlaku({ voided_at: null, reversal_of: "x" })).toBe(false);
  });

  it("summarises invoices: count, total, sisa, lunas", () => {
    expect(ringkasFaktur([{ total: 100, sisa: 0 }, { total: 250.5, sisa: 50.25 }, { total: 10, sisa: 10 }])).toEqual({ jumlah: 3, total: 360.5, sisa: 60.25, lunas: 1 });
    expect(ringkasFaktur([])).toEqual({ jumlah: 0, total: 0, sisa: 0, lunas: 0 });
  });
});
