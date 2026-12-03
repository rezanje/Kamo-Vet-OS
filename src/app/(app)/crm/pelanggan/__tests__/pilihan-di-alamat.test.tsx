// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/crm/pelanggan", useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("../actions", () => ({
  aturSembunyiPelanggan: async () => {}, ubahDataPelanggan: async () => {}, updateKategoriPelanggan: async () => {}, updateUlasanPelanggan: async () => {},
  detailPelanggan: async () => ({ purchases: [], ledger: [], stat: null }),
  statusLoyaltiPelanggan: async () => ({ aktif: false }),
}));
import { PelangganClient, type CustomerRow } from "../PelangganClient";

const cust = (id: string, name: string): CustomerRow => ({
  id, name, phone: "0812", email: null, dob: null, address: null, tier: "Silver", kategori: "Umum", category_id: null, customer_categories: null,
  points: 0, total_spending: 0, catatan: null, pekerjaan: null, sumber_info: null, review_status_id: null, review_catatan: null, review_updated_at: null,
  customer_review_statuses: null, created_at: "2026-01-01T00:00:00Z", pets: [], purchases: [], ledger: [], stat: null,
});
const daftar = [cust("c1", "Andi Satu"), cust("c2", "Budi Dua"), cust("c3", "Cici Tiga")];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, "", "/crm/pelanggan?cari=a");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  window.HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const render = (pilihAwal?: string) => act(async () => root.render(
  <PelangganClient customers={daftar} total={3} stats={{ total: 3, member: 3, tierCounts: {} }} halaman={{ page: 1, from: 0, totalPages: 1 }}
    isAdmin={false} categories={[]} statusUlasan={[]} cariAwal="a" pilihAwal={pilihAwal} />,
));
const panelDetail = () => [...container.querySelectorAll("div")].find((d) => d.style.fontWeight === "600" && d.style.fontSize === "13px")?.textContent;

it("tanpa ?pilih= pelanggan pertama yang terpilih (perilaku lama)", async () => {
  await render();
  expect(panelDetail()).toBe("Andi Satu");
});

it("dengan ?pilih= (Kembali dari halaman lain) pelanggan itu yang terpilih lagi", async () => {
  await render("c3");
  expect(panelDetail()).toBe("Cici Tiga");
});

it("?pilih= yang tidak ada di halaman ini jatuh ke pelanggan pertama", async () => {
  await render("tidak-ada");
  expect(panelDetail()).toBe("Andi Satu");
});

it("memilih pelanggan menulis ?pilih= ke alamat tanpa mengubah pencarian", async () => {
  await render();
  const baris = [...container.querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes("Budi Dua")) as HTMLElement;
  await act(async () => baris.click());
  expect(window.location.search).toBe("?cari=a&pilih=c2");
  expect(panelDetail()).toBe("Budi Dua");
});
