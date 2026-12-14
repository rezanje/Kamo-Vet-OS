// @vitest-environment jsdom
// Keluhan Andri 14 Des 2026: laporan jatuh ke kartu galat, tab ditutup, menu dibuka lagi → tetap alamat yang rusak.
// Penyebabnya: perekam posisi (IngatPosisiHalaman, di layout) menyimpan alamat dengan tampil=1 walau halamannya
// sedang galat. Sekarang kartu galat menandai alamat itu dan tab / Daftar Laporan membuka alamat polos.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...props} data-prefetch={String(prefetch)} />,
}));

import { IngatPosisiHalaman } from "../IngatPosisiHalaman";
import { PageTabs } from "../PageTabs";
import { ReportCatalog } from "../ReportCatalog";
import ReportError from "../../app/(app)/laporan/error";

let root: Root;
let host: HTMLDivElement;
const GAGAL = "dari=2026-11-01&sampai=2026-12-12&tampil=1";
const KECIL = "dari=2026-12-08&sampai=2026-12-14&tampil=1";
const RINCI = "/laporan/penjualan-rinci";

function App({ galat, galatDulu }: { galat: boolean; galatDulu?: boolean }) {
  const kartu = galat ? <ReportError error={new Error("x")} reset={() => {}} /> : null;
  return <>{galatDulu && kartu}<IngatPosisiHalaman /><PageTabs />{!galatDulu && kartu}<ReportCatalog entries={[{
    key: RINCI, label: "Penjualan Rinci", href: RINCI, icon: "ti-report", bg: "#fff", fg: "#000",
    groups: ["Penjualan & operasional"], coverage: [], notes: [], gaps: [], status: "available",
  }] as never} /></>;
}
async function buka(pathname: string, search = "", galat = false, galatDulu = false) {
  nav.pathname = pathname; nav.search = search;
  await act(async () => root.render(<App galat={galat} galatDulu={galatDulu} />));
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
}
const hrefs = (selector: string) => [...host.querySelectorAll<HTMLAnchorElement>(selector)].map((a) => a.getAttribute("href"));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sessionStorage.clear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

for (const galatDulu of [false, true]) {
  it(`laporan yang masuk kartu galat tidak dipulihkan oleh tab maupun Daftar Laporan (urutan efek ${galatDulu ? "kartu dulu" : "perekam dulu"})`, async () => {
    await buka(RINCI, GAGAL, true, galatDulu);
    await buka("/penjualan");
    expect(hrefs(".ptab-l")).toContain(RINCI);
    expect(hrefs(".ptab-l")).not.toContain(`${RINCI}?${GAGAL}`);
    await buka("/laporan");
    expect(hrefs("a.tile")).toEqual([RINCI]);
  });
}

it("setelah memilih rentang kecil yang berhasil, tab membuka rentang kecil itu (bukan yang gagal)", async () => {
  await buka(RINCI, GAGAL, true);
  await buka(RINCI, KECIL, false);
  await buka("/penjualan");
  expect(hrefs(".ptab-l")).toContain(`${RINCI}?${KECIL}`);
});

it("laporan yang sehat tetap diingat seperti sebelumnya (tidak ada regresi)", async () => {
  await buka(RINCI, KECIL, false);
  await buka("/penjualan");
  expect(hrefs(".ptab-l")).toContain(`${RINCI}?${KECIL}`);
});
