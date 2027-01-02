import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { kelompokPilihan, ketuk, pesanGalatKandang, ringkasKandang, TOMBOL_KETUK, uraikanNomorKandang, urutkanKode, type Kandang } from "@/lib/kandang";

const sql = readFileSync("supabase/migrations/20261231990000_kandang_ranap_pet_hotel.sql", "utf8");
const p = (id: string) => ({ stay_id: id, branch_id: "a", branch_name: "A", stay_type: "sakit" as const, condition_status: "stabil", admitted_at: "2026-12-31T01:00:00Z", pet_name: "Mochi", species: "Kucing", owner_name: "X" });
const k = (code: string, o: Partial<Kandang> = {}): Kandang => ({ id: code, branch_id: "a", branch_name: "A", code, peruntukan: "semua", catatan: null, is_active: true, penghuni: [], ...o });

describe("nomor kandang", () => {
  it("menguraikan rentang, nol di depan, dan nomor tunggal", () => {
    expect(uraikanNomorKandang("R1-R3, VIP 1\nH01-03; LT2-A")).toEqual({ ok: true, codes: ["R1", "R2", "R3", "VIP 1", "H01", "H02", "H03", "LT2-A"] });
    expect(uraikanNomorKandang("R9-R11")).toEqual({ ok: true, codes: ["R9", "R10", "R11"] });
  });
  it.each(["", " , ", "R5-R1", "R1, r1", "R1-R101", "X".repeat(21)])("menolak %j", (t) => expect(uraikanNomorKandang(t).ok).toBe(false));
  it("urut alami", () => expect(urutkanKode([k("R10"), k("R2"), k("R1")]).map((x) => x.code)).toEqual(["R1", "R2", "R10"]));
});

describe("keterisian & pilihan", () => {
  it("kandang berbagi dihitung satu; kandang nonaktif tidak dihitung", () => {
    expect(ringkasKandang([k("1", { penghuni: [p("x"), p("y")] }), k("2"), k("3"), k("4", { is_active: false })])).toEqual({ total: 3, terisi: 1, kosong: 2, persen: 33 });
    expect(ringkasKandang([]).persen).toBeNull();
  });
  it("memisahkan yang cocok, peruntukan lain, dan terisi; cabang lain & kandang sendiri tidak ikut", () => {
    const rows = [k("R1"), k("H1", { peruntukan: "pet_hotel" }), k("R2", { peruntukan: "ranap", penghuni: [p("x")] }), k("R3", { penghuni: [p("saya")] }), k("Z", { branch_id: "b" }), k("N", { is_active: false })];
    const g = kelompokPilihan(rows, "a", "sakit", "saya");
    expect([g.cocok, g.lain, g.terisi].map((x) => x.map((y) => y.code))).toEqual([["R1"], ["H1"], ["R2"]]);
  });
});

describe("tombol sekali ketuk", () => {
  it("satu pilihan per kelompok, ketuk ulang membatalkan", () => {
    expect(ketuk(["makan_habis", "pipis"], "makan_sisa")).toEqual(["pipis", "makan_sisa"]);
    expect(ketuk(["pipis"], "pipis")).toEqual([]);
    expect(ketuk(["obat"], "muntah")).toEqual(["obat", "muntah"]);
  });
  it("daftar tombol sama persis dengan database", () => {
    const db = [...sql.matchAll(/\('([a-z_]+)', (\d+), '([^']+)', (null|'[a-z]+'), (?:null|'[^']+')\)/g)].map((m) => ({ id: m[1], label: m[3], grup: m[4] === "null" ? null : m[4].slice(1, -1) }));
    expect(db).toEqual(TOMBOL_KETUK.map(({ id, label, grup }) => ({ id, label, grup })));
  });
});

it("galat database jadi kalimat biasa", () => {
  expect(pesanGalatKandang({ message: "KANDANG_TERISI: kandang R1 sedang ditempati Mochi. Pilih kandang lain, atau centang berbagi kandang" })).toBe("Kandang R1 sedang ditempati Mochi. Pilih kandang lain, atau centang berbagi kandang.");
  expect(pesanGalatKandang({ code: "PGRST202", message: "x" })).toContain("belum aktif");
  expect(pesanGalatKandang({ message: "duplicate key value violates" })).toBe("Belum tersimpan. Muat ulang halaman lalu coba lagi.");
});
