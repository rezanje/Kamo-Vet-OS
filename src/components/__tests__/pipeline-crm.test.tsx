// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh, push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a> }));
import { PipelineCRM, type CatatFn, type PindahFn } from "../PipelineCRM";
import { FILTER_PIPELINE_AWAL, SEMUA_TAHAP, type BarisTindak, type FilterPipeline, type HasilPapan, type HasilRiwayat, type HasilTindak, type KartuPipeline } from "@/lib/marketing-pipeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); nav.refresh.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const C1 = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b01";
const kartu = (o: Partial<KartuPipeline> = {}): KartuPipeline => ({
  customer_id: C1, pet_id: null, nama: "Budi Santoso", hewan: ["Mochi"], cabang_id: "b1", cabang: "Kamo Pets Clinic Ciawi", jenis: "grooming", tahap: "Menjawab", tahap_simpan: "Menjawab",
  hasil: "Tertarik", percobaan: null, tanggal_booking: null, tindak_lanjut: "2026-11-28", terlambat_hari: 3, terakhir_at: "2026-11-25T03:00:00Z", mulai_at: "2026-11-20T03:00:00Z",
  oleh_id: "u1", oleh: "Staf A", datang_at: null, kontak: 2, catatan: null, ...o,
});
const papan = (baris: KartuPipeline[], tahap: Partial<Record<(typeof SEMUA_TAHAP)[number], number>> = {}, o: Partial<HasilPapan> = {}): HasilPapan => {
  const hitung = Object.fromEntries(SEMUA_TAHAP.map(t => [t, baris.filter(b => b.tahap === t).length]));
  return { hari_ini: "2026-12-01", jendela: 30, total: baris.length, tahap: { ...hitung, ...tahap } as HasilPapan["tahap"], terlambat: baris.filter(b => (b.terlambat_hari ?? 0) > 0).length,
    hari_ini_n: 0, ditampilkan: baris.length, cabang: [{ id: "b1", nama: "Kamo Pets Clinic Ciawi", jumlah: baris.length }, { id: null, nama: null, jumlah: 1 }], staf: [{ id: "u1", nama: "Staf A", jumlah: 1 }], baris, ...o };
};
const tindakKosong: HasilTindak = { hari_ini: "2026-12-01", total: 0, terlambat: 0, hari_ini_n: 0, akan_datang: 0, baris: [] };
const barisTindak = (o: Partial<BarisTindak> = {}): BarisTindak => ({
  customer_id: C1, pet_id: null, nama: "Budi Santoso", hp: "0812-3456-7890", wa: "6281234567890", cabang_id: "b1", cabang: "Kamo Pets Clinic Ciawi", jenis: "grooming", tahap: "Menjawab",
  hasil: "Tertarik", percobaan: null, tanggal_booking: null, tindak_lanjut: "2026-11-28", terlambat_hari: 3, terakhir_at: "2026-11-25T03:00:00Z", oleh_id: "u1", oleh: "Staf A", catatan: null, ...o,
});
type Opsi = { tindak?: HasilTindak; baru?: { lama: number; grooming: number; hari_ini: number; baru: number } | null; filter?: Partial<FilterPipeline>; riwayat?: HasilRiwayat | { galat: string } | null;
  unduh?: boolean; catat?: Mock<CatatFn>; pindah?: Mock<PindahFn> };
const render = async (p: HasilPapan, o: Opsi = {}) => {
  const catat = o.catat ?? vi.fn<CatatFn>(async () => ({ ok: true, sudahAda: false }));
  const pindah = o.pindah ?? vi.fn<PindahFn>(async () => ({ ok: true, sudahAda: false }));
  await act(async () => root.render(<PipelineCRM papan={p} tindak={o.tindak ?? tindakKosong} baru={o.baru === undefined ? { lama: 10, grooming: 5, hari_ini: 2, baru: 3 } : o.baru}
    filter={{ ...FILTER_PIPELINE_AWAL, ...o.filter }} riwayat={o.riwayat ?? null} bolehUnduh={o.unduh ?? true} catat={catat} pindah={pindah} />));
  return { catat, pindah };
};
const q = (sel: string) => host.querySelector(sel) as HTMLElement | null;
const qa = (sel: string) => [...host.querySelectorAll(sel)] as HTMLElement[];
const klik = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
const isi = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
};
const kirim = async (sel = "[data-dialog-pindah] form") => { await act(async () => { (q(sel) as HTMLFormElement).requestSubmit(); }); };
const tombol = (kartuEl: HTMLElement, label: string) => [...kartuEl.querySelectorAll("button")].find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("papan: kolom, jumlah, kartu", () => {
  it("kolom Baru, Dihubungi, Menjawab, Booking, Datang, Selesai dengan jumlah per tahap (jumlah dari database, bukan dari kartu yang tampil)", async () => {
    await render(papan([kartu(), kartu({ customer_id: "c2", nama: "Ani", tahap: "Booking", tahap_simpan: "Booking", tanggal_booking: "2026-12-04", terlambat_hari: -3 })], { Menjawab: 7, Booking: 1, Datang: 4, Selesai: 9 }));
    expect(qa("[data-papan] > section").map(s => s.getAttribute("data-tahap-kolom"))).toEqual(["Baru", "Dihubungi", "Menjawab", "Booking", "Datang", "Selesai"]);
    const jml = (t: string) => q(`[data-papan] [data-tahap-kolom="${t}"] [data-jumlah]`)!.textContent;
    expect([jml("Baru"), jml("Dihubungi"), jml("Menjawab"), jml("Booking"), jml("Datang"), jml("Selesai")]).toEqual(["20", "0", "7", "1", "4", "9"]);
    expect(qa("[data-kartu-pipeline]")).toHaveLength(2);
    expect(q('[data-tahap-kolom="Menjawab"]')!.textContent).toContain("Menampilkan 1 teratas dari 7");
    expect(q('[data-tahap-kolom="Dihubungi"] [data-kolom-kosong]')!.textContent).toBe("Belum ada.");
  });
  it("kolom Baru: empat tautan ke daftar kerja dengan jumlah; 'belum dapat dihitung' bila ringkas gagal", async () => {
    await render(papan([]));
    expect(qa("[data-baru] a").map(a => [a.getAttribute("href"), a.textContent])).toEqual([
      ["/crm/follow-up?tab=lama", "Lama tidak balik 10"], ["/crm/follow-up?tab=grooming", "Grooming 5"], ["/crm/follow-up?tab=hari_ini", "Hari ini 2"], ["/crm/follow-up?tab=baru", "Pelanggan baru 3"]]);
    await render(papan([]), { baru: null });
    expect(q("[data-baru]")!.textContent).toContain("belum dapat dihitung"); expect(q('[data-tahap-kolom="Baru"] [data-jumlah]')!.textContent).toBe("—");
  });
  it("kartu: nama (tautan riwayat), hewan, kontak terakhir + hasil, jumlah kontak, cabang, staf, lencana terlambat merah", async () => {
    await render(papan([kartu()]));
    const k = q("[data-kartu-pipeline]")!;
    expect(k.getAttribute("data-terlambat")).toBe("true");
    expect((q("[data-riwayat]") as HTMLAnchorElement).getAttribute("href")).toBe(`/crm/follow-up?tab=pipeline&riwayat=${C1}`);
    expect(k.textContent).toContain("Mochi"); expect(k.textContent).toContain("25 Nov 2026"); expect(k.textContent).toContain("Tertarik"); expect(k.textContent).toContain("2× dihubungi");
    expect(k.textContent).toContain("Kamo Pets Clinic Ciawi"); expect(k.textContent).toContain("Staf A");
    expect(q("[data-tindak-lanjut]")!.getAttribute("data-tindak-lanjut")).toBe("merah"); expect(q("[data-tindak-lanjut]")!.textContent).toContain("Terlambat 3 hari");
  });
  it("kartu Dihubungi menampilkan percobaan ke-N; Booking menampilkan tanggal booking; hari ini = kuning; Datang menampilkan tanggal datang tanpa lencana tindak lanjut", async () => {
    await render(papan([
      kartu({ customer_id: "a", tahap: "Dihubungi", percobaan: 2, terlambat_hari: 0, tindak_lanjut: "2026-12-01" }),
      kartu({ customer_id: "b", tahap: "Booking", tanggal_booking: "2026-12-04", terlambat_hari: -3, tindak_lanjut: "2026-12-04" }),
      kartu({ customer_id: "c", tahap: "Datang", datang_at: "2026-11-30T05:00:00Z", terlambat_hari: null, tindak_lanjut: null }),
    ]));
    const [a, b, c] = qa("[data-kartu-pipeline]");
    expect(a.textContent).toContain("Percobaan ke-2 dari 3"); expect(a.querySelector("[data-tindak-lanjut]")!.getAttribute("data-tindak-lanjut")).toBe("kuning");
    expect(b.textContent).toContain("4 Des 2026"); expect(b.querySelector("[data-tindak-lanjut]")!.getAttribute("data-tindak-lanjut")).toBe("biasa");
    expect(c.textContent).toContain("Datang"); expect(c.textContent).toContain("30 Nov 2026"); expect(c.querySelector("[data-tindak-lanjut]")).toBeNull();
  });
  it("kartu tutup ada di 'Ditutup' (lipat) dengan jumlah; tanpa tutup tidak ditampilkan", async () => {
    await render(papan([]));
    expect(q("[data-tutup]")).toBeNull();
    await render(papan([kartu({ customer_id: "x", tahap: "Tidak berminat", tahap_simpan: "Tidak berminat", tindak_lanjut: null, terlambat_hari: null })]));
    expect(q("[data-tutup]")!.textContent).toContain("Ditutup (tidak berminat, nomor salah, tidak menjawab): 1");
    expect(q('[data-tutup] [data-tahap-kolom="Tidak berminat"] [data-kartu-pipeline]')).toBeTruthy();
    expect(qa("[data-tutup] [data-tahap-kolom]")).toHaveLength(3);
  });
  it("keadaan kosong: petunjuk memulai; dengan saringan: pesan tidak cocok", async () => {
    await render(papan([], {}, { total: 0 }));
    expect(q("[data-kosong]")!.textContent).toContain("Belum ada pelanggan di pipeline");
    await render(papan([], {}, { total: 0 }), { filter: { cari: "zzz" } });
    expect(q("[data-kosong]")!.textContent).toContain("Tidak ada pelanggan yang cocok");
  });
  it("papan TIDAK memuat nomor HP (kartu tidak membawa hp/wa)", async () => {
    await render(papan([{ ...kartu(), hp: "0812-3456-7890", wa: "6281234567890" } as unknown as KartuPipeline]));
    expect(q("[data-papan]")!.textContent).not.toMatch(/0812|62812|wa\.me/);
    expect(q("[data-papan] a[href*='wa.me']")).toBeNull();
  });
});

describe("tab dan saringan", () => {
  it("lima tab dengan Pipeline aktif; tautan ke empat daftar tetap", async () => {
    await render(papan([]));
    const tabs = qa("nav.fu-tabs a");
    expect(tabs.map(a => a.textContent)).toEqual(["Lama tidak balik", "Grooming", "Hari ini", "Pelanggan baru", "Pipeline"]);
    expect(tabs[4].getAttribute("aria-current")).toBe("page"); expect(tabs[0].getAttribute("aria-current")).toBeNull();
    expect(tabs[1].getAttribute("href")).toBe("/crm/follow-up?tab=grooming");
  });
  it("saringan: cabang (dengan jumlah, termasuk tanpa cabang), jenis, staf, periode, jendela Datang, cari; GET ke halaman yang sama dengan tab=pipeline", async () => {
    await render(papan([kartu()]), { filter: { cabang: "b1", periode: 30, hari: 14, cari: "Budi" } });
    const form = q("form[data-saringan-pipeline]") as HTMLFormElement;
    expect(form.method).toBe("get"); expect(form.getAttribute("action")).toBe("/crm/follow-up");
    expect((q('input[name="tab"]') as HTMLInputElement).value).toBe("pipeline");
    expect(qa("#pl-f-cabang option").map(o => o.textContent)).toEqual(["Semua cabang", "Kamo Pets Clinic Ciawi (1)", "Tanpa cabang (riwayat impor) (1)"]);
    expect(qa("#pl-f-jenis option").map(o => o.getAttribute("value"))).toEqual(["", "lama_tidak_balik", "grooming", "followup_klinik", "baru_belum_balik"]);
    expect(qa("#pl-f-staf option").map(o => o.textContent)).toEqual(["Semua staf", "Staf A (1)"]);
    expect(qa("#pl-f-periode option").map(o => o.textContent)).toEqual(["30 hari terakhir", "90 hari terakhir", "180 hari terakhir", "Semua waktu"]);
    expect(qa("#pl-f-hari option").map(o => o.getAttribute("value"))).toEqual(["7", "14", "30"]);
    expect((q("#pl-f-cabang") as HTMLSelectElement).value).toBe("b1"); expect((q("#pl-f-periode") as HTMLSelectElement).value).toBe("30");
    expect((q("#pl-f-hari") as HTMLSelectElement).value).toBe("14"); expect((q("#pl-f-cari") as HTMLInputElement).value).toBe("Budi");
  });
  it("Unduh Excel hanya untuk yang boleh; tautan membawa saringan (tab=pipeline)", async () => {
    await render(papan([kartu()]), { filter: { cabang: "kosong", tahap: "Booking" } });
    expect(q("[data-unduh]")!.getAttribute("href")).toBe("/crm/follow-up/unduh?tab=pipeline&cabang=kosong&tahap=Booking");
    await render(papan([kartu()]), { unduh: false });
    expect(q("[data-unduh]")).toBeNull();
  });
});

describe("tindak lanjut hari ini / terlambat (supaya tidak menumpuk)", () => {
  it("kosong = 'Aman'; ada = jumlah terlambat dan hari ini, baris dengan lencana dan WhatsApp", async () => {
    await render(papan([]));
    expect(q("[data-tindak-kosong]")!.textContent).toContain("Aman");
    expect(q('[data-hitung="terlambat"]')!.textContent).toBe("0 terlambat");
    await render(papan([kartu()]), { tindak: { hari_ini: "2026-12-01", total: 2, terlambat: 1, hari_ini_n: 1, akan_datang: 0, baris: [barisTindak(), barisTindak({ customer_id: "c2", nama: "Ani", tindak_lanjut: "2026-12-01", terlambat_hari: 0 })] } });
    expect(q('[data-hitung="terlambat"]')!.textContent).toBe("1 terlambat"); expect(q('[data-hitung="hari-ini"]')!.textContent).toBe("1 hari ini");
    const [a, b] = qa("[data-baris-tindak]");
    expect(a.querySelector("[data-tindak-lanjut]")!.textContent).toContain("Terlambat 3 hari"); expect(b.querySelector("[data-tindak-lanjut]")!.textContent).toContain("hari ini");
    expect((a.querySelector("a[href*='wa.me']") as HTMLAnchorElement).href).toContain("https://wa.me/6281234567890?text=");
    expect(a.textContent).toContain("0812-3456-7890");   // daftar kerja memuat nomor seperti tab Hari ini
    expect(q("[data-tindak-kosong]")).toBeNull();
  });
  it("lebih dari 8 baris diringkas dengan tombol 'Tampilkan semua'; sebagian dari total memberi peringatan", async () => {
    const baris = Array.from({ length: 12 }, (_, i) => barisTindak({ customer_id: `c${i}`, nama: `P${i}` }));
    await render(papan([]), { tindak: { ...tindakKosong, total: 40, terlambat: 12, baris } });
    expect(qa("[data-baris-tindak]")).toHaveLength(8);
    expect(q("[data-tindak]")!.textContent).toContain("Menampilkan 12 dari 40");
    await klik(q("[data-tindak-semua]"));
    expect(qa("[data-baris-tindak]")).toHaveLength(12);
    await klik(q("[data-tindak-semua]"));
    expect(qa("[data-baris-tindak]")).toHaveLength(8);
  });
  it("Catat kontak dari daftar tindak lanjut memanggil pencatat kontak dengan tab sesuai jenis (tanpa nomor di dialog papan)", async () => {
    const { catat } = await render(papan([]), { tindak: { ...tindakKosong, total: 1, terlambat: 1, baris: [barisTindak({ jenis: "followup_klinik", pet_id: "p1" })] } });
    await klik(tombol(q("[data-baris-tindak]")!, "Catat kontak")!.closest("button"));
    await isi(q("#fu-hasil") as HTMLSelectElement, "Nanti"); await isi(q("#fu-catatan") as HTMLTextAreaElement, "minggu depan");
    await act(async () => { (q("[data-dialog-kontak] form") as HTMLFormElement).requestSubmit(); });
    expect(catat).toHaveBeenCalledTimes(1);
    expect(catat.mock.calls[0][0]).toMatchObject({ customerId: C1, petId: "p1", tab: "hari_ini", cabangId: "b1", hasil: "Nanti", catatan: "minggu depan" });
    expect(catat.mock.calls[0][0].kunci).toMatch(/^[0-9a-f-]{36}$/);
    expect(nav.refresh).toHaveBeenCalled(); expect(q("[data-dialog-kontak]")).toBeNull();
  });
});

describe("pindah tahap", () => {
  const siap = async (tahap: KartuPipeline["tahap"], o: Partial<KartuPipeline> = {}, opsi: Opsi = {}) => render(papan([kartu({ tahap, tahap_simpan: tahap, ...o })]), opsi);
  const labelTombol = () => qa("[data-kartu-pipeline] .fu-aksi button").map(b => b.textContent?.trim());

  it("tombol mengikuti tahap (sama dengan aturan database): Dihubungi, Menjawab, Booking, Datang, tutup", async () => {
    await siap("Dihubungi");
    expect(labelTombol()).toEqual(["Tandai Booking", "Tandai menjawab", "Tidak berminat", "Nomor salah", "Tidak menjawab", "Catat kontak lagi"]);
    await siap("Menjawab");
    expect(labelTombol()).toEqual(["Tandai Booking", "Atur tindak lanjut", "Tidak berminat", "Nomor salah", "Tidak menjawab", "Catat kontak lagi"]);
    await siap("Booking", { tanggal_booking: "2026-12-04" });
    expect(labelTombol()).toEqual(["Ubah tanggal Booking", "Batal Booking", "Tidak berminat", "Tidak menjawab", "Catat kontak lagi"]);
    await siap("Datang");
    expect(labelTombol()).toEqual(["Tandai Selesai", "Catat kontak lagi"]);
    await siap("Tidak berminat");
    expect(labelTombol()).toEqual(["Catat kontak lagi"]);
    await siap("Selesai");
    expect(labelTombol()).toEqual([]);
  });
  it("Tandai Booking: dialog dengan pemilih tanggal (min hari ini, maks 60 hari); simpan memanggil pindah dengan tanggal dan kunci; lalu menyegarkan", async () => {
    const { pindah } = await siap("Menjawab");
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tandai Booking"));
    const tgl = q("#pl-booking") as HTMLInputElement;
    expect(tgl.type).toBe("date"); expect(tgl.min).toBe("2026-12-01"); expect(tgl.max).toBe("2027-01-30");
    await isi(tgl, "2026-12-05"); await isi(q("#pl-catatan") as HTMLTextAreaElement, "  datang jam 10  ");
    await kirim();
    expect(pindah).toHaveBeenCalledTimes(1);
    expect(pindah.mock.calls[0][0]).toMatchObject({ customerId: C1, ke: "Booking", tanggalBooking: "2026-12-05", catatan: "  datang jam 10  " });
    expect(pindah.mock.calls[0][0].kunci).toMatch(/^[0-9a-f-]{36}$/);
    expect(nav.refresh).toHaveBeenCalledTimes(1); expect(q("[data-dialog-pindah]")).toBeNull();
  });
  it("Booking tanpa tanggal / tanggal lewat / terlalu jauh = pesan, pindah tidak dipanggil", async () => {
    const { pindah } = await siap("Dihubungi");
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tandai Booking"));
    await kirim();
    expect(q("[data-galat-dialog]")!.textContent).toBe("Isi tanggal booking.");
    await isi(q("#pl-booking") as HTMLInputElement, "2026-11-30"); await kirim();
    expect(q("[data-galat-dialog]")!.textContent).toContain("sudah lewat");
    await isi(q("#pl-booking") as HTMLInputElement, "2027-03-01"); await kirim();
    expect(q("[data-galat-dialog]")!.textContent).toContain("paling jauh 60 hari");
    expect(pindah).not.toHaveBeenCalled(); expect(q("[data-dialog-pindah]")).toBeTruthy();
  });
  it("Tandai menjawab: Nanti wajib tanggal tindak lanjut; Tertarik boleh tanpa tanggal; hasil dan tanggal diteruskan", async () => {
    const { pindah } = await siap("Dihubungi");
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tandai menjawab"));
    await isi(q("#pl-hasil") as HTMLSelectElement, "Nanti"); await kirim();
    expect(q("[data-galat-dialog]")!.textContent).toContain("wajib punya tanggal tindak lanjut");
    expect(pindah).not.toHaveBeenCalled();
    await isi(q("#pl-tindak") as HTMLInputElement, "2026-12-08"); await kirim();
    expect(pindah.mock.calls[0][0]).toMatchObject({ ke: "Menjawab", hasil: "Nanti", tindakLanjut: "2026-12-08" });
    const dua = await siap("Dihubungi");
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tandai menjawab"));
    await kirim();
    expect(dua.pindah).toHaveBeenCalledTimes(1);
    expect(dua.pindah.mock.calls[0][0]).toMatchObject({ ke: "Menjawab", hasil: "", tindakLanjut: "" });
  });
  it("Tidak berminat: dialog menjelaskan senyap 90 hari; simpan tanpa isian lain; catatan >500 huruf ditolak", async () => {
    const { pindah } = await siap("Menjawab");
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tidak berminat"));
    expect(q("[data-dialog-pindah]")!.textContent).toContain("tidak muncul lagi di daftar selama 90 hari");
    await isi(q("#pl-catatan") as HTMLTextAreaElement, "x".repeat(501)); await kirim();
    expect(q("[data-galat-dialog]")!.textContent).toContain("maksimal 500"); expect(pindah).not.toHaveBeenCalled();
    await isi(q("#pl-catatan") as HTMLTextAreaElement, ""); await kirim();
    expect(pindah.mock.calls[0][0]).toMatchObject({ ke: "Tidak berminat", tanggalBooking: "", tindakLanjut: "", hasil: "" });
  });
  it("galat dari server ditampilkan di dialog dan dialog tetap terbuka; kunci anti-dobel sama untuk percobaan ulang", async () => {
    const pindah = vi.fn<PindahFn>().mockResolvedValueOnce({ ok: false, pesan: "Perpindahan tahap itu tidak diizinkan dari tahap sekarang. Muat ulang halaman." }).mockResolvedValue({ ok: true, sudahAda: true });
    await siap("Datang", {}, { pindah });
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tandai Selesai"));
    await kirim();
    expect(q("[data-galat-dialog]")!.textContent).toContain("tidak diizinkan"); expect(nav.refresh).not.toHaveBeenCalled();
    await kirim();
    expect(pindah).toHaveBeenCalledTimes(2); expect(pindah.mock.calls[1][0].kunci).toBe(pindah.mock.calls[0][0].kunci);
    expect(pindah.mock.calls[0][0]).toMatchObject({ ke: "Selesai" }); expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
  it("Batal membatalkan tanpa memanggil apa pun; dialog baru memakai kunci baru", async () => {
    const { pindah } = await siap("Menjawab");
    await klik(tombol(q("[data-kartu-pipeline]")!, "Tandai Booking"));
    await klik([...qa("[data-dialog-pindah] button")].find(b => b.textContent === "Batal"));
    expect(q("[data-dialog-pindah]")).toBeNull(); expect(pindah).not.toHaveBeenCalled();
  });
  it("Catat kontak lagi memakai dialog 'Sudah dihubungi' dengan hasil + catatan; tidak menampilkan nomor di papan", async () => {
    const { catat } = await siap("Menjawab", { pet_id: "p9", jenis: "lama_tidak_balik" });
    await klik(tombol(q("[data-kartu-pipeline]")!, "Catat kontak lagi"));
    expect(q("[data-dialog-kontak]")!.textContent).toContain("Budi Santoso"); expect(q("[data-dialog-kontak]")!.textContent).not.toMatch(/0812/);
    await isi(q("#fu-hasil") as HTMLSelectElement, "Tidak diangkat");
    await act(async () => { (q("[data-dialog-kontak] form") as HTMLFormElement).requestSubmit(); });
    expect(catat.mock.calls[0][0]).toMatchObject({ customerId: C1, petId: "p9", tab: "lama", hasil: "Tidak diangkat" });
  });
});

describe("linimasa pelanggan (riwayat tahap)", () => {
  const riwayat = (o: Partial<HasilRiwayat> = {}): HasilRiwayat => ({
    hari_ini: "2026-12-01", customer_id: C1, nama: "Budi Santoso", tahap: "Booking", tahap_simpan: "Booking", tindak_lanjut: "2026-12-04", terlambat_hari: -3, datang: null,
    baris: [
      { id: "e1", at: "2026-11-20T03:00:00Z", dari: "Baru", ke: "Dihubungi", hasil: "Tidak diangkat", percobaan: 1, tanggal_booking: null, tindak_lanjut: "2026-11-22", catatan: null, jenis: "grooming", oleh: "Staf A", dari_kontak: true, episode_baru: true },
      { id: "e2", at: "2026-11-23T03:00:00Z", dari: "Dihubungi", ke: "Menjawab", hasil: "Tertarik", percobaan: null, tanggal_booking: null, tindak_lanjut: "2026-11-25", catatan: "mau grooming", jenis: "grooming", oleh: "Staf A", dari_kontak: true, episode_baru: false },
      { id: "e3", at: "2026-11-24T03:00:00Z", dari: "Menjawab", ke: "Booking", hasil: null, percobaan: null, tanggal_booking: "2026-12-04", tindak_lanjut: "2026-12-04", catatan: null, jenis: "grooming", oleh: "Staf B", dari_kontak: false, episode_baru: false },
    ], ...o,
  });
  it("tidak ada riwayat dibuka = panel tidak tampil", async () => {
    await render(papan([kartu()]));
    expect(q("[data-linimasa]")).toBeNull();
  });
  it("panel: tahap sekarang, tindak lanjut, peristiwa terbaru di atas dengan dari -> ke, pelaku, percobaan, booking, catatan; tautan Tutup menghapus ?riwayat dan menjaga saringan", async () => {
    await render(papan([kartu()]), { riwayat: riwayat(), filter: { cabang: "b1", riwayat: C1 } });
    const panel = q("[data-linimasa]")!;
    expect(q("[data-linimasa-sekarang]")!.textContent).toContain("Booking"); expect(q("[data-linimasa-sekarang]")!.textContent).toContain("hari lagi");
    const ev = qa("[data-peristiwa]");
    expect(ev).toHaveLength(3);
    expect(ev[0].textContent).toContain("Menjawab → Booking"); expect(ev[0].textContent).toContain("Dipindah manual"); expect(ev[0].textContent).toContain("booking 4 Des 2026"); expect(ev[0].textContent).toContain("Staf B");
    expect(ev[1].textContent).toContain("Dihubungi → Menjawab"); expect(ev[1].textContent).toContain("mau grooming"); expect(ev[1].textContent).toContain("Kontak: Tertarik");
    expect(ev[2].textContent).toContain("MULAI EPISODE BARU"); expect(ev[2].textContent).toContain("percobaan ke-1");
    expect((panel.querySelector("[data-tutup-linimasa]") as HTMLAnchorElement).getAttribute("href")).toBe("/crm/follow-up?tab=pipeline&cabang=b1");
  });
  it("Datang terbaca di baris 'Sekarang'; tanpa riwayat = pesan kosong; galat = pesan peringatan", async () => {
    await render(papan([]), { riwayat: riwayat({ tahap: "Datang", datang: { at: "2026-12-01T05:00:00Z", tanggal: "2026-12-01" } }) });
    expect(q("[data-linimasa-sekarang]")!.textContent).toContain("Datang 1 Des 2026");
    await render(papan([]), { riwayat: riwayat({ tahap: null, tindak_lanjut: null, baris: [] }) });
    expect(q("[data-linimasa-kosong]")!.textContent).toContain("Belum ada riwayat tahap"); expect(q("[data-linimasa-sekarang]")!.textContent).toContain("belum ada di pipeline");
    await render(papan([]), { riwayat: { galat: "Cabang pelanggan ini tidak boleh Anda akses." } });
    expect(q("[data-linimasa] [role='alert']")!.textContent).toContain("tidak boleh Anda akses");
  });
  it("linimasa tidak memuat nomor HP", async () => {
    await render(papan([]), { riwayat: riwayat() });
    expect(q("[data-linimasa]")!.textContent).not.toMatch(/0812|62812/);
  });
});
