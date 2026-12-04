import { describe, expect, it } from "vitest";
import { bacaDaftar, bacaMinimum, bacaPeriode, pesanSimpan } from "./grooming-loyalti-form";

const fd = (pairs: [string, string][]) => { const f = new FormData(); for (const [k, v] of pairs) f.append(k, v); return f; };
const U1 = "11111111-1111-4111-8111-111111111111";

describe("bacaDaftar", () => {
  it("hanya UUID sah, tanpa duplikat", () => {
    expect(bacaDaftar(fd([["a", U1], ["a", U1], ["a", "bukan-uuid"], ["a", "' or 1=1"]]), "a")).toEqual([U1]);
  });
  it("kosong bila tidak ada", () => { expect(bacaDaftar(fd([]), "a")).toEqual([]); });
});

describe("bacaPeriode", () => {
  it("baris kosong dibuang; baris sah dibaca", () => {
    expect(bacaPeriode(fd([["periode_dari", "2026-12-12"], ["periode_sampai", "2026-12-12"], ["periode_catatan", "B1G1"], ["periode_dari", ""], ["periode_sampai", ""], ["periode_catatan", ""]])))
      .toEqual([{ dari: "2026-12-12", sampai: "2026-12-12", catatan: "B1G1" }]);
  });
  it("tanggal separuh terisi / format salah / terbalik = pesan galat", () => {
    expect(typeof bacaPeriode(fd([["periode_dari", "2026-12-12"], ["periode_sampai", ""], ["periode_catatan", ""]]))).toBe("string");
    expect(typeof bacaPeriode(fd([["periode_dari", "12/12/2026"], ["periode_sampai", "2026-12-12"], ["periode_catatan", ""]]))).toBe("string");
    expect(bacaPeriode(fd([["periode_dari", "2026-12-13"], ["periode_sampai", "2026-12-12"], ["periode_catatan", ""]]))).toContain("tidak boleh lebih awal");
  });
  it("catatan dipotong 200 huruf", () => {
    const r = bacaPeriode(fd([["periode_dari", "2026-12-12"], ["periode_sampai", "2026-12-12"], ["periode_catatan", "x".repeat(300)]]));
    expect(Array.isArray(r) && r[0].catatan.length).toBe(200);
  });
});

describe("pesanSimpan", () => {
  it("mengambil kalimat setelah kode LG_", () => { expect(pesanSimpan("LG_AMBANG: ambang harus 2 sampai 100")).toBe("ambang harus 2 sampai 100"); });
  it("akses ditolak = kalimat peran", () => { expect(pesanSimpan("LG_AKSES: x")).toContain("Owner"); });
  it("kode galat dengan garis bawah (LG_MINIMUM_WAJIB) juga dipotong", () => { expect(pesanSimpan("LG_MINIMUM_WAJIB: nilai minimum wajib")).toBe("nilai minimum wajib"); });
  it("galat tak dikenal = pesan umum tanpa membocorkan galat mentah", () => { expect(pesanSimpan("duplicate key value violates")).toContain("Gagal menyimpan"); expect(pesanSimpan(undefined)).toContain("Gagal menyimpan"); });
});

describe("bacaMinimum (m10)", () => {
  it("kosong/0 = tidak dipakai", () => { expect(bacaMinimum(null)).toBe(0); expect(bacaMinimum("")).toBe(0); expect(bacaMinimum("0")).toBe(0); });
  it("angka sah dengan pemisah ribuan titik / koma desimal", () => { expect(bacaMinimum("55000")).toBe(55000); expect(bacaMinimum("55.000")).toBe(55000); expect(bacaMinimum("55.000,50")).toBe(55000.5); });
  it("negatif, bukan angka, atau di atas 100 juta = pesan (bukan angka)", () => {
    expect(typeof bacaMinimum("-1")).toBe("string"); expect(typeof bacaMinimum("abc")).toBe("string"); expect(typeof bacaMinimum("100000001")).toBe("string");
  });
});
