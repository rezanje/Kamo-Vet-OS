// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AbsenMandiri } from "@/app/me/AbsenMandiri";

let wadah: HTMLDivElement; let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  wadah = document.createElement("div"); document.body.append(wadah); root = createRoot(wadah);
});
afterEach(async () => { await act(async () => root.unmount()); wadah.remove(); vi.unstubAllGlobals(); });

async function absenDenganGps(baca: (ok: PositionCallback, gagal: PositionErrorCallback) => void): Promise<FormData> {
  vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition: baca } });
  const aksi = vi.fn(async (_: FormData) => {});
  await act(async () => root.render(<AbsenMandiri aksi={aksi} jenis="masuk" label="Absen Masuk" icon="ti-login" />));
  const input = wadah.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["x"], "a.jpg", { type: "image/jpeg" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(aksi).toHaveBeenCalledTimes(1));
  return aksi.mock.calls[0][0];
}

it("izin lokasi ditolak: absen dikirim tanpa titik, beserta sebabnya", async () => {
  const fd = await absenDenganGps((_, gagal) => gagal({ code: 1 } as GeolocationPositionError));
  expect([fd.get("lat"), fd.get("lng"), fd.get("sebab_lokasi")]).toEqual([null, null, "izin"]);
});

it("GPS gagal sekali lalu terbaca: titik terkirim tanpa sebab", async () => {
  let n = 0;
  const fd = await absenDenganGps((ok, gagal) => (++n === 1
    ? gagal({ code: 3 } as GeolocationPositionError)
    : ok({ coords: { latitude: -6.2, longitude: 106.8 } } as GeolocationPosition)));
  expect([fd.get("lat"), fd.get("lng"), fd.get("sebab_lokasi")]).toEqual(["-6.2", "106.8", null]);
});
