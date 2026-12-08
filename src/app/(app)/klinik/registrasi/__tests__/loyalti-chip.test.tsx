// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));
const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/klinik/registrasi/actions", () => ({ registrasiPasien: vi.fn(), registrasiDanBayar: vi.fn(), lookupPetsByPhone: lookup }));
import { DraftUserProvider } from "@/components/LocalTransactionDraft";
import { RegistrasiForm } from "@/app/(app)/klinik/registrasi/RegistrasiForm";

let container: HTMLDivElement; let root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); sessionStorage.clear(); lookup.mockReset(); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const render = async () => act(async () => root.render(
  <DraftUserProvider userId="user-a"><RegistrasiForm branches={[{ id: "b", name: "Cabang A" }]} dokter={[]} /></DraftUserProvider>));
const phone = () => container.querySelector<HTMLInputElement>("input[name=\"phone\"]")!;
async function ketikDanKeluar(v: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(phone(), v); phone().dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { phone().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
}
const chip = () => container.querySelector<HTMLElement>("[data-testid=\"chip-grooming-loyalti-registrasi\"]");
const pelanggan = { id: "c1", name: "Jeki", dob: null, email: null, address: null, tier: "Reguler" };
const pets = [{ id: "p1", name: "Mochi", species: "Kucing", breed: null, warna: null, dob: null, gender: null, weight: null, sterilisasi: null, microchip: null, alergi: null, kondisi_khusus: null, golongan_darah: null, photo_url: null }];

it("nomor cocok pelanggan terdaftar: chip muncul tepat di bawah pesan 'Pelanggan terdaftar'", async () => {
  lookup.mockResolvedValue({ customer: pelanggan, pets, loyalti: { tampil: true, gratis: false, judul: "Grooming ke-3 dari 6", rincian: "3 grooming lagi sebelum voucher gratis terbit." } });
  await render(); await ketikDanKeluar("081234567890");
  const pesan = Array.from(container.querySelectorAll("div")).find((d) => d.textContent?.startsWith("Pelanggan terdaftar: Jeki"))!;
  expect(pesan.textContent).toContain("1 anabul ditemukan");
  expect(chip()?.textContent).toContain("Grooming ke-3 dari 6");
  expect(pesan.nextElementSibling).toBe(chip());
});

it("voucher tersedia ditulis sebagai status (hijau), tanpa kode", async () => {
  lookup.mockResolvedValue({ customer: pelanggan, pets, loyalti: { tampil: true, gratis: true, judul: "Voucher grooming gratis tersedia", rincian: "Kode voucher diketik kasir pada pembayaran grooming. Satu kali pakai, hanya untuk pemilik ini." } });
  await render(); await ketikDanKeluar("081234567890");
  expect(chip()?.textContent).toContain("Voucher grooming gratis tersedia");
  expect(chip()?.textContent).not.toContain("LYL-");
});

it("tanpa chip bila program mati, pelanggan baru, atau jawaban lama tanpa loyalti", async () => {
  await render();
  lookup.mockResolvedValue({ customer: pelanggan, pets, loyalti: null }); await ketikDanKeluar("081234567890");
  expect(chip()).toBeNull(); expect(container.textContent).toContain("Pelanggan terdaftar: Jeki");
  lookup.mockResolvedValue({ customer: pelanggan, pets }); await ketikDanKeluar("081234567891");
  expect(chip()).toBeNull();
  lookup.mockResolvedValue({ customer: null, pets: [], loyalti: { tampil: true, gratis: true, judul: "tidak boleh tampil", rincian: "" } }); await ketikDanKeluar("081234567892");
  expect(chip()).toBeNull(); expect(container.textContent).not.toContain("tidak boleh tampil");
});

it("ganti ke nomor yang tidak cocok menghapus chip nomor sebelumnya", async () => {
  lookup.mockResolvedValue({ customer: pelanggan, pets, loyalti: { tampil: true, gratis: false, judul: "Grooming ke-2 dari 6", rincian: "" } });
  await render(); await ketikDanKeluar("081234567890"); expect(chip()).not.toBeNull();
  lookup.mockResolvedValue({ customer: null, pets: [] }); await ketikDanKeluar("089999999999");
  expect(chip()).toBeNull();
});

it("chip hanya teks: tanpa tombol/tautan/input/pilihan di dalamnya, tidak ada kiriman form baru, dan tidak ikut terkirim", async () => {
  lookup.mockResolvedValue({ customer: pelanggan, pets, loyalti: { tampil: true, gratis: true, judul: "Voucher grooming gratis tersedia", rincian: "x" } });
  await render(); await ketikDanKeluar("081234567890");
  expect(chip()!.querySelectorAll("button, a, input, select, textarea, [tabindex], [onclick]")).toHaveLength(0);
  const form = container.querySelector("form")!;
  expect(form.contains(chip())).toBe(true);
  const adaNama = Array.from(form.querySelectorAll("[name]")).map((e) => e.getAttribute("name"));
  expect(adaNama.some((n) => /loyalti|voucher|chip/i.test(n ?? ""))).toBe(false);
  // Enter di nomor HP: tidak ada kiriman form baru yang ditambahkan oleh chip (jumlah elemen kirim sama: tombol Simpan yang sudah ada saja)
  expect(chip()!.closest("button")).toBeNull();
});
