import { describe, expect, it } from "vitest";
import { BATAS_HARI_BELUM_CAIR, belumCairTerlalu, umurHariWIB } from "../online-cair-umur";

describe("umur order belum cair (WIB)", () => {
  it("batas = 14 hari", () => expect(BATAS_HARI_BELUM_CAIR).toBe(14));
  it("menghitung selisih hari kalender WIB, bukan UTC", () => {
    expect(umurHariWIB("2026-12-01T00:00:00Z", "2026-12-15")).toBe(14);
    // 31 Nov 18:00 UTC = 1 Des 01:00 WIB
    expect(umurHariWIB("2026-11-30T18:00:00Z", "2026-12-15")).toBe(14);
    expect(umurHariWIB("2026-11-30T16:59:00Z", "2026-12-15")).toBe(15);
  });
  it("lebih dari 14 hari (bukan tepat 14) dan hanya untuk piutang marketplace", () => {
    expect(belumCairTerlalu({ created_at: "2026-12-01T00:00:00Z", marketplace_status: "piutang" }, "2026-12-15")).toBe(false);
    expect(belumCairTerlalu({ created_at: "2026-11-30T00:00:00Z", marketplace_status: "piutang" }, "2026-12-15")).toBe(true);
    expect(belumCairTerlalu({ created_at: "2026-10-01T00:00:00Z", marketplace_status: "cair" }, "2026-12-15")).toBe(false);
    expect(belumCairTerlalu({ created_at: "2026-10-01T00:00:00Z", marketplace_status: null }, "2026-12-15")).toBe(false);
  });
  it("tanggal rusak tidak dianggap terlambat", () => {
    expect(belumCairTerlalu({ created_at: "bukan", marketplace_status: "piutang" }, "2026-12-15")).toBe(false);
  });
});
