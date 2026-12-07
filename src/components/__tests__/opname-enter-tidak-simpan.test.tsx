// @vitest-environment jsdom
import { act, type FormEvent, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// BUG BERBAHAYA (dilaporkan Andri, 7 Des 2026): "pas SO kalo kita tekan ENTER langsung save SO". Enter pada isian jumlah / kotak cari / tanggal
// menjalankan pengiriman implisit form hitung dan MEMPOSTING seluruh SO (simpanHasil -> post_opname_atomic) atau menyimpan laporan.
// Jaminan yang diuji di sini, untuk SETIAP jenis isian, di kedua tata letak (tabel dan kartu HP) dan layar lama tanpa kolom langsung:
//   1. Enter di isian TIDAK PERNAH memanggil aksi server (dan peristiwanya dibatalkan supaya browser tidak mengirim form).
//   2. Enter di isian jumlah = pindah ke jumlah baris berikutnya (Shift+Enter = sebelumnya), seperti Excel; hitungan tidak dikunci/disimpan.
//   3. Pengiriman implisit lain (requestSubmit tanpa tombol, submit mentah) ditolak.
//   4. Simpan hanya lewat KLIK tombol Simpan + dialog konfirmasi "Ya, simpan" (fokus awal Batal; Enter tidak mengonfirmasi).
const s = vi.hoisted(() => ({ kunci: [] as [string, number][], buka: [] as (string | undefined)[], simpanHasil: [] as string[], simpanLaporan: [] as string[], janggal: [] as string[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
// Tiruan PreservedForm setia pada yang asli: SEMUA props diteruskan ke <form>; aksi server hanya jalan bila onSubmit tidak membatalkan (perilaku form action React).
vi.mock("@/components/LocalTransactionDraft", () => ({
  PreservedForm: ({ children, onSubmit, action, ...props }: { children: ReactNode; onSubmit?: (e: FormEvent<HTMLFormElement>) => void; action: (d: FormData) => void } & Record<string, unknown>) =>
    <form {...props} onSubmit={(e) => { onSubmit?.(e); if (!e.defaultPrevented) { e.preventDefault(); action(new FormData(e.currentTarget)); } }}>{children}</form>,
  LocalTransactionDraft: () => null,
}));
vi.mock("@/app/(app)/pos/opname/actions", () => ({
  kunciBaris: async (_o: string, id: string, qty: number) => { s.kunci.push([id, qty]); return { ok: true, qtyFisik: qty }; },
  bukaKunci: async (_o: string, _i: string, alasan?: string) => { s.buka.push(alasan); return { ok: true }; },
  muatUlangStok: async () => ({ ok: true }),
  periksaJumlahTakWajar: async (_o: string, baris: { itemId: string; qty: number }[]) => ({ ok: true, janggal: baris.filter((b) => s.janggal.includes(b.itemId)).map((b) => b.itemId) }),
  simpanHasil: async (f: FormData) => { s.simpanHasil.push(String(f.get("fisik"))); },
  simpanLaporan: async (f: FormData) => { s.simpanLaporan.push(String(f.get("fisik"))); },
}));
import { HitungForm } from "@/app/kasir/opname/[id]/HitungForm";
import type { DataBarang, DataHitung } from "@/lib/opname-hitung-langsung";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const rows = [
  { item_id: U(1), code: "AAA", name: "Pakan A", unit: "PCS", kategori: "Pakan", sell_price: 1000 },
  { item_id: U(2), code: "BBB", name: "Pakan B", unit: "PCS", kategori: "Pakan", sell_price: 800 },
  { item_id: U(3), code: "CCC", name: "Pakan C", unit: "PCS", kategori: "Obat", sell_price: 500 },
];
const brg = (n: number, o: Partial<DataBarang>): DataBarang => ({ item_id: U(n), stok: 10, harga_jual: 1000, beli: 0, valid: true, nilai_lapisan: 1000, lap: [[10, 100]], ...o });
const langsungAwal: DataHitung = {
  versi: 1, order_id: "order", no_opname: "OPO.1", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "2026-12-07T01:00:00Z", peringatan: [],
  barang: [brg(1, { stok: 10 }), brg(2, { stok: 5, harga_jual: 800, lap: [[5, 50]], nilai_lapisan: 250 }), brg(3, { stok: 4, harga_jual: 500, lap: [[4, 100]], nilai_lapisan: 400 })],
};

let root: Root, host: HTMLDivElement;
const matchMedia = (sempit: boolean) => Object.assign(window, { matchMedia: (q: string) => ({ matches: sempit && q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
beforeEach(() => {
  Object.assign(s, { kunci: [], buka: [], simpanHasil: [], simpanLaporan: [], janggal: [] });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  matchMedia(false);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { vi.restoreAllMocks(); await act(async () => root.unmount()); host.remove(); });

type Tata = "tabel" | "kartu" | "lama";
const render = (tata: Tata, props: Record<string, unknown> = {}) => {
  matchMedia(tata === "kartu");
  return act(async () => root.render(<HitungForm orderId="order" rows={rows} terkunci={{}} langsungAwal={tata === "lama" ? null : langsungAwal} muatLangsung={undefined} {...props} />));
};
const form = () => host.querySelector("form")!;
const hitung = (n: number) => host.querySelector<HTMLInputElement>(`input#fisik-${U(n)}`)!;
const semuaHitung = () => [...host.querySelectorAll<HTMLInputElement>("input[id^=fisik-]")];
const ketik = async (el: HTMLInputElement, v: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
/** Mengembalikan true bila Enter DIBATALKAN (browser tidak akan melakukan pengiriman implisit). */
const enter = async (el: Element, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  await act(async () => { el.dispatchEvent(ev); });
  return ev.defaultPrevented;
};
const aksiServer = () => s.simpanHasil.length + s.simpanLaporan.length;
const tombolSimpan = () => host.querySelector<HTMLButtonElement>("button[type=submit]")!;
const klikSimpan = () => act(async () => { tombolSimpan().click(); });
const dlgInner = () => host.querySelector<HTMLElement>("[data-konfirmasi-simpan-so] [role=alertdialog]")!;
const dialog = () => host.querySelector<HTMLElement>("[data-konfirmasi-simpan-so]");
const tombol = (teks: string, scope: ParentNode = host) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === teks)!;

for (const tata of ["tabel", "kartu", "lama"] as const) {
  describe(`tata letak ${tata}`, () => {
    it("tata letak yang diuji memang yang dirender", async () => {
      await render(tata);
      if (tata === "lama") { expect(host.querySelector("[data-hitung-langsung]")).toBeNull(); expect(host.querySelector("table.tbl")).not.toBeNull(); }
      else expect(host.querySelector("[data-hitung-langsung]")?.getAttribute("data-tata-letak")).toBe(tata);
      expect(semuaHitung()).toHaveLength(3);
    });

    it("Enter di SETIAP isian jumlah dibatalkan dan tidak pernah memanggil aksi server", async () => {
      await render(tata);
      for (const el of semuaHitung()) { await ketik(el, "3"); expect(await enter(el)).toBe(true); expect(await enter(el, { shiftKey: true })).toBe(true); }
      expect(aksiServer()).toBe(0); expect(s.kunci).toEqual([]);
    });

    it("Enter di kotak cari, saringan kategori, urutan dan tanggal dibatalkan; tidak ada aksi server", async () => {
      await render(tata);
      const kotak = [host.querySelector('input[placeholder^="Cari kode"]')!, ...host.querySelectorAll("select"), host.querySelector("input[name=tanggal]")!];
      expect(kotak.length).toBeGreaterThanOrEqual(4);
      for (const el of kotak) expect(await enter(el)).toBe(true);
      expect(aksiServer()).toBe(0);
    });

    it("Enter di isian jumlah pindah ke jumlah baris berikutnya (Shift+Enter ke sebelumnya); di baris terakhir tetap di tempat; tidak mengunci", async () => {
      await render(tata);
      const [a, b, c] = [hitung(1), hitung(2), hitung(3)];
      a.focus(); await ketik(a, "7");
      await enter(a); expect(document.activeElement).toBe(b);
      await ketik(b, "8"); await enter(b); expect(document.activeElement).toBe(c);
      await enter(c); expect(document.activeElement).toBe(c);
      await enter(c, { shiftKey: true }); expect(document.activeElement).toBe(b);
      await enter(b, { shiftKey: true }); expect(document.activeElement).toBe(a);
      await enter(a, { shiftKey: true }); expect(document.activeElement).toBe(a);
      expect(a.value).toBe("7"); expect(b.value).toBe("8"); // angka yang diketik tetap
      expect(s.kunci).toEqual([]); expect(aksiServer()).toBe(0);
    });

    it("Enter mengikuti URUTAN DAFTAR walau baris bermasalah (HPP kosong) naik ke atas begitu diketik", async () => {
      const data: DataHitung = { ...langsungAwal, barang: [brg(1, {}), brg(2, { stok: 5, lap: [[5, 0]], nilai_lapisan: 0 }), brg(3, { stok: 4, lap: [[4, 100]], nilai_lapisan: 400 })] };
      await render(tata, { langsungAwal: tata === "lama" ? null : data });
      hitung(2).focus(); await ketik(hitung(2), "8");
      if (tata !== "lama") expect(semuaHitung()[0]).toBe(hitung(2)); // sudah naik ke atas
      await enter(hitung(2)); expect(document.activeElement).toBe(hitung(3)); // tetap ke barang berikutnya menurut daftar, bukan ke baris di bawahnya di layar
      await enter(hitung(3), { shiftKey: true }); expect(document.activeElement).toBe(hitung(2));
      await enter(hitung(2), { shiftKey: true }); expect(document.activeElement).toBe(hitung(1));
    });

    it("Enter dengan Enter ditahan (repeat) atau saat IME menyusun teks tidak melompat dan tidak mengirim", async () => {
      await render(tata);
      hitung(1).focus();
      expect(await enter(hitung(1), { repeat: true })).toBe(true); expect(document.activeElement).toBe(hitung(1));
      expect(await enter(hitung(1), { isComposing: true })).toBe(true); expect(document.activeElement).toBe(hitung(1));
      expect(aksiServer()).toBe(0);
    });

    it("isian jumlah memberi petunjuk papan ketik HP 'Next' (bukan Go/Kirim), kotak cari 'search'", async () => {
      await render(tata);
      for (const el of semuaHitung()) expect(el.getAttribute("enterkeyhint")).toBe("next");
      expect(host.querySelector('input[placeholder^="Cari kode"]')!.getAttribute("enterkeyhint")).toBe("search");
    });

    it("pengiriman implisit tanpa tombol Simpan (requestSubmit() polos, peristiwa submit mentah) DITOLAK: nol aksi server, tanpa dialog", async () => {
      await render(tata);
      await ketik(hitung(1), "7");
      await act(async () => { form().requestSubmit(); });
      await act(async () => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      expect(aksiServer()).toBe(0); expect(dialog()).toBeNull();
    });

    it("Enter di isian lalu pengiriman implisit browser (submit dari tombol bawaan sebelum fokus pindah) tetap tidak menyimpan tanpa konfirmasi", async () => {
      await render(tata);
      await ketik(hitung(1), "7");
      // Browser lama/IME/tombol 'Go' HP: submit datang dengan pengirim = tombol Simpan tetapi TANPA klik pengguna. Paling banyak membuka dialog, tidak pernah menyimpan.
      await act(async () => { form().requestSubmit(tombolSimpan()); });
      expect(aksiServer()).toBe(0);
      expect(dialog()).not.toBeNull();
      expect(document.activeElement?.textContent?.trim()).toBe("Batal");
      expect(await enter(dlgInner())).toBe(true);
      expect(aksiServer()).toBe(0);
    });

    it("Simpan semua: klik membuka dialog (isi ringkasan), belum menyimpan; Batal menutup; Ya, simpan menyimpan TEPAT sekali", async () => {
      await render(tata);
      await ketik(hitung(1), "7"); await ketik(hitung(2), "8"); await ketik(hitung(3), "4");
      await klikSimpan();
      const d = dialog()!;
      expect(d).not.toBeNull(); expect(aksiServer()).toBe(0);
      expect(d.textContent).toContain("Simpan hasil SO?");
      expect(d.textContent).toContain("Stok dan jurnal akan berubah");
      expect(d.textContent).toContain("3 barang dihitung");
      if (tata !== "lama") { expect(d.textContent).toContain("1 selisih kurang"); expect(d.textContent).toContain("1 lebih"); }
      expect(document.activeElement).toBe(tombol("Batal", d)); // fokus awal = aksi aman
      await act(async () => tombol("Batal", d).click());
      expect(dialog()).toBeNull(); expect(aksiServer()).toBe(0);
      await klikSimpan();
      await act(async () => tombol("Ya, simpan", dialog()!).click());
      expect(dialog()).toBeNull();
      expect(s.simpanHasil).toEqual([JSON.stringify({ [U(1)]: 7, [U(2)]: 8, [U(3)]: 4 })]); expect(s.simpanLaporan).toEqual([]);
    });

    it("Enter dan Escape pada dialog tidak pernah mengonfirmasi (Enter dibatalkan, Escape = Batal)", async () => {
      await render(tata);
      await ketik(hitung(1), "7"); await klikSimpan();
      const d = dialog()!;
      expect(await enter(dlgInner())).toBe(true); expect(await enter(dlgInner(), { repeat: true })).toBe(true);
      expect(await enter(tombol("Batal", d))).toBe(false); // Enter pada tombol = klik tombol itu (Batal), aman
      expect(aksiServer()).toBe(0); expect(dialog()).not.toBeNull();
      await act(async () => { d.querySelector("[role=alertdialog]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(dialog()).toBeNull(); expect(aksiServer()).toBe(0);
    });

    it("klik ganda Simpan tidak membuka dua dialog / tidak menyimpan dua kali", async () => {
      await render(tata);
      await ketik(hitung(1), "7");
      await klikSimpan(); await klikSimpan();
      expect(host.querySelectorAll("[data-konfirmasi-simpan-so]")).toHaveLength(1);
      await act(async () => tombol("Ya, simpan", dialog()!).click());
      expect(s.simpanHasil).toHaveLength(1);
    });

    it("isian berubah setelah dialog dibuka -> tidak menyimpan angka yang tidak dilihat pengguna", async () => {
      await render(tata);
      await ketik(hitung(1), "7"); await klikSimpan();
      await ketik(hitung(1), "70"); // diubah lewat jalur lain selagi dialog terbuka
      await act(async () => tombol("Ya, simpan", dialog()!).click());
      expect(aksiServer()).toBe(0); expect(host.textContent).toContain("Isian berubah");
    });

    it("jumlah janggal: dialog janggal lebih dulu, lalu dialog Simpan; tidak menyimpan sebelum 'Ya, simpan'", async () => {
      s.janggal = [U(1)];
      await render(tata);
      await ketik(hitung(1), "1000"); await klikSimpan();
      expect(host.querySelector("[data-konfirmasi-jumlah]")).not.toBeNull(); expect(dialog()).toBeNull();
      await act(async () => tombol("Ya, jumlah ini benar", host.querySelector<HTMLElement>("[data-konfirmasi-jumlah]")!).click());
      expect(aksiServer()).toBe(0); expect(dialog()).not.toBeNull();
      await act(async () => tombol("Ya, simpan", dialog()!).click());
      expect(s.simpanHasil).toHaveLength(1);
    });

    it("mode laporan (SO sebagian): Enter tidak menyimpan laporan; tombol Simpan laporan -> konfirmasi ringan -> Ya menyimpan sekali lewat simpanLaporan", async () => {
      await render(tata, { modeLaporan: true });
      await ketik(hitung(1), "7");
      expect(await enter(hitung(1))).toBe(true);
      expect(aksiServer()).toBe(0);
      await klikSimpan();
      const d = dialog()!;
      expect(d.textContent).toContain("Simpan laporan SO?");
      expect(d.textContent).toContain("Stok dan jurnal tidak berubah");
      expect(d.textContent).not.toContain("akan berubah");
      expect(aksiServer()).toBe(0);
      await act(async () => tombol("Ya, simpan laporan", d).click());
      expect(s.simpanLaporan).toHaveLength(1); expect(s.simpanHasil).toEqual([]);
    });

    it("Kunci per baris tetap jalan lewat tombol (alur lama), Buka dengan alasan tetap jalan, dan tidak ada yang menyimpan SO", async () => {
      await render(tata, { wajibPetugas: true });
      vi.spyOn(window, "prompt").mockReturnValue("salah hitung rak");
      await ketik(hitung(1), "7");
      await act(async () => tombol("Kunci", host).click());
      expect(s.kunci).toEqual([[U(1), 7]]);
      await act(async () => tombol("Buka", host).click());
      expect(s.buka).toEqual(["salah hitung rak"]);
      expect(aksiServer()).toBe(0);
    });
  });
}

describe("SO global: Simpan semua nonaktif tanpa hitungan, dan pagar darurat tetap", () => {
  it("tanpa hitungan tombol nonaktif; dialog tidak bisa dibuka lewat submit paksa", async () => {
    await render("tabel");
    expect(tombolSimpan().disabled).toBe(true);
    await act(async () => { form().requestSubmit(tombolSimpan()); });
    expect(aksiServer()).toBe(0);
  });
  it("blokirSimpan (pagar SO sebagian lama): submit apa pun tidak menyimpan", async () => {
    await render("tabel", { blokirSimpan: true, terkunci: { [U(1)]: 4 } });
    await act(async () => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(aksiServer()).toBe(0); expect(dialog()).toBeNull();
  });
});
