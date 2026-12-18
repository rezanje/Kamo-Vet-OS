import { describe, expect, it } from "vitest";
import { alamatAsal, asalAman, denganAsal, hrefKembaliPenjualan } from "../asal-halaman";

const ID = "10000000-0000-4000-8000-000000000001";

describe("asalAman: hanya alamat internal yang aman", () => {
  it.each([
    "/pos/kartu-stok?item=abc&gudang=def&dari=2026-12-01&sampai=2026-12-17",
    "/penjualan/faktur?tampil=1&status=belum&hal=2",
    "/pos/kartu-stok",
  ])("menerima %s", (ok) => expect(asalAman(ok)).toBe(ok));

  it.each([
    ["situs luar", "https://evil.example/x"],
    ["skema tanpa garis miring", "javascript:alert(1)"],
    ["protokol-relatif", "//evil.example/x"],
    ["protokol-relatif dengan backslash", "/\\evil.example/x"],
    ["backslash", "/pos\\kartu-stok"],
    ["tanpa garis miring awal", "pos/kartu-stok"],
    ["kosong", ""],
    ["spasi", "/pos/kartu stok"],
    ["baris baru", "/pos/kartu-stok\n"],
    ["karakter kontrol", "/pos/kartu-stok\u0000"],
    ["hash", "/pos/kartu-stok#x"],
    ["lintas folder", "/pos/../pengaturan"],
    ["rute api", "/api/cari?q=ab"],
    ["rute auth", "/auth/signout"],
    ["login", "/login"],
    ["terlalu panjang", "/pos/kartu-stok?x=" + "a".repeat(600)],
    ["bukan teks", 42],
    ["larik (from= dua kali)", ["/a", "/b"]],
    ["tidak ada", undefined],
    ["null", null],
  ])("menolak %s", (_nama, bad) => expect(asalAman(bad)).toBeNull());
});

describe("denganAsal: from= hanya ditempel pada tautan detail penjualan", () => {
  it("menempelkan asal yang di-encode pada /penjualan/<id>", () => {
    const asal = "/pos/kartu-stok?item=a&dari=2026-12-01";
    const href = denganAsal(`/penjualan/${ID}`, asal);
    const u = new URL(href, "http://x.test");
    expect(u.pathname).toBe(`/penjualan/${ID}`);
    expect(u.searchParams.get("from")).toBe(asal);
    expect(href).toBe(`/penjualan/${ID}?from=${encodeURIComponent(asal)}`);
  });
  it("tidak mengubah tautan lain (dokumen lain, lokasi luar, id aneh)", () => {
    const asal = "/pos/kartu-stok?item=a";
    for (const h of [`/pos/pemindahan/${ID}`, `/penjualan/faktur/${ID}`, "/penjualan", "/penjualan/faktur", "/penjualan/abc", `/penjualan/${ID}?x=1`, "https://evil.example/penjualan/" + ID])
      expect(denganAsal(h, asal)).toBe(h);
  });
  it("asal berbahaya diabaikan: tautan apa adanya", () => {
    for (const bad of ["//evil.example", "https://evil.example", "javascript:alert(1)", "", undefined, null])
      expect(denganAsal(`/penjualan/${ID}`, bad)).toBe(`/penjualan/${ID}`);
  });
});

describe("alamatAsal: alamat halaman sendiri dari path + searchParams", () => {
  it("memuat filter, membuang parameter sekali pakai, memakai pengkodean", () => {
    const a = alamatAsal("/penjualan/faktur", { tampil: "1", pelanggan: "AA Petshop", success: "1", error: "x", hal: "2", kosong: undefined });
    expect(a).toBe("/penjualan/faktur?tampil=1&pelanggan=AA+Petshop&hal=2");
    expect(asalAman(a)).toBe(a);
  });
  it("tanpa filter: path polos; nilai larik ikut semua", () => {
    expect(alamatAsal("/pos/kartu-stok", {})).toBe("/pos/kartu-stok");
    expect(alamatAsal("/pos/kartu-stok", { item: ["a", "b"] })).toBe("/pos/kartu-stok?item=a&item=b");
  });
});

describe("hrefKembaliPenjualan: asal dulu, selain itu daftar bawaan", () => {
  it("memakai asal yang valid", () => {
    expect(hrefKembaliPenjualan("/pos/kartu-stok?item=a", false, ID)).toBe("/pos/kartu-stok?item=a");
    expect(hrefKembaliPenjualan("/penjualan/faktur?tampil=1", true, ID)).toBe("/penjualan/faktur?tampil=1");
  });
  it("tanpa asal / asal tidak valid: /penjualan, atau /penjualan/online", () => {
    expect(hrefKembaliPenjualan(undefined, false, ID)).toBe("/penjualan");
    expect(hrefKembaliPenjualan(undefined, true, ID)).toBe("/penjualan/online");
    expect(hrefKembaliPenjualan("//evil.example", false, ID)).toBe("/penjualan");
    expect(hrefKembaliPenjualan("https://evil.example", true, ID)).toBe("/penjualan/online");
  });
  it("asal yang menunjuk detail itu sendiri tidak dipakai (tidak berputar)", () => {
    expect(hrefKembaliPenjualan(`/penjualan/${ID}?from=%2Fx`, false, ID)).toBe("/penjualan");
    expect(hrefKembaliPenjualan(`/penjualan/${ID}`, false, ID)).toBe("/penjualan");
  });
});
