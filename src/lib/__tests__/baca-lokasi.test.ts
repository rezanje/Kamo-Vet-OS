import { describe, expect, it, vi } from "vitest";
import { bacaLokasiHp, pesanSebabLokasi } from "../baca-lokasi";

type Jawab = { lat: number; lng: number } | number;   // titik, atau kode galat Geolocation API
function geoTiruan(...jawaban: Jawab[]) {
  const opsi: PositionOptions[] = [];
  const geo = { getCurrentPosition: (ok: PositionCallback, gagal: PositionErrorCallback, o: PositionOptions) => {
    opsi.push(o);
    const j = jawaban[opsi.length - 1];
    if (typeof j === "number") gagal({ code: j } as GeolocationPositionError);
    else ok({ coords: { latitude: j.lat, longitude: j.lng } } as GeolocationPosition);
  } } as unknown as Geolocation;
  return { geo, opsi };
}
const TITIK = { lat: -6.2, lng: 106.8 };

describe("bacaLokasiHp", () => {
  it("langsung terbaca: satu kali baca dengan GPS", async () => {
    const { geo, opsi } = geoTiruan(TITIK);
    expect(await bacaLokasiHp(geo)).toEqual({ ok: true, ...TITIK });
    expect(opsi.map((o) => o.enableHighAccuracy)).toEqual([true]);
  });
  it.each([2, 3])("gagal kode %i lalu berhasil: diulang sekali tanpa GPS", async (kode) => {
    const { geo, opsi } = geoTiruan(kode, TITIK);
    const ulang = vi.fn();
    expect(await bacaLokasiHp(geo, ulang)).toEqual({ ok: true, ...TITIK });
    expect(opsi.map((o) => o.enableHighAccuracy)).toEqual([true, false]);
    expect(ulang).toHaveBeenCalledTimes(1);
  });
  it("izin ditolak: tidak diulang", async () => {
    const { geo, opsi } = geoTiruan(1);
    expect(await bacaLokasiHp(geo)).toEqual({ ok: false, sebab: "izin" });
    expect(opsi).toHaveLength(1);
  });
  it("dua kali gagal: sebab dari percobaan terakhir", async () => {
    expect(await bacaLokasiHp(geoTiruan(2, 3).geo)).toEqual({ ok: false, sebab: "lama" });
    expect(await bacaLokasiHp(geoTiruan(3, 2).geo)).toEqual({ ok: false, sebab: "sinyal" });
  });
  it("browser tanpa fitur lokasi", async () => {
    expect(await bacaLokasiHp(undefined)).toEqual({ ok: false, sebab: "browser" });
  });
});

describe("pesanSebabLokasi", () => {
  it("izin menyebut langkah iPhone dan Android; sebab tak dikenal = null", () => {
    expect(pesanSebabLokasi("izin")).toMatch(/Location Services.*Android/);
    for (const x of ["", "toString", null, undefined, "lain"]) expect(pesanSebabLokasi(x)).toBeNull();
  });
});
