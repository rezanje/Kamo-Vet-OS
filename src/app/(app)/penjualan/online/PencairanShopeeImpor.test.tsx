// @vitest-environment jsdom
// Layar Impor Pencairan Shopee. Data pratinjau SINTETIS (nama kolom Shopee asli belum terverifikasi).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PratinjauPencairan } from "@/lib/shopee-pencairan-cocok";

const s = vi.hoisted(() => ({ preview: null as unknown, konfirmasi: [] as FormData[], hasil: null as unknown, previewCalls: 0 }));
vi.mock("./pencairan-shopee-actions", () => ({
  previewPencairanShopee: async () => { s.previewCalls++; return s.preview; },
  konfirmasiPencairanShopee: async (fd: FormData) => { s.konfirmasi.push(fd); return s.hasil; },
}));
import { PencairanShopeeImpor } from "./PencairanShopeeImpor";

const item = (o: Record<string, unknown>) => ({ baris: 2, orderNo: "A1", tanggalDana: "2026-12-10", dana: 8500, totalOrder: 10000, potongan: 1500, potonganFile: 1500, noStruk: "ON-1", toko: "Toko A", dilepasSistem: null, alasan: null, ...o });
const PRATINJAU: PratinjauPencairan = {
  kelompok: {
    cocok: [item({ orderNo: "A1" }), item({ orderNo: "A2", dana: 9000, potongan: 1000, potonganFile: 900, baris: 3 })],
    sudahCair: [item({ orderNo: "C1", baris: 4, alasan: "Sudah cair / sudah lunas di sistem — tidak dibukukan lagi." })],
    tidakAda: [item({ orderNo: "X1", baris: 5, dana: 700, noStruk: null, toko: null, totalOrder: null, potongan: null, alasan: "Ada di Shopee, tidak ada di sistem — impor pesanannya dulu." })],
    anomali: [item({ orderNo: "D1", baris: 6, dana: 12000, alasan: "Dana melebihi total order." })],
  },
  batch: [{ key: "br1|2026-12-10", branchId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", branchName: "Toko A", tanggal: "2026-12-10",
    lines: [{ order_ref: "A1", dana: 8500, potongan: 1500 }, { order_ref: "A2", dana: 9000, potongan: 1000 }, { order_ref: "D1", dana: 12000, potongan: -2000 }],
    danaBank: 29500, jumlahCocok: 2, danaCocok: 17500, potonganCocok: 2500, danaDikecualikan: 12000, bolehKonfirmasi: true, alasanBlok: null }],
  perToko: [{ toko: "Toko A", jumlah: 4, dana: 30000 }], perTanggal: [{ tanggal: "2026-12-10", jumlah: 5, dana: 30700 }],
  gandaDiBerkas: [], orderSistemTidakDiBerkas: 7, bolehKonfirmasi: true,
};
const PREVIEW_OK = { namaFile: "Income.sample.xlsx", hash: "h".repeat(64), sheet: "Income", jumlahBaris: 5, dilewati: 1, kolomDitemukan: [], pratinjau: PRATINJAU };

let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(s, { preview: PREVIEW_OK, konfirmasi: [], hasil: null, previewCalls: 0 }); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const tombol = (t: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(t)) as HTMLButtonElement | undefined;
const klik = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const ketik = (el: HTMLInputElement, v: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); });
const pilihFile = (nama = "Income.sample.xlsx") => act(async () => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [new File([new Uint8Array([1, 2, 3])], nama)], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
async function sampaiPratinjau() {
  await act(async () => root.render(<PencairanShopeeImpor rekening={[{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", nama: "BCA Toko A" }]} />));
  await klik(tombol("Impor Pencairan Shopee")!);
  await pilihFile();
  await klik(tombol("Baca berkas")!);
}
const mutasi = () => host.querySelector<HTMLInputElement>('input[id^="mut-"]')!;

describe("Impor Pencairan Shopee (layar)", () => {
  it("tombol 'Impor Pencairan Shopee' ada, belum ada isian sebelum dibuka, dan TIDAK ada elemen <form>", async () => {
    await act(async () => root.render(<PencairanShopeeImpor rekening={[]} />));
    expect(tombol("Impor Pencairan Shopee")).toBeTruthy();
    expect(host.querySelector('input[type="file"]')).toBeNull();
    await klik(tombol("Impor Pencairan Shopee")!);
    expect(host.querySelector('input[type="file"]')).toBeTruthy();
    expect(host.querySelector("form")).toBeNull();
  });

  it("tanpa file: pesan, pratinjau tidak dipanggil", async () => {
    await act(async () => root.render(<PencairanShopeeImpor rekening={[]} />));
    await klik(tombol("Impor Pencairan Shopee")!);
    await klik(tombol("Baca berkas")!);
    expect(host.textContent).toContain("Pilih file Excel");
    expect(s.previewCalls).toBe(0);
  });

  it("menampilkan kelompok, total per toko & tanggal, dan jumlah order sistem tidak di berkas", async () => {
    await sampaiPratinjau();
    expect(s.previewCalls).toBe(1);
    const grp = (k: string) => host.querySelector(`[data-kelompok="${k}"]`)!.textContent;
    expect(grp("cocok")).toContain("2 baris");
    expect(grp("sudahCair")).toContain("1 baris");
    expect(grp("tidakAda")).toContain("1 baris");
    expect(grp("anomali")).toContain("1 baris");
    expect(host.querySelector("[data-per-toko]")!.textContent).toContain("Toko A: 4 baris");
    expect(host.querySelector("[data-per-tanggal]")!.textContent).toContain("5 baris");
    expect(host.querySelector("[data-tidak-di-berkas]")!.textContent).toBe("7");
    expect(host.textContent).toContain("Ada di Shopee, tidak ada di sistem");
    expect(host.textContent).toContain("biaya di berkas Rp 900"); // selisih dengan potongan turunan terlihat
  });

  it("kartu konfirmasi: jurnal Dr bank + Dr 740020 / Cr 130009 dan aturan blokir + peringatan dana dikecualikan", async () => {
    await sampaiPratinjau();
    const j = host.querySelector("[data-jurnal]")!.textContent!;
    expect(j).toContain("Dr BCA Toko A".replace("BCA Toko A", "Bank (ikut peta rekening)"));
    expect(j).toContain("Rp 17.500");
    expect(j).toContain("Dr 740020 Beban Komisi Marketplace"); expect(j).toContain("Rp 2.500");
    expect(j).toContain("Cr 130009 Piutang Marketplace"); expect(j).toContain("Rp 20.000");
    expect(host.querySelector("[data-aturan-blokir]")!.textContent).toContain("Rp 29.500");
    expect(host.querySelector("[data-dikecualikan]")!.textContent).toContain("Rp 12.000");
    expect(host.querySelector("[data-dikecualikan]")!.textContent).toContain("TIDAK ikut dibukukan");
  });

  it("tombol Catat tertahan sampai mutasi bank = jumlah dana berkas; mutasi salah menampilkan selisih", async () => {
    await sampaiPratinjau();
    expect(tombol("Catat pencairan 2 order")!.disabled).toBe(true);
    await ketik(mutasi(), "17500"); // hanya yang cocok — bukan jumlah berkas
    expect(tombol("Catat pencairan 2 order")!.disabled).toBe(true);
    expect(host.textContent).toContain("tidak sama dengan jumlah di berkas");
    await ketik(mutasi(), "29500");
    expect(tombol("Catat pencairan 2 order")!.disabled).toBe(false);
  });

  it("Enter di isian mutasi tidak mencatat apa pun; klik tombol mengirim berkas, toko, tanggal, rekening, mutasi", async () => {
    s.hasil = { ok: true, idempotent: false, reference: "CAIR-20261210-001", message: "Pencairan CAIR-20261210-001 tercatat.", orders: 2, nominal: 17500, komisi: 2500, danaDikecualikan: 12000, anomali: [{ baris: 3, order_ref: "D1", alasan: "dana_melebihi_total" }] };
    await sampaiPratinjau();
    await ketik(mutasi(), "29500");
    await act(async () => { mutasi().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(s.konfirmasi).toHaveLength(0);
    await act(async () => { host.querySelector<HTMLSelectElement>('select[id^="rek-"]')!.value = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"; host.querySelector('select[id^="rek-"]')!.dispatchEvent(new Event("change", { bubbles: true })); });
    await klik(tombol("Catat pencairan 2 order")!);
    expect(s.konfirmasi).toHaveLength(1);
    const fd = s.konfirmasi[0];
    expect(fd.get("branch_id")).toBe("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    expect(fd.get("tanggal")).toBe("2026-12-10");
    expect(fd.get("dana_masuk")).toBe("29500");
    expect(fd.get("account_id")).toBe("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect((fd.get("file") as File).name).toBe("Income.sample.xlsx");
    const h = host.querySelector("[data-hasil]")!.textContent!;
    expect(h).toContain("CAIR-20261210-001 tercatat");
    expect(h).toContain("Rp 12.000 tidak dibukukan");
    expect(h).toContain("Baris 3 D1: dana melebihi total");
    expect(tombol("Catat pencairan 2 order")!.disabled).toBe(true); // tidak bisa kirim ulang setelah sukses
  });

  it("hasil idempoten dan galat database ditampilkan", async () => {
    s.hasil = { ok: true, idempotent: true, reference: "CAIR-20261210-001", message: "Berkas ini sudah pernah dicatat untuk toko dan tanggal ini (CAIR-20261210-001). Tidak dibukukan dua kali." };
    await sampaiPratinjau(); await ketik(mutasi(), "29500"); await klik(tombol("Catat pencairan 2 order")!);
    expect(host.querySelector("[data-hasil]")!.textContent).toContain("sudah pernah dicatat");
    s.hasil = { ok: false, error: "Periode akuntansi sudah ditutup — tidak bisa posting tanggal ini." };
    await klik(tombol("Baca berkas")!); await ketik(mutasi(), "29500"); await klik(tombol("Catat pencairan 2 order")!);
    expect(host.querySelector("[data-hasil]")!.textContent).toContain("Periode akuntansi sudah ditutup");
  });

  it("header tidak dikenali: pesan + header yang ditemukan, tidak ada kartu konfirmasi", async () => {
    s.preview = { error: "Kolom tidak dikenali. Kolom yang belum ketemu: Dana diterima.", kolomDitemukan: ["Foo", "Bar"] };
    await sampaiPratinjau();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("Kolom tidak dikenali");
    expect(host.querySelector("[data-kolom-ditemukan]")!.textContent).toContain("Foo | Bar");
    expect(host.querySelector("[data-batch]")).toBeNull();
  });

  it("kelompok diblokir (mis. tanggal masa depan / ganda): tombol mati dan alasan terlihat", async () => {
    s.preview = { ...PREVIEW_OK, pratinjau: { ...PRATINJAU, batch: [{ ...PRATINJAU.batch[0], bolehKonfirmasi: false, alasanBlok: "Tanggal dana di masa depan — tidak bisa dibukukan." }] } };
    await sampaiPratinjau(); await ketik(mutasi(), "29500");
    expect(tombol("Catat pencairan 2 order")!.disabled).toBe(true);
    expect(host.textContent).toContain("masa depan");
  });
});
