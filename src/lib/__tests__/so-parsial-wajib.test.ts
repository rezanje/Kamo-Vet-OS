import { describe, expect, it } from "vitest";
import { KALIMAT_SO_WAJIB, PESAN_ALASAN_PENDEK, TAUTAN_BUAT_SO, muatPengaturanSoWajib, muatStatusSoWajib, parsePengaturanSoWajib, parseStatusSoWajib, perluAlasan, petakanGalatSoWajib, siapkanAlasanSoWajib, tutupDiblokir } from "@/lib/so-parsial-wajib";

// SO parsial WAJIB saat tutup shift petshop: penentu = database; di sini hanya pemetaan pesan, pembacaan status yang sama dengan layar, dan pencatat alasan Owner/Admin.
const cek = (keputusan: string, extra: Record<string, unknown> = {}) => ({ keputusan, berlaku: true, wajib: keputusan !== "BOLEH", ada_so: false, punya_penjualan: true, peran_admin: keputusan === "ALASAN_WAJIB", pencarian_gagal: false, ...extra });
type Panggilan = { fn: string; args: Record<string, unknown> };
const fakeDb = (jawab: (fn: string, args: Record<string, unknown>) => { data?: unknown; error?: { code?: string; message: string } | null } | "lempar") => {
  const calls: Panggilan[] = [];
  return { calls, db: { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); const r = jawab(fn, args); if (r === "lempar") throw new Error("jaringan"); return { data: r.data ?? null, error: r.error ?? null }; } } as never };
};

describe("petakanGalatSoWajib", () => {
  it("SO_PARSIAL_WAJIB -> satu kalimat resmi + tombol Buat SO", () => {
    expect(petakanGalatSoWajib("SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu")).toEqual({ pesan: "Buat SO parsial hari ini dulu", butuhSo: true, butuhAlasan: false });
    expect(KALIMAT_SO_WAJIB).toBe("Buat SO parsial hari ini dulu");
    expect(TAUTAN_BUAT_SO).toBe("/kasir/opname/baru");
  });
  it("SO_PARSIAL_ALASAN_WAJIB -> minta alasan; CEK_GAGAL dan FIELD_BEKU -> kalimat ramah tanpa kode; pesan lain tidak disentuh", () => {
    expect(petakanGalatSoWajib("SO_PARSIAL_ALASAN_WAJIB: Belum ada SO parsial hari ini. Owner/Admin boleh tetap menutup dengan alasan tertulis")).toEqual({ pesan: PESAN_ALASAN_PENDEK, butuhSo: false, butuhAlasan: true });
    expect(petakanGalatSoWajib("SO_PARSIAL_CEK_GAGAL: pemeriksaan SO parsial hari ini gagal, coba lagi (boom)")?.pesan).toMatch(/shift belum ditutup/);
    expect(petakanGalatSoWajib("SO_PARSIAL_WAJIB_FIELD_BEKU: x")?.pesan).toMatch(/tidak bisa diubah/);
    expect(petakanGalatSoWajib("Pembayaran masih diproses.")).toBeNull();
    expect(petakanGalatSoWajib(null)).toBeNull();
    expect(petakanGalatSoWajib("xx SO_PARSIAL_WAJIB: di tengah")).toBeNull();
  });
});

describe("parseStatusSoWajib", () => {
  it("jawaban sah dibaca; keputusan asing / bukan objek ditolak", () => {
    expect(parseStatusSoWajib(cek("BLOKIR"))?.keputusan).toBe("BLOKIR");
    expect(parseStatusSoWajib(cek("ALASAN_WAJIB"))?.peranAdmin).toBe(true);
    expect(parseStatusSoWajib({ keputusan: "BOLEH_SAJA" })).toBeNull();
    expect(parseStatusSoWajib(null)).toBeNull();
    expect(parseStatusSoWajib([cek("BOLEH")])).toBeNull();
    expect(parseStatusSoWajib("BOLEH")).toBeNull();
  });
});

describe("muatStatusSoWajib", () => {
  it("memanggil fungsi yang sama dengan penjaga (so_parsial_wajib_cek, tanpa kunci)", async () => {
    const { db, calls } = fakeDb(() => ({ data: cek("BLOKIR") }));
    const s = await muatStatusSoWajib(db, "s1");
    expect(s).not.toBeNull(); expect(s).not.toBe("gagal");
    expect(calls).toEqual([{ fn: "so_parsial_wajib_cek", args: { p_shift_id: "s1", p_kunci: false } }]);
  });
  it("fungsi belum terpasang -> null (bukan 'boleh'); galat lain / lempar / bentuk asing -> gagal", async () => {
    expect(await muatStatusSoWajib(fakeDb(() => ({ error: { code: "PGRST202", message: "x" } })).db, "s1")).toBeNull();
    expect(await muatStatusSoWajib(fakeDb(() => ({ error: { code: "42883", message: "x" } })).db, "s1")).toBeNull();
    expect(await muatStatusSoWajib(fakeDb(() => ({ error: { code: "42501", message: "x" } })).db, "s1")).toBe("gagal");
    expect(await muatStatusSoWajib(fakeDb(() => "lempar").db, "s1")).toBe("gagal");
    expect(await muatStatusSoWajib(fakeDb(() => ({ data: { keputusan: "?" } })).db, "s1")).toBe("gagal");
  });
});

describe("tutupDiblokir / perluAlasan (hanya tampilan)", () => {
  it("hanya BLOKIR mematikan tombol; hanya ALASAN_WAJIB memunculkan kolom alasan; gagal/null tidak mengubah apa pun", () => {
    const st = (k: string) => parseStatusSoWajib(cek(k));
    expect(tutupDiblokir(st("BLOKIR"))).toBe(true);
    for (const k of ["BOLEH", "BOLEH_ALASAN", "ALASAN_WAJIB", "TIDAK_BERLAKU"]) expect(tutupDiblokir(st(k))).toBe(false);
    expect(tutupDiblokir("gagal")).toBe(false); expect(tutupDiblokir(null)).toBe(false);
    expect(perluAlasan(st("ALASAN_WAJIB"))).toBe(true);
    for (const k of ["BOLEH", "BOLEH_ALASAN", "BLOKIR", "TIDAK_BERLAKU"]) expect(perluAlasan(st(k))).toBe(false);
    expect(perluAlasan("gagal")).toBe(false); expect(perluAlasan(null)).toBe(false);
  });
});

describe("siapkanAlasanSoWajib (Owner/Admin menutup tanpa SO)", () => {
  const alasan = "SO belum sempat dibuat, toko ramai sekali";
  it("ALASAN_WAJIB + alasan sah -> dicatat lewat so_parsial_wajib_catat_alasan, lanjut menutup (null)", async () => {
    const { db, calls } = fakeDb((fn) => (fn === "so_parsial_wajib_cek" ? { data: cek("ALASAN_WAJIB") } : { data: { perlu: true } }));
    expect(await siapkanAlasanSoWajib(db, "s1", `  ${alasan}  `)).toBeNull();
    expect(calls.map((c) => c.fn)).toEqual(["so_parsial_wajib_cek", "so_parsial_wajib_catat_alasan"]);
    expect(calls[1].args).toEqual({ p_shift_id: "s1", p_alasan: alasan });
  });
  it("ALASAN_WAJIB tanpa / terlalu pendek / terlalu panjang -> galat, TIDAK mencatat, shift tidak ditutup", async () => {
    for (const a of [undefined, null, "", "pendek", "x".repeat(501)]) {
      const { db, calls } = fakeDb(() => ({ data: cek("ALASAN_WAJIB") }));
      expect(await siapkanAlasanSoWajib(db, "s1", a)).toBe(PESAN_ALASAN_PENDEK);
      expect(calls.map((c) => c.fn)).toEqual(["so_parsial_wajib_cek"]);
    }
  });
  it("keputusan lain (BOLEH = SO sudah ada, BOLEH_ALASAN, BLOKIR kasir, tidak berlaku, gagal baca, fungsi belum ada) -> tidak mencatat apa pun; database yang memutuskan", async () => {
    for (const jawab of [cek("BOLEH"), cek("BOLEH_ALASAN"), cek("BLOKIR"), cek("TIDAK_BERLAKU")]) {
      const { db, calls } = fakeDb(() => ({ data: jawab }));
      expect(await siapkanAlasanSoWajib(db, "s1", alasan)).toBeNull();
      expect(calls).toHaveLength(1);
    }
    expect(await siapkanAlasanSoWajib(fakeDb(() => "lempar").db, "s1", alasan)).toBeNull();
    expect(await siapkanAlasanSoWajib(fakeDb(() => ({ error: { code: "PGRST202", message: "x" } })).db, "s1", alasan)).toBeNull();
  });
  it("pencatat ditolak database / lempar -> galat ramah, shift tidak ditutup", async () => {
    const tolak = fakeDb((fn) => (fn === "so_parsial_wajib_cek" ? { data: cek("ALASAN_WAJIB") } : { error: { code: "42501", message: "SO_PARSIAL_ALASAN_DITOLAK: hanya Owner/Admin yang boleh menutup shift tanpa SO parsial" } }));
    expect(await siapkanAlasanSoWajib(tolak.db, "s1", alasan)).toBe("hanya Owner/Admin yang boleh menutup shift tanpa SO parsial");
    const lempar = fakeDb((fn) => (fn === "so_parsial_wajib_cek" ? { data: cek("ALASAN_WAJIB") } : "lempar"));
    expect(await siapkanAlasanSoWajib(lempar.db, "s1", alasan)).toMatch(/shift belum ditutup/);
  });
});

describe("pengaturan sakelar (Owner/Admin)", () => {
  it("parse + muat", async () => {
    expect(parsePengaturanSoWajib({ aktif: true, berlaku_mulai: "2026-12-22T01:00:00Z", diubah_oleh_nama: "Andri", diubah_at: "2026-12-22T01:00:00Z" })).toEqual({ aktif: true, berlakuMulai: "2026-12-22T01:00:00Z", diubahOlehNama: "Andri", diubahAt: "2026-12-22T01:00:00Z" });
    expect(parsePengaturanSoWajib({ aktif: "ya" })).toBeNull();
    expect(await muatPengaturanSoWajib(fakeDb(() => ({ data: { aktif: false, berlaku_mulai: null } })).db)).toMatchObject({ aktif: false, berlakuMulai: null });
    expect(await muatPengaturanSoWajib(fakeDb(() => ({ error: { code: "42501", message: "Akses ditolak" } })).db)).toBeNull();
    expect(await muatPengaturanSoWajib(fakeDb(() => "lempar").db)).toBeNull();
  });
});
