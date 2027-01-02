import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bacaTempelan, diIndonesia, linkMapsPendek, petakanHasil, variasiKueri } from "../cari-lokasi";

describe("bacaTempelan", () => {
  it("membaca pasangan koordinat", () => {
    expect(bacaTempelan(" -6.5971, 106.7991 ")).toEqual({ lat: -6.5971, lng: 106.7991, kiraKira: false });
    expect(bacaTempelan("(-6.5971 106.7991)")).toMatchObject({ lat: -6.5971, lng: 106.7991 });
  });
  it("link Google Maps: pin tempat didahulukan daripada tengah layar", () => {
    const url = "https://www.google.com/maps/place/Kamo/@-6.5000,106.7000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-6.5845!4d106.817!16s";
    expect(bacaTempelan(url)).toEqual({ lat: -6.5845, lng: 106.817, kiraKira: false });
  });
  it("link tanpa pin: tengah layar ditandai kira-kira; ?q= dianggap tepat", () => {
    expect(bacaTempelan("https://www.google.co.id/maps/@-6.5,106.7,15z")).toEqual({ lat: -6.5, lng: 106.7, kiraKira: true });
    expect(bacaTempelan("https://maps.google.com/?q=-6.5,106.7")).toEqual({ lat: -6.5, lng: 106.7, kiraKira: false });
  });
  it("alamat, link pendek, dan situs lain bukan titik", () => {
    for (const t of ["Jl. Pandu Raya No.106", "https://maps.app.goo.gl/abc", "https://contoh.id/@-6.5,106.7", "https://google.com.jahat.id/@-6.5,106.7"])
      expect(bacaTempelan(t)).toBeNull();
    expect(linkMapsPendek("maps.app.goo.gl/abc")).toBe(true);
  });
  it("lintang-bujur terbalik ketahuan di luar Indonesia", () => {
    expect(diIndonesia(106.79, -6.59)).toBe(false);
    expect(diIndonesia(-6.59, 106.79)).toBe(true);
  });
});

it("variasiKueri membuang nomor, RT/RW, singkatan, lalu makin umum", () => {
  expect(variasiKueri("Jl. Pandu Raya No.106, RT.01/RW.15, Tegal Gundil, Kec. Bogor Utara, Kota Bogor, Jawa Barat 16164")).toEqual([
    "Jalan Pandu Raya, Tegal Gundil, Bogor Utara, Bogor", "Jalan Pandu Raya, Bogor", "Tegal Gundil, Bogor",
  ]);
  expect(variasiKueri("Jalan Kapten Yusuf Muara, ruko komplek Kebun Percobaan, RT.01/RW.13, Pasir Jaya, Kec. Bogor Bar., Kota Bogor").at(-1)).toBe("Pasir Jaya, Bogor");
  expect(variasiKueri("Loji Bogor")).toEqual(["Loji Bogor"]);
});

it("petakanHasil menandai jalan sebagai titik kira-kira", () => {
  const dasar = { lat: "-6.5", lon: "106.8", display_name: "X, Bogor" };
  expect(petakanHasil([{ ...dasar, place_id: 1, category: "highway" }, { ...dasar, place_id: 2, category: "shop", name: "Toko" }]))
    .toMatchObject([{ nama: "X", kiraKira: true }, { nama: "Toko", kiraKira: false }]);
});

describe("cariLokasi", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("jeda ≥1 detik antar permintaan, berhenti saat ketemu, dan hasil di-cache", async () => {
    const waktu: number[] = [];
    const f = vi.fn(async () => {
      waktu.push(Date.now());
      return { ok: true, json: async () => waktu.length < 2 ? [] : [{ place_id: 1, lat: "-6.5", lon: "106.8", display_name: "Jalan A, Bogor" }] };
    });
    vi.stubGlobal("fetch", f);
    const { cariLokasi } = await import("../cari-lokasi");
    const p = cariLokasi("Jl. A No.1, Kelurahan B, Kota Bogor");
    await vi.runAllTimersAsync();
    expect(await p).toMatchObject({ persis: false, hasil: [{ nama: "Jalan A" }] });
    expect(waktu[1] - waktu[0]).toBeGreaterThanOrEqual(1000);
    await cariLokasi("Jl. A No.1, Kelurahan B, Kota Bogor");
    expect(f).toHaveBeenCalledTimes(2);
  });
});
