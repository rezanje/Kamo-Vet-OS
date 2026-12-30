import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bacaLangkah, bisaMenjalankan, periksaPengumuman, pilihanHalaman } from "../pengumuman";

const L = { halaman: "/pengaturan/cabang", sasaran: "Simpan", keterangan: "Tekan Simpan." };
const isian = (x: object = {}) => ({ judul: "Fitur", isi: "", peran: ["ADMIN"], langkah: JSON.stringify([L]), aktif: false, ...x });

describe("periksaPengumuman", () => {
  it("merapikan isian dan membuang peran tak dikenal", () => {
    expect(periksaPengumuman(isian({ judul: "  Fitur ", peran: ["STAFF", "RAJA", "OWNER"] })))
      .toEqual({ data: { judul: "Fitur", isi: "", peran: ["OWNER", "STAFF"], langkah: [L], aktif: false } });
  });
  it.each([
    [{ judul: " " }, /Judul/], [{ peran: ["RAJA"] }, /peran/], [{ langkah: "{" }, /tidak terbaca/],
    [{ langkah: JSON.stringify([{ ...L, halaman: "" }]) }, /pilih halaman/],
    [{ langkah: JSON.stringify([{ ...L, halaman: "https://jahat.test" }]) }, /tidak terbaca/],
    [{ langkah: JSON.stringify([{ ...L, keterangan: " " }]) }, /keterangan wajib/],
    [{ langkah: JSON.stringify(Array(13).fill(L)) }, /Maksimal 12/],
  ])("menolak %j", (ubahan, pesan) => {
    const h = periksaPengumuman(isian(ubahan));
    expect("salah" in h && h.salah).toMatch(pesan);
  });
});

it("bacaLangkah menolak alamat luar dan bentuk rusak seluruhnya", () => {
  expect(bacaLangkah([L, { ...L, halaman: "//jahat.test" }])).toEqual([]);
  expect(bacaLangkah(null)).toEqual([]);
});

it("pengumuman disembunyikan bila akun tidak bisa membuka halamannya", () => {
  const p = { id: "x", judul: "", isi: "", langkah: [L] };
  expect(bisaMenjalankan(p, "OWNER", [])).toBe(true);
  expect(bisaMenjalankan(p, "FINANCE", [])).toBe(false);
  expect(bisaMenjalankan({ ...p, langkah: [] }, "FINANCE", [])).toBe(true);
});

it("pilihan halaman tidak berulang dan memuat halaman cabang", () => {
  const semua = pilihanHalaman().flatMap((g) => g.halaman.map((h) => h.href));
  expect(new Set(semua).size).toBe(semua.length);
  expect(semua).toContain("/pengaturan/cabang");
});

it("tulisan tombol di pengumuman pertama masih sama dengan layar cabang", () => {
  const layar = ["LokasiCabangForm.tsx", "PetaLokasi.tsx"].map((f) => readFileSync(`src/app/(app)/pengaturan/cabang/${f}`, "utf8")).join("\n");
  const sql = readFileSync("supabase/migrations/20261231200000_pengumuman_fitur.sql", "utf8");
  const sasaran = [...sql.matchAll(/'sasaran', '([^']+)'/g)].flatMap((m) => m[1].split("|").map((s) => s.trim()));
  expect(sasaran).toHaveLength(4);
  for (const s of sasaran) expect(layar).toContain(s);
});
