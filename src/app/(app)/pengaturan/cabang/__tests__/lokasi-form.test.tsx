// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type PetaProps = { lat: number | null; lng: number | null; radius: number; bisaUbah: boolean; fokus?: { lat: number; lng: number } | null; onPilih: (lat: number, lng: number) => void };
const peta = vi.hoisted(() => ({ terakhir: null as null | PetaProps }));

// Leaflet tidak jalan di jsdom: peta diganti tiruan yang mencatat props dan bisa "diketuk".
vi.mock("next/dynamic", () => ({
  default: () => function PetaTiruan(p: PetaProps) {
    peta.terakhir = p;
    return <div data-testid="peta" data-lat={String(p.lat)} data-lng={String(p.lng)} data-radius={p.radius} data-ubah={String(p.bisaUbah)}>
      <button type="button" data-ketuk onClick={() => p.onPilih(-6.581234, 106.781234)}>ketuk</button>
    </div>;
  },
}));

import { LokasiCabangForm } from "../LokasiCabangForm";

let container: HTMLDivElement; let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  peta.terakhir = null;
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const CABANG = { id: "3c9fa638-c99d-4bb7-925b-e28b6bdb4564", code: "VET_CMGG", name: "Kamo Pets Clinic Cimanggu", lat: null as number | null, lng: null as number | null, radius_m: 100 };
const render = async (bolehKelola = true, cabang = CABANG) => {
  await act(async () => root.render(<LokasiCabangForm cabang={cabang} bolehKelola={bolehKelola} action={async () => {}} />));
};
const nilai = (n: string) => container.querySelector<HTMLInputElement>(`input[name="${n}"]`)!.value;
const tombol = (teks: RegExp) => [...container.querySelectorAll("button")].find((b) => teks.test(b.textContent ?? ""));
const klik = async (el: Element | undefined) => { await act(async () => { (el as HTMLElement).click(); }); };
const stubGps = (impl: (ok: PositionCallback, gagal: PositionErrorCallback) => void) =>
  vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition: impl } });

describe("LokasiCabangForm", () => {
  it("ketuk titik di peta mengisi kolom lintang & bujur yang ikut dikirim", async () => {
    await render();
    expect(container.querySelector("[data-testid=peta]")).toBeNull();
    await klik(tombol(/Pilih di peta/));
    expect(container.querySelector("[data-testid=peta]")?.getAttribute("data-ubah")).toBe("true");
    await klik(container.querySelector("[data-ketuk]")!);
    expect(nilai("lat")).toBe("-6.581234");
    expect(nilai("lng")).toBe("106.781234");
    expect(nilai("radius_m")).toBe("100");
    expect(peta.terakhir).toMatchObject({ lat: -6.581234, lng: 106.781234, radius: 100 });
    expect(new FormData(container.querySelector("form")!).get("lat")).toBe("-6.581234");
  });

  it("tombol Pakai lokasi saya sekarang mengisi titik dari GPS dan membuka peta", async () => {
    stubGps((ok) => ok({ coords: { latitude: -6.5971234567, longitude: 106.7991234567, accuracy: 9 } } as GeolocationPosition));
    await render();
    await klik(tombol(/Pakai lokasi saya sekarang/));
    expect(nilai("lat")).toBe("-6.597123");
    expect(nilai("lng")).toBe("106.799123");
    expect(container.querySelector("[data-testid=peta]")).not.toBeNull();
    expect(container.textContent).toContain("Akurasi GPS sekitar 9 m.");
  });

  it("izin lokasi ditolak: titik tidak berubah dan muncul pesan cara mengizinkan", async () => {
    stubGps((_ok, gagal) => gagal!({ code: 1 } as GeolocationPositionError));
    await render(true, { ...CABANG, lat: -6.5, lng: 106.5 });
    await klik(tombol(/Pakai lokasi saya sekarang/));
    expect(nilai("lat")).toBe("-6.5");
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Izin lokasi ditolak");
  });

  it("isi manual tetap bisa dan pin peta ikut angka yang diketik", async () => {
    await render();
    await klik(tombol(/Pilih di peta/));
    const lat = container.querySelector<HTMLInputElement>('input[name="lat"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(lat, "-6.6");
      lat.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(peta.terakhir?.lat).toBe(-6.6);
    expect(peta.terakhir?.lng).toBeNull();
  });

  it("staf tanpa hak kelola: kolom terkunci, tanpa tombol GPS/Simpan, peta hanya untuk dilihat", async () => {
    await render(false, { ...CABANG, lat: -6.5, lng: 106.5 });
    expect(container.querySelector<HTMLInputElement>('input[name="lat"]')!.disabled).toBe(true);
    expect(tombol(/Pakai lokasi saya sekarang/)).toBeUndefined();
    expect(tombol(/Simpan/)).toBeUndefined();
    await klik(tombol(/Lihat peta/));
    expect(container.querySelector("[data-testid=peta]")?.getAttribute("data-ubah")).toBe("false");
  });

  const isiCari = async (teks: string, enter = false) => {
    const el = container.querySelector<HTMLInputElement>('input[id^="cari-"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, teks);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (!enter) return klik(tombol(/^\s*Cari$/));
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { el.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true); // Enter tidak boleh ikut menyimpan form
  };

  it("cari tempat: pilih hasil memindahkan pin tanpa menyimpan", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [
      { place_id: 7, lat: "-6.60123512", lon: "106.77123512", display_name: "Loji, Bogor Barat, Bogor", category: "place" },
    ] })));
    const action = vi.fn();
    await act(async () => root.render(<LokasiCabangForm cabang={CABANG} bolehKelola action={action} />));
    await klik(tombol(/Pilih di peta/));
    await isiCari("Loji Bogor", true);
    expect(nilai("lat")).toBe("");
    await klik(tombol(/Bogor Barat/));
    expect(nilai("lat")).toBe("-6.601235");
    expect(nilai("lng")).toBe("106.771235");
    expect(peta.terakhir).toMatchObject({ lat: -6.601235, fokus: { lat: -6.601235, lng: 106.771235 } });
    expect(container.textContent).toContain("titik kira-kira");
    expect(action).not.toHaveBeenCalled();
  });

  it("tempel link Google Maps mengisi titik tanpa mencari ke luar; pencarian gagal memberi jalan lain", async () => {
    const f = vi.fn(async () => { throw new Error("putus"); });
    vi.stubGlobal("fetch", f);
    await render();
    await klik(tombol(/Pilih di peta/));
    await isiCari("https://www.google.com/maps/place/X/@-6.5,106.7,17z/data=!3d-6.58!4d106.81");
    expect(f).not.toHaveBeenCalled();
    expect(nilai("lat")).toBe("-6.58");
    await isiCari("tempat lain");
    await act(async () => { await new Promise((r) => setTimeout(r, 1300)); }); // jeda 1 permintaan per detik
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Google Maps");
    expect(nilai("lat")).toBe("-6.58");
  });
});
