import { expect, it } from "vitest";
import { akunTanpaNama, KASIR_KOSONG, namaKasir } from "../kasir-rincian";

const akun = new Map([["u1", "Anisa Akun"], ["u2", "  "]]);

it("memakai nama yang tersimpan di dokumen lebih dulu", () => {
  expect(namaKasir("  ANISA ", "u1", akun)).toBe("ANISA");
});

it("mencari nama akun bila dokumen tidak menyimpan nama", () => {
  expect(namaKasir(null, "u1", akun)).toBe("Anisa Akun");
  expect(namaKasir("   ", "u1", akun)).toBe("Anisa Akun");
});

it("menampilkan - bila tidak ada nama maupun akun yang dikenal (tanpa menebak)", () => {
  expect(KASIR_KOSONG).toBe("-");
  expect(namaKasir(null, null, akun)).toBe("-");
  expect(namaKasir(undefined, undefined, akun)).toBe("-");
  expect(namaKasir("", "tidak-ada", akun)).toBe("-");
  expect(namaKasir(null, "u2", akun)).toBe("-");
});

it("hanya meminta nama akun untuk dokumen tanpa nama tersimpan", () => {
  expect(akunTanpaNama([
    { nama: "ANISA", akunId: "u1" },
    { nama: null, akunId: "u2" },
    { nama: " ", akunId: "u3" },
    { nama: null, akunId: null },
  ])).toEqual(["u2", "u3"]);
});
