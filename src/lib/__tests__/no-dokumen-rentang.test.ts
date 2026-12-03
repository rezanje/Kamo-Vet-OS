import { describe, expect, it } from "vitest";
import { batasAtasAwalan, urutanBerikutnya } from "../no-dokumen";

describe("batasAtasAwalan (rentang indeks penomoran, laporan lambat 3 Des 2026)", () => {
  it("menaikkan huruf/angka terakhir dan membuang tanda baca di belakangnya", () => {
    expect(batasAtasAwalan("JRN-202611-")).toBe("JRN-202612");
    expect(batasAtasAwalan("KK.2026.11.")).toBe("KK.2026.12");
    expect(batasAtasAwalan("PRM-20260804-")).toBe("PRM-20260805");
    expect(batasAtasAwalan("OPO.")).toBe("OPP");
  });
  it("angka 9 / huruf z membawa ke huruf/angka sebelumnya", () => {
    expect(batasAtasAwalan("JRN-202609-")).toBe("JRN-20261");
    expect(batasAtasAwalan("TF.2026.09.")).toBe("TF.2026.1");
    expect(batasAtasAwalan("JRN-202599-")).toBe("JRN-2026");
    expect(batasAtasAwalan("AZ-")).toBe("B");
  });
  it("tanpa batas aman = null (query tetap jalan seperti dulu)", () => {
    expect(batasAtasAwalan("")).toBeNull();
    expect(batasAtasAwalan("--")).toBeNull();
    expect(batasAtasAwalan("99.")).toBeNull();
  });
  it("semua nomor berawalan sama ada di dalam rentang (urutan byte)", () => {
    for (const prefix of ["JRN-202609-", "KK.2026.11.", "FB.2026.12.", "POS-20261231-"]) {
      const atas = batasAtasAwalan(prefix)!;
      for (const nomor of [`${prefix}0001`, `${prefix}9999`, `${prefix}99999-ZZZZ`]) {
        expect(nomor >= prefix).toBe(true);
        expect(nomor < atas).toBe(true);
      }
    }
  });
});

describe("urutanBerikutnya memakai rentang + LIKE", () => {
  function klien(rows: Record<string, string>[], denganRentang = true) {
    const calls: unknown[][] = [];
    const builder: Record<string, unknown> = {};
    const chain = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); return builder; };
    for (const m of ["select", "like", "order"]) builder[m] = chain(m);
    if (denganRentang) { builder.gte = chain("gte"); builder.lt = chain("lt"); }
    builder.limit = (...args: unknown[]) => { calls.push(["limit", ...args]); return Promise.resolve({ data: rows }); };
    return { calls, supabase: { from: (t: string) => { calls.push(["from", t]); return builder; } } };
  }

  it("menambah batas >= awalan dan < batas atas, LIKE tetap ada", async () => {
    const { calls, supabase } = klien([{ no_jurnal: "JRN-202611-0042" }]);
    const seq = await urutanBerikutnya(supabase, { table: "journal_entries", column: "no_jurnal", prefix: "JRN-202611-", pad: 4 });
    expect(seq).toBe(43);
    expect(calls).toContainEqual(["like", "no_jurnal", "JRN-202611-%"]);
    expect(calls).toContainEqual(["gte", "no_jurnal", "JRN-202611-"]);
    expect(calls).toContainEqual(["lt", "no_jurnal", "JRN-202612"]);
  });

  it("klien tanpa gte/lt (mock lama) tetap bekerja", async () => {
    const { calls, supabase } = klien([], false);
    const seq = await urutanBerikutnya(supabase, { table: "cash_entries", column: "no_bukti", prefix: "KK.2026.11.", pad: 5 });
    expect(seq).toBe(1);
    expect(calls.some((c) => c[0] === "gte")).toBe(false);
  });
});
