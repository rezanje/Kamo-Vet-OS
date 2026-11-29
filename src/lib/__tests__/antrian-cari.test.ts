import { describe, expect, it } from "vitest";
import { BATAS_CARI_SEMUA_TANGGAL, filterCariAntrian, filterKodePasien, terapkanCariAntrian } from "@/lib/antrian-cari";

describe("filterCariAntrian", () => {
  it("ignores empty or one-character queries", () => {
    expect(filterCariAntrian("")).toBeNull();
    expect(filterCariAntrian("  a ")).toBeNull();
    expect(filterCariAntrian(undefined)).toBeNull();
    expect(filterCariAntrian("**")).toBeNull();
  });

  it("matches pet name, owner name, queue number and imported record number", () => {
    const f = filterCariAntrian(" Bubu ")!;
    expect(f.kueri).toBe("Bubu");
    expect(f.pemilik).toContain('name.ilike."*Bubu*"');
    expect(f.hewan).toBe('name.ilike."*Bubu*"');
    expect(f.kunjungan).toBe('cari_pemilik.not.is.null,cari_hewan.not.is.null,queue_number.ilike."*Bubu*",legacy_record_no.ilike."*Bubu*"');
  });

  it("treats 0812.. and +62 812.. as the same phone", () => {
    const lokal = filterCariAntrian("0812-345")!.pemilik;
    const internasional = filterCariAntrian("+62 812 345")!.pemilik;
    for (const f of [lokal, internasional]) {
      expect(f).toContain("phone.match.0\\D?8\\D?1\\D?2\\D?3\\D?4\\D?5");
      expect(f).toContain("phone.match.6\\D?2\\D?8\\D?1\\D?2\\D?3\\D?4\\D?5");
    }
  });

  it("strips characters that would break the PostgREST or-filter", () => {
    const f = filterCariAntrian('a,b(c)*"%_d')!;
    expect(f.kunjungan).not.toMatch(/a,b|\(c\)|%|_d/);
    expect(f.kueri).toBe("a b c d");
  });

  it("finds a patient by the PET-yymmdd-XXXX ID shown on the visit detail", () => {
    const f = filterCariAntrian("pet-261129-905A")!;
    expect(f.hewan).toBe('name.ilike."*pet-261129-905A*",and(id.gte.905a0000-0000-0000-0000-000000000000,id.lte.905affff-ffff-ffff-ffff-ffffffffffff,created_at.gte.2026-11-29T00:00:00.000Z,created_at.lt.2026-11-30T00:00:00.000Z)');
    expect(filterKodePasien("PET-261332-905A")).toBeNull(); // bulan 13
    expect(filterKodePasien("PET-260230-905A")).toBeNull(); // 30 Februari
    expect(filterKodePasien("PET-261129-90ZZ")).toBeNull();
  });

  it("applies owner/pet filters on their own search aliases and the OR on the visit", () => {
    const calls: [string, unknown[]][] = [];
    const q = { or: (...args: unknown[]) => { calls.push(["or", args]); return q; } };
    const f = filterCariAntrian("Bubu")!;
    expect(terapkanCariAntrian(q, f)).toBe(q);
    expect(calls).toEqual([
      ["or", [f.pemilik, { referencedTable: "cari_pemilik" }]],
      ["or", [f.hewan, { referencedTable: "cari_hewan" }]],
      ["or", [f.kunjungan]],
    ]);
    expect(BATAS_CARI_SEMUA_TANGGAL).toBe(100);
  });
});
