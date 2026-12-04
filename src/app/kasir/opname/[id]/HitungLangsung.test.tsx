// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Layar hitung LANGSUNG (keputusan pemilik 4 Des 2026): kolom Sistem/Hitungan/Selisih/HPP/Harga jual/Nilai dihitung ulang per ketukan, total minus/plus/neto,
// "belum dihitung" terpisah, barang terkunci beku, polling berkala, kartu di layar sempit, tanpa data langsung = tampilan lama (buta stok sistem).
const s = vi.hoisted(() => ({ kunci: 0, buka: 0 }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/LocalTransactionDraft", () => ({
  PreservedForm: ({ children }: { children: ReactNode }) => <form>{children}</form>,
  LocalTransactionDraft: () => null,
}));
vi.mock("@/app/(app)/pos/opname/actions", () => ({
  kunciBaris: async (_o: string, _i: string, qty: number) => { s.kunci++; return { ok: true, qtyFisik: qty }; },
  bukaKunci: async () => { s.buka++; return { ok: true }; },
  periksaJumlahTakWajar: async () => ({ ok: true, janggal: [] }), muatUlangStok: async () => ({ ok: true }),
  simpanHasil: async () => {}, simpanLaporan: async () => {},
}));
import { HitungForm } from "./HitungForm";
import type { DataBarang, DataHitung } from "@/lib/opname-hitung-langsung";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let root: Root, host: HTMLDivElement;
const matchMedia = (sempit: boolean) => Object.assign(window, { matchMedia: (q: string) => ({ matches: sempit && q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
beforeEach(() => {
  s.kunci = 0; s.buka = 0;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  matchMedia(false);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { vi.useRealTimers(); await act(async () => root.unmount()); host.remove(); });

const rows = [
  { item_id: U(1), code: "KUR", name: "Pakan kurang", unit: "PCS", kategori: "Pakan", sell_price: 1000 },
  { item_id: U(2), code: "LEB", name: "Pakan lebih", unit: "PCS", kategori: "Pakan", sell_price: 800 },
  { item_id: U(3), code: "KOS", name: "Obat HPP kosong", unit: "PCS", kategori: "Obat", sell_price: 500 },
  { item_id: U(4), code: "BLM", name: "Belum disentuh", unit: "PCS", kategori: "Obat", sell_price: 300 },
  { item_id: U(5), code: "TRJ", name: "Sudah terkunci", unit: "PCS", kategori: "Obat", sell_price: 1000 },
];
const brg = (n: number, o: Partial<DataBarang>): DataBarang => ({ item_id: U(n), stok: 10, harga_jual: 1000, beli: 0, valid: true, nilai_lapisan: 1000, lap: [[10, 100]], ...o });
const data = (barang: DataBarang[], peran: DataHitung["peran_lihat"] = "PETUGAS"): DataHitung => ({
  versi: 1, order_id: "order", no_opname: "OPO.1", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: peran, disaring_petugas: false, diambil_pada: "2026-12-04T08:00:00Z", peringatan: [], barang,
});
const dasar = () => data([
  brg(1, { stok: 10, lap: [[3, 100], [7, 120]], nilai_lapisan: 1140 }),
  brg(2, { stok: 5, harga_jual: 800, sur: 50, lap: [[5, 50]], nilai_lapisan: 250 }),
  brg(3, { stok: 4, harga_jual: 500, lap: [[4, 0]], nilai_lapisan: 0 }),
  brg(4, { stok: 6, harga_jual: 300, nilai_lapisan: 600, lap: [[6, 100]] }),
  brg(5, { stok: 7, kunci: { hitung: 6, sistem: 10, sejak: "2026-12-04T07:00:00Z", terjual: 3, masuk: 0, keluar_lain: 0 }, lap: [[7, 100]], nilai_lapisan: 700 }),
]);
const render = (props: Record<string, unknown>) => act(async () => root.render(<HitungForm orderId="order" rows={rows} terkunci={{ [U(5)]: 6 }} {...props} />));
const ketik = async (id: string, v: string) => {
  const el = host.querySelector<HTMLInputElement>(`input#fisik-${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const sel = (id: string, k: string) => host.querySelector(`[data-baris="${id}"] [data-sel="${k}"], [data-kartu="${id}"] [data-sel="${k}"]`)?.textContent ?? "";
const lencana = (id: string) => host.querySelector(`[data-baris="${id}"] [data-selisih], [data-kartu="${id}"] [data-selisih]`);
const total = (k: string) => host.querySelector(`[data-total="${k}"]`)?.textContent ?? "";

it("mengetik menghitung SELISIH dan NILAI seketika, total minus/plus/neto ikut berubah, belum dihitung tidak dianggap nol", async () => {
  await render({ langsungAwal: dasar() });
  expect(host.querySelector("[data-hitung-langsung]")).not.toBeNull();
  expect(lencana(U(1))?.getAttribute("data-arah")).toBe("belum");
  expect(total("minus")).toContain("1 barang"); // hanya barang yang sudah dikunci (kurang 4 x 100); yang belum diisi tidak masuk total
  expect(total("minus")).toContain("Rp 400");
  await ketik(U(1), "7"); // stok 10 -> kurang 3: 3x100
  expect(lencana(U(1))?.textContent).toContain("−3");
  expect(lencana(U(1))?.getAttribute("data-arah")).toBe("kurang");
  expect(sel(U(1), "nilai-hpp")).toContain("−Rp 300");
  expect(sel(U(1), "hpp-satuan")).toContain("Rp 100");
  expect(sel(U(1), "nilai-jual")).toContain("−Rp 3.000");
  expect(total("minus")).toContain("2 barang");
  expect(total("minus")).toContain("Rp 700"); // 400 (terkunci) + 300
  await ketik(U(1), "5"); // kurang 5: 3x100 + 2x120 = 540 (lintas lapisan, ulang per ketukan)
  expect(sel(U(1), "nilai-hpp")).toContain("−Rp 540");
  await ketik(U(2), "9"); // lebih 4 x 50
  expect(lencana(U(2))?.textContent).toContain("+4");
  expect(sel(U(2), "nilai-hpp")).toContain("+Rp 200");
  expect(total("plus")).toContain("1 barang");
  expect(total("neto")).toContain("3 dihitung");
  expect(total("neto")).toContain("−Rp 740"); // +200 - 540 - 400
  // 0 diketik = dihitung (hilang semua), bukan belum dihitung
  await ketik(U(4), "0");
  expect(lencana(U(4))?.getAttribute("data-arah")).toBe("kurang");
  // dikosongkan lagi = kembali BELUM dihitung (tanpa nilai)
  await ketik(U(4), "");
  expect(lencana(U(4))?.getAttribute("data-arah")).toBe("belum");
  expect(sel(U(4), "nilai-hpp")).toBe("—");
});

it("BELUM DIHITUNG tampil sebagai blok terpisah di bawah tabel, dengan potensi, bukan di total minus/plus", async () => {
  await render({ langsungAwal: dasar() });
  const blok = host.querySelector("[data-blok-belum='ada']")!;
  expect(blok).not.toBeNull();
  expect(blok.textContent).toContain("Belum dihitung: 4 barang"); // 1,2,3,4 belum; 5 terkunci
  expect(blok.textContent).toContain("tidak dianggap nol");
  expect(blok.textContent).toContain("Belum disentuh");
  await ketik(U(4), "6");
  expect(host.querySelector("[data-blok-belum='ada']")!.textContent).toContain("Belum dihitung: 3 barang");
  expect(host.querySelector("[data-blok-belum='ada']")!.textContent).not.toContain("Belum disentuh");
  // tabel dahulu, blok sesudahnya (di bawah)
  const tabel = host.querySelector("[data-daftar-tabel]")!;
  expect(tabel.compareDocumentPosition(host.querySelector("[data-blok-belum]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("barang TERKUNCI membeku: sistem = foto kunci pertama, selisih tidak berubah walau stok bergerak; 'terjual sejak kunci' tampil", async () => {
  await render({ langsungAwal: dasar() });
  expect(lencana(U(5))?.textContent).toContain("−4"); // 6 - 10
  expect(sel(U(5), "sistem")).toContain("10");
  expect(host.querySelector(`[data-baris="${U(5)}"] [data-terjual]`)?.textContent).toContain("terjual sejak kunci 3");
  expect(host.querySelector(`[data-baris="${U(5)}"] [data-hitungan-terkunci]`)?.textContent).toBe("6");
  expect(host.querySelector(`[data-baris="${U(5)}"] input`)).toBeNull(); // tidak dapat diketik
  expect(host.querySelector(`[data-baris="${U(5)}"] [data-aksi="buka"]`)).not.toBeNull();
});

it("BAGIAN BERMASALAH: HPP kosong dan hitungan perlu diulang ditandai, naik ke atas, ada tombol lompat dan saringan", async () => {
  await render({ langsungAwal: dasar() });
  // barang belum dihitung yang stoknya ada tetapi harga modalnya kosong sudah ditandai sebelum diketik
  expect(host.querySelector("[data-bermasalah-banner]")?.textContent).toContain("1 barang bermasalah");
  expect(host.querySelector(`[data-baris="${U(3)}"] [data-masalah]`)?.textContent).toContain("HPP kosong");
  await ketik(U(3), "2"); // lapisan hanya Rp0 tanpa harga lain -> HPP kosong, posting ditolak
  expect(host.querySelector(`[data-baris="${U(3)}"] [data-masalah]`)?.textContent).toContain("HPP kosong");
  expect(host.querySelector("[data-bermasalah-banner]")?.textContent).toContain("1 barang bermasalah");
  const urutan = [...host.querySelectorAll("[data-baris]")].map((e) => e.getAttribute("data-baris"));
  expect(urutan[0]).toBe(U(3)); // bermasalah di atas
  expect(host.querySelector("[data-aksi='lompat-bermasalah']")).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-fokus='bermasalah']")!.click());
  expect([...host.querySelectorAll("[data-baris]")].map((e) => e.getAttribute("data-baris"))).toEqual([U(3)]);
  await act(async () => host.querySelector<HTMLButtonElement>("[data-fokus='belum']")!.click());
  expect([...host.querySelectorAll("[data-baris]")].map((e) => e.getAttribute("data-baris"))).toEqual([U(4), U(1), U(2)]);
});

it("hitungan perlu diulang: stok sekarang sudah lebih kecil dari jumlah kurang (barang terkunci)", async () => {
  const d = dasar();
  d.barang[4] = brg(5, { stok: 2, kunci: { hitung: 3, sistem: 10, sejak: null, terjual: 8, masuk: 0, keluar_lain: 0 }, lap: [[2, 100]], nilai_lapisan: 200 });
  await render({ langsungAwal: d, terkunci: { [U(5)]: 3 } });
  expect(host.querySelector(`[data-baris="${U(5)}"] [data-masalah]`)?.textContent).toContain("Hitungan perlu diulang");
});

it("Kunci: hitungan membeku seketika memakai stok yang terlihat; Buka: foto kunci bertahan (bukan stok sekarang)", async () => {
  await render({ langsungAwal: dasar() });
  await ketik(U(1), "8");
  expect(lencana(U(1))?.textContent).toContain("−2");
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-baris="${U(1)}"] [data-aksi="kunci"]`)!.click());
  await act(async () => { await Promise.resolve(); });
  expect(s.kunci).toBe(1);
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-hitungan-terkunci]`)?.textContent).toBe("8");
  expect(lencana(U(1))?.textContent).toContain("−2");
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-baris="${U(1)}"] [data-aksi="buka"]`)!.click());
  await act(async () => { await Promise.resolve(); });
  expect(s.buka).toBe(1);
  expect(host.querySelector(`[data-baris="${U(1)}"] input`)).not.toBeNull(); // dapat diketik lagi
});

it("POLLING berkala: stok sistem diperbarui; barang belum dikunci yang stoknya bergerak disorot; barang terkunci tetap beku", async () => {
  vi.useFakeTimers();
  const muat = vi.fn(async () => {
    const d = dasar();
    d.barang[0] = brg(1, { stok: 8, lap: [[3, 100], [5, 120]], nilai_lapisan: 900 }); // 2 terjual sejak layar dibuka
    d.barang[4] = brg(5, { stok: 5, kunci: { hitung: 6, sistem: 10, sejak: "2026-12-04T07:00:00Z", terjual: 5, masuk: 0, keluar_lain: 0 }, lap: [[5, 100]], nilai_lapisan: 500 });
    return { ok: true as const, data: d };
  });
  await render({ langsungAwal: dasar(), muatLangsung: muat });
  expect(muat).not.toHaveBeenCalled();
  await ketik(U(1), "7");
  expect(lencana(U(1))?.textContent).toContain("−3");
  await act(async () => { await vi.advanceTimersByTimeAsync(20_100); });
  expect(muat).toHaveBeenCalledTimes(1);
  expect(sel(U(1), "sistem")).toContain("8"); // stok sistem bergerak (belum dikunci): selisih dihitung terhadap stok baru
  expect(lencana(U(1))?.textContent).toContain("−1");
  expect(host.querySelector(`[data-baris="${U(1)}"]`)?.getAttribute("data-stok-berubah")).toBe("ya");
  expect(host.querySelector("[data-stok-berubah]")).not.toBeNull();
  expect(lencana(U(5))?.textContent).toContain("−4"); // terkunci: tetap beku
  expect(host.querySelector(`[data-baris="${U(5)}"] [data-terjual]`)?.textContent).toContain("terjual sejak kunci 5");
  await act(async () => { await vi.advanceTimersByTimeAsync(20_100); });
  expect(muat).toHaveBeenCalledTimes(2);
});

it("polling berhenti saat tab tersembunyi; gagal memuat = angka lama tetap tampil dengan catatan; ditolak database = kembali ke tampilan lama", async () => {
  vi.useFakeTimers();
  let mode: "gagal" | "tolak" = "gagal";
  const muat = vi.fn(async () => (mode === "gagal" ? { ok: false as const, pesan: "Angka hitung langsung belum dapat dimuat. Coba lagi.", ditolak: false } : { ok: false as const, pesan: "ditolak", ditolak: true }));
  await render({ langsungAwal: dasar(), muatLangsung: muat });
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(41_000); });
  expect(muat).not.toHaveBeenCalled();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(20_100); });
  expect(muat).toHaveBeenCalledTimes(1);
  expect(host.querySelector("[data-diperbarui]")?.textContent).toContain("angka lama masih tampil");
  expect(host.querySelector("[data-hitung-langsung]")).not.toBeNull();
  mode = "tolak";
  await act(async () => { await vi.advanceTimersByTimeAsync(20_100); });
  expect(host.querySelector("[data-hitung-langsung]")).toBeNull(); // kembali ke tampilan lama (buta stok sistem)
  expect(host.textContent).not.toContain("Sistem");
});

it("TANPA data langsung (ditolak/belum terpasang): tampilan lama tanpa stok sistem, HPP, selisih; tetap bisa mengetik dan mengunci", async () => {
  await render({ langsungAwal: null });
  expect(host.querySelector("[data-hitung-langsung]")).toBeNull();
  const teks = host.textContent ?? "";
  expect(teks).not.toContain("HPP satuan");
  expect(teks).not.toContain("Nilai HPP");
  expect(teks).not.toContain("Selisih");
  expect(host.querySelectorAll(`input#fisik-${U(1)}`).length).toBe(1);
  expect(host.querySelector(`[data-selisih]`)).toBeNull();
});

it("kolom nilai mengikuti PERAN: Owner/Finance mendapat tautan Excel/CSV, petugas tidak", async () => {
  await render({ langsungAwal: dasar() });
  expect(host.querySelector("[data-aksi='unduh']")).toBeNull();
  expect(host.querySelector("[data-hitung-langsung]")?.getAttribute("data-peran")).toBe("PETUGAS");
  await act(async () => root.unmount());
  root = createRoot(host);
  await render({ langsungAwal: data(dasar().barang, "OWNER") });
  expect(host.querySelector("[data-aksi='unduh']")?.getAttribute("href")).toBe("/laporan/hasil-opname/selisih/order");
});

it("LAYAR SEMPIT (HP): kartu per barang dengan isian besar, lencana selisih, tombol penuh; nilai tetap dihitung langsung", async () => {
  matchMedia(true);
  await render({ langsungAwal: dasar() });
  const wadah = host.querySelector("[data-hitung-langsung]")!;
  expect(wadah.getAttribute("data-tata-letak")).toBe("kartu");
  expect(host.querySelector("table")).toBeNull();
  expect(host.querySelectorAll("[data-kartu]").length).toBe(5);
  const masuk = host.querySelector<HTMLInputElement>(`[data-kartu="${U(1)}"] input`)!;
  expect(masuk.style.fontSize).toBe("22px");
  expect(masuk.style.minHeight).toBe("48px");
  await ketik(U(1), "7");
  expect(lencana(U(1))?.textContent).toContain("−3");
  expect(sel(U(1), "nilai-hpp")).toContain("−Rp 300");
  const tombol = host.querySelector<HTMLButtonElement>(`[data-kartu="${U(1)}"] [data-aksi="kunci"]`)!;
  expect(tombol.style.width).toBe("100%");
});

it("desktop: kolom Barang menempel (sticky) dan kolom Sistem/Hitungan/Selisih/HPP satuan/Nilai HPP/Harga jual/Nilai jual ada", async () => {
  await render({ langsungAwal: dasar() });
  const th = [...host.querySelectorAll("thead th")].map((e) => e.textContent);
  expect(th).toEqual(["Barang", "Sistem", "Hitungan", "Selisih", "HPP satuan", "Nilai HPP", "Harga jual", "Nilai jual", "Kunci"]);
  expect((host.querySelector("thead th") as HTMLElement).style.position).toBe("sticky");
  expect((host.querySelector(`[data-baris="${U(1)}"] td`) as HTMLElement).style.position).toBe("sticky");
  expect(host.querySelector("[data-langsung-catatan]")?.textContent).toContain("belum ditekan Kunci hanya ada di layar ini");
});

it("STOK SISTEM MINUS (mis. Whiskas Junior Mackarel -83): 'Sistem -83' tampil merah, hitungan 0 = +83 lebih, dinilai, tidak disembunyikan, tidak NaN; kurang = badge 'kurang' merah", async () => {
  const rowsM = [
    { item_id: U(1), code: "WHJ-080", name: "Whiskas Junior Mackarel 80gr Granada", unit: "PCS", kategori: "Makanan kucing", sell_price: 9500 },
    { item_id: U(2), code: "KUR", name: "Pakan kurang", unit: "PCS", kategori: "Pakan", sell_price: 1000 },
  ];
  const d = data([brg(1, { stok: -83, harga_jual: 9500, lap: undefined, nilai_lapisan: 0, sur: 6100 }), brg(2, { stok: 10, lap: [[10, 100]] })]);
  await render({ langsungAwal: d, rows: rowsM, terkunci: {} });
  expect(host.querySelector(`[data-baris="${U(1)}"]`)).not.toBeNull(); // baris minus tidak disembunyikan
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-sistem-nilai]`)?.textContent).toContain("-83");
  expect((host.querySelector(`[data-baris="${U(1)}"] [data-sistem-nilai]`) as HTMLElement).style.color).toBe("rgb(185, 28, 28)");
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-sistem-minus]`)?.textContent).toContain("MINUS");
  expect(host.querySelector("[data-sistem-minus-banner]")?.textContent).toContain("1 barang punya stok sistem MINUS");
  await ketik(U(1), "0");
  expect(lencana(U(1))?.textContent).toContain("+83");
  expect(lencana(U(1))?.textContent).toContain("lebih");
  expect(lencana(U(1))?.getAttribute("data-arah")).toBe("lebih");
  expect(sel(U(1), "nilai-hpp")).toContain("+Rp 506.300"); // 83 x 6100
  expect(sel(U(1), "nilai-jual")).toContain("+Rp 788.500"); // 83 x 9500
  expect(host.textContent).not.toContain("NaN");
  expect(total("plus")).toContain("1 barang");
  expect(total("plus")).toContain("+83");
  // kurang: tanda minus, merah, kata 'kurang'; total minus terpisah dari plus
  await ketik(U(2), "6");
  expect(lencana(U(2))?.textContent).toContain("−4");
  expect(lencana(U(2))?.textContent).toContain("kurang");
  expect((lencana(U(2)) as HTMLElement).style.color).toBe("rgb(185, 28, 28)");
  expect(total("minus")).toContain("1 barang");
  expect(total("minus")).toContain("−4");
  expect(total("minus")).toContain("Rp 400");
  expect(total("plus")).toContain("Rp 506.300");
  expect(total("neto")).toContain("2 dihitung");
});

it("PERINGATAN posting ditolak (review #665 M1): barang dihitung dengan saldo stok tak sama dengan lapisan -> bermasalah, banner, hitungan tetap tampil; peringatan SO (gudang nonaktif / hasil lama) tampil merah", async () => {
  const d = data([brg(1, { stok: 10, tak_konsisten: true }), brg(2, { stok: 5, harga_jual: 800, sur: 50, lap: [[5, 50]], nilai_lapisan: 250 })]);
  d.peringatan = ["Gudang SO ini tidak aktif (posting menolak)", "SO ini sudah punya hasil/posting parsial lama (posting menolak; rekonsiliasi hasil asal)"];
  await render({ langsungAwal: d, rows: rows.slice(0, 2), terkunci: {} });
  expect(host.querySelector("[data-peringatan-so]")?.textContent).toContain("Posting SO ini akan ditolak: Gudang SO ini tidak aktif");
  expect(host.querySelector("[data-peringatan-so]")?.textContent).toContain("hasil/posting parsial lama");
  expect(host.querySelector(`[data-baris="${U(1)}"]`)?.getAttribute("data-bermasalah")).toBeNull(); // belum dihitung: belum bermasalah
  await ketik(U(1), "7");
  expect(host.querySelector(`[data-baris="${U(1)}"]`)?.getAttribute("data-bermasalah")).toBe("ya");
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-masalah]`)?.textContent).toContain("Saldo stok tidak sama dengan jumlah lapisan");
  expect(host.querySelector("[data-bermasalah-banner]")?.textContent).toContain("1 dengan saldo stok tidak sama dengan jumlah lapisan");
  expect(lencana(U(1))?.textContent).toContain("kurang"); // selisih tetap dihitung
  await ketik(U(2), "5");
  expect(host.querySelector("[data-bermasalah-banner]")?.textContent).toContain("1 barang bermasalah");
});

it("tanpa peringatan dan tanpa tak_konsisten: tidak ada banner peringatan; titik sambung infoBarang menampilkan keterangan per barang (tabel dan kartu)", async () => {
  await render({ langsungAwal: dasar(), infoBarang: (id: string, terkunci: boolean) => (terkunci ? <div data-info-uji>{`info ${id.slice(-1)}`}</div> : null) });
  expect(host.querySelector("[data-peringatan-so]")).toBeNull();
  expect(host.querySelector(`[data-baris="${U(5)}"] [data-info-uji]`)?.textContent).toBe("info 5");
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-info-uji]`)).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  matchMedia(true);
  await render({ langsungAwal: dasar(), infoBarang: (id: string, terkunci: boolean) => (terkunci ? <div data-info-uji>{`info ${id.slice(-1)}`}</div> : null) });
  expect(host.querySelector(`[data-kartu="${U(5)}"] [data-info-uji]`)?.textContent).toBe("info 5");
});
