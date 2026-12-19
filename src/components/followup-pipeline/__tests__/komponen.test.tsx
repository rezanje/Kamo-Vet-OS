// @vitest-environment jsdom
// Komponen Pipeline Follow-up: Hubungi nonaktif, jalur manual, Enter tidak pernah menyimpan, hak penyuntingan naskah.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { KartuAksi } from "../KartuAksi";
import { TemplateEditor } from "../TemplateEditor";
import { DaftarPanel } from "../DaftarPanel";
import { PengaturanPanel } from "../PengaturanPanel";
import { IzinPanel } from "../IzinPanel";
import type { Kartu, BarisKerja } from "@/lib/followup-pipeline";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); refresh.mockClear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const render = async (el: React.ReactElement) => { await act(async () => root.render(el)); };
const klik = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); };
const isi = async (el: HTMLElement, v: string) => { await act(async () => { const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); }); };
const enter = (el: Element) => { const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };
const tombol = (t: string) => [...host.querySelectorAll("button, a")].find((b) => b.textContent?.includes(t)) as HTMLElement | undefined;

const kartu = (o: Partial<Kartu> = {}): Kartu => ({
  id: "11111111-1111-4111-8111-111111111111", customer_id: "c1", nama: "Rina Sari", hp: "••••0005", nomor_penuh: "081200000005", nomor_wa: "6281200000005", nomor_penuh_boleh: true, hewan: "Doby", segmen: "G5a", segmen_nama: "Grooming telat",
  perkiraan: false, alasan: { n_hari: 41 }, cabang_id: "b1", cabang: "Kamo Pets Clinic Ciawi", alamat: "Jl. Contoh 1", telepon_cabang: "0251-1", status: "Ditugaskan", is_kontrol: false, ditugaskan_ke: "u1", milik_saya: true,
  jatuh_tempo: "2026-12-14", jumlah_kontak: 0, jumlah_tidak_dibalas: 0, kontak_terakhir_at: null, janji_tanggal: null, izin: "belum_ada", naskah: "Halo Kak Rina Sari, kami dari Kamo Pets Clinic Ciawi. Balas STOP bila tidak ingin menerima pesan.",
  template_kode: "G5a", naskah_catatan: null, siap: { boleh: true }, api_wa_aktif: false, riwayat: [], ...o,
});
const ok = { ok: true as const, data: { status: "Dihubungi" } };

describe("KartuAksi", () => {
  const catatAksi = vi.fn(async () => ({ ok: true as const, data: {} }));
  const catatKontak = vi.fn(async () => ok);
  const ambil = vi.fn(async () => ({ ok: true as const, data: {} }));
  beforeEach(() => { catatAksi.mockClear(); catatKontak.mockClear(); ambil.mockClear(); });

  it("Hubungi ada tetapi NONAKTIF dengan label 'Pengiriman WhatsApp belum aktif'; tidak ada <form>", async () => {
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    const h = host.querySelector<HTMLButtonElement>("button[data-hubungi]")!;
    expect(h.disabled).toBe(true); expect(h.getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector("[data-hubungi-label]")!.textContent).toBe("Pengiriman WhatsApp belum aktif");
    await klik(h); expect(catatKontak).not.toHaveBeenCalled(); expect(catatAksi).not.toHaveBeenCalled();
    expect(host.querySelector("form")).toBeNull();
  });
  it("Buka WhatsApp: tautan wa.me dengan naskah terisi, buka tab baru aman; menekannya tercatat sebagai jejak", async () => {
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    const a = host.querySelector<HTMLAnchorElement>("a[href^='https://wa.me/']")!;
    expect(a.getAttribute("href")).toBe("https://wa.me/6281200000005?text=" + encodeURIComponent(kartu().naskah!));
    expect(a.target).toBe("_blank"); expect(a.rel).toContain("noopener");
    a.addEventListener("click", (e) => e.preventDefault());
    await klik(a); expect(catatAksi).toHaveBeenCalledWith({ kasus: kartu().id, aksi: "buka_wa" });
  });
  it("tanpa nomor lengkap (bukan petugas penugasan): Buka WhatsApp dan Salin naskah mati, nomor tersamar", async () => {
    await render(<KartuAksi kartu={kartu({ nomor_penuh_boleh: false, nomor_penuh: null, nomor_wa: null, milik_saya: false, ditugaskan_ke: "u2" })} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    expect(host.querySelector("a[href^='https://wa.me/']")).toBeNull();
    expect(tombol("Salin naskah")!.hasAttribute("disabled")).toBe(true);
    expect(host.innerHTML).not.toContain("081200000005");
  });
  it("kontrol atau STOP: tidak ada jalur kirim, ada penjelasan", async () => {
    await render(<KartuAksi kartu={kartu({ izin: "stop", siap: { boleh: false, kode: "FU_STOP", pesan: "STOP" } })} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    expect(host.textContent).toContain("minta STOP"); expect(host.querySelector("a[href^='https://wa.me/']")).toBeNull();
    await render(<KartuAksi kartu={kartu({ is_kontrol: true })} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    expect(host.textContent).toContain("kelompok pembanding"); expect(host.querySelector("a[href^='https://wa.me/']")).toBeNull();
  });
  it("Salin naskah menyalin teks dan mencatat jejak", async () => {
    const tulis = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: tulis }, configurable: true });
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    await klik(tombol("Salin naskah")!);
    expect(tulis).toHaveBeenCalledWith(kartu().naskah); expect(catatAksi).toHaveBeenCalledWith({ kasus: kartu().id, aksi: "salin_naskah" });
  });
  it("Enter di kolom isian TIDAK menyimpan apa pun; hanya tombol Simpan hasil yang menyimpan (satu kali per kunci)", async () => {
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    const sel = host.querySelectorAll("select")[1] as HTMLSelectElement;
    await isi(sel, "terkirim");
    const cat = host.querySelector("textarea")!;
    await isi(cat, "sudah dikirim");
    expect(enter(sel).defaultPrevented).toBe(true);
    expect(catatKontak).not.toHaveBeenCalled();
    await klik(tombol("Simpan hasil")!);
    expect(catatKontak).toHaveBeenCalledTimes(1);
    const arg = (catatKontak.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg).toMatchObject({ kasus: kartu().id, saluran: "manual_wa", hasil: "terkirim", catatan: "sudah dikirim", kodeTemplate: "G5a" });
    expect(String(arg.kunci)).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("janji datang wajib tanggal; galat database ditampilkan apa adanya", async () => {
    catatKontak.mockResolvedValueOnce({ ok: false, pesan: "pelanggan ini baru dihubungi 2 hari lalu" } as never);
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    await isi(host.querySelectorAll("select")[1] as HTMLSelectElement, "janji_datang");
    expect(host.querySelector("input[type=date]")).not.toBeNull();
    await klik(tombol("Simpan hasil")!);
    expect(host.querySelector("[role=alert]")!.textContent).toContain("baru dihubungi 2 hari lalu");
  });
});

describe("KartuAksi: bahasa dan alur Catat hasil", () => {
  const catatAksi = vi.fn(async () => ({ ok: true as const, data: {} }));
  const catatKontak = vi.fn(async (i: Record<string, unknown>): Promise<{ ok: true; data: unknown } | { ok: false; pesan: string; kode?: string }> => { void i; return ok; });
  const ambil = vi.fn(async () => ({ ok: true as const, data: {} }));
  beforeEach(() => { catatAksi.mockClear(); catatKontak.mockReset(); catatKontak.mockResolvedValue(ok); ambil.mockClear(); });
  const pilih = () => host.querySelectorAll("select")[1] as HTMLSelectElement;

  it("baris bantu di bawah 'Hasil' menjelaskan bahwa kontak pertama ikut tercatat, dan terhubung ke pilihan (aria-describedby)", async () => {
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    const bantu = host.querySelector("[data-hasil-bantu]")!;
    expect(bantu.textContent).toBe("Pilih hasil yang terjadi. Kalau pelanggan sudah membalas, pilih tanggapannya; kontak pertama otomatis ikut tercatat.");
    expect(pilih().getAttribute("aria-describedby")).toBe(bantu.id);
    expect(bantu.id).not.toBe("");
    // baris bantu tampil sebelum memilih apa pun dan tidak menggeser pilihan lain
    expect(host.querySelectorAll("select")).toHaveLength(2);
  });
  it("galat dari server tampil sebagai kalimat apa adanya tanpa kode; kodenya ada di title (untuk dukungan), bukan di teks", async () => {
    catatKontak.mockResolvedValueOnce({ ok: false, pesan: "Isi tanggal janji datang (hari ini atau sesudahnya).", kode: "FU_JANJI" });
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    await isi(pilih(), "tertarik");
    await klik(tombol("Simpan hasil")!);
    const a = host.querySelector("[role=alert]")!;
    expect(a.textContent).toBe("Isi tanggal janji datang (hari ini atau sesudahnya).");
    expect(a.textContent).not.toMatch(/FU_/);
    expect(a.getAttribute("title")).toBe("FU_JANJI");
  });
  it("balasan pertama (janji datang): satu tombol, satu panggilan; setelah sukses kunci baru dipakai untuk catatan berikutnya", async () => {
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    await isi(pilih(), "janji_datang");
    await isi(host.querySelector("input[type=date]") as HTMLElement, "2026-12-11");
    await isi(host.querySelector("textarea")!, "ini hanya contoh / sudah saya followup");
    await klik(tombol("Simpan hasil")!);
    expect(catatKontak).toHaveBeenCalledTimes(1);
    expect(catatKontak.mock.calls[0][0]).toMatchObject({ hasil: "janji_datang", janji: "2026-12-11", saluran: "manual_wa" });
    expect(host.querySelector("[role=status]")!.textContent).toContain("Tersimpan");
  });
  it("gagal setengah jalan: isian tetap ada dan Simpan ulang memakai KUNCI YANG SAMA (aman diulang, tanpa kontak ganda)", async () => {
    catatKontak.mockResolvedValueOnce({ ok: false, pesan: "Pesan terkirim sudah tercatat, tetapi balasan pelanggan belum tersimpan. Tekan Simpan hasil sekali lagi.", kode: "08006" });
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    await isi(pilih(), "nanti");
    await isi(host.querySelector("textarea")!, "masih mikir");
    await klik(tombol("Simpan hasil")!);
    expect(host.querySelector("[role=alert]")!.textContent).toContain("sudah tercatat");
    expect(pilih().value).toBe("nanti"); expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("masih mikir");
    await klik(tombol("Simpan hasil")!);
    expect(catatKontak).toHaveBeenCalledTimes(2);
    expect(catatKontak.mock.calls[1][0].kunci).toBe(catatKontak.mock.calls[0][0].kunci);
    expect(host.querySelector("[role=status]")!.textContent).toContain("Tersimpan");
    // sesudah sukses, catatan berikutnya memakai kunci baru
    await isi(pilih(), "tertarik"); await klik(tombol("Simpan hasil")!);
    expect(catatKontak.mock.calls[2][0].kunci).not.toBe(catatKontak.mock.calls[1][0].kunci);
  });
  it("Enter di pilihan Hasil, di tanggal, dan di Lewat apa tidak menyimpan (aturan Enter tidak diubah)", async () => {
    await render(<KartuAksi kartu={kartu()} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} />);
    await isi(pilih(), "janji_datang");
    for (const el of [...host.querySelectorAll("select"), host.querySelector("input[type=date]")!]) expect(enter(el).defaultPrevented).toBe(true);
    expect(catatKontak).not.toHaveBeenCalled();
    expect(host.querySelector("form")).toBeNull();
  });
});

describe("TemplateEditor", () => {
  const templates = [{ kode: "G5a", judul: "Grooming telat", segmen: "G5a", teks: "Halo Kak {nama}, {nama_hewan} sudah waktunya grooming. Balas STOP bila tidak ingin menerima pesan.", catatan: null, aktif: true, versi: 1, diubah_pada: null }];
  const simpan = vi.fn(async () => ({ ok: true as const, data: { versi: 2 } }));
  const pratinjau = vi.fn(async () => ({ ok: true as const, data: { teks: "Halo Kak Wulan Juliana, Doby sudah waktunya grooming. Balas STOP bila tidak ingin menerima pesan.", variabel_asing: [], ada_stop: true, panjang: 90 } }));
  const riwayat = vi.fn(async () => ({ ok: true as const, data: { baris: [{ versi: 1, teks: "x", aktif: true, waktu: "2026-12-09T01:00:00Z", oleh: "Owner" }] } }));
  beforeEach(() => { simpan.mockClear(); pratinjau.mockClear(); });

  it("pemilik naskah: pratinjau data contoh, daftar variabel, simpan dengan versi, riwayat; Enter tidak menyimpan", async () => {
    await render(<TemplateEditor templates={templates} cabang={[]} boleh simpan={simpan} pratinjau={pratinjau} riwayat={riwayat} />);
    expect(host.textContent).toContain("{nama_hewan}"); expect(host.textContent).toContain("{promo}");
    const area = host.querySelector("textarea")!;
    await isi(area, templates[0].teks + " Telepon {telepon}.");
    const sel = host.querySelector("select")!;
    expect(enter(sel).defaultPrevented).toBe(true);
    expect(simpan).not.toHaveBeenCalled();
    await klik(tombol("Pratinjau")!);
    expect(host.querySelector("[data-pratinjau]")!.textContent).toContain("data CONTOH");
    await klik(tombol("Simpan")!);
    expect(simpan).toHaveBeenCalledWith({ kode: "G5a", teks: templates[0].teks + " Telepon {telepon}.", aktif: true });
    expect(host.textContent).toContain("Tersimpan sebagai versi 2");
    await klik(tombol("Riwayat perubahan")!);
    expect(host.querySelector("[data-riwayat]")!.textContent).toContain("v1");
  });
  it("tanpa hak sunting (Admin pusat): hanya lihat, tombol Simpan tidak ada, kolom baca-saja", async () => {
    await render(<TemplateEditor templates={templates} cabang={[]} boleh={false} simpan={simpan} pratinjau={pratinjau} riwayat={riwayat} />);
    expect(host.textContent).toContain("hanya bisa melihat"); expect(tombol("Simpan")).toBeUndefined();
    expect(host.querySelector("textarea")!.readOnly).toBe(true);
  });
  it("baris STOP tidak diwajibkan: tanpa STOP tidak ada peringatan merah, tombol Simpan aktif dan naskah terkirim apa adanya", async () => {
    await render(<TemplateEditor templates={templates} cabang={[]} boleh simpan={simpan} pratinjau={pratinjau} riwayat={riwayat} />);
    const tanpaStop = "Halo Kak {nama}, {nama_hewan} sudah waktunya grooming ya. Mau kami jadwalkan? Telepon {telepon}.";
    await isi(host.querySelector("textarea")!, tanpaStop);
    expect(host.textContent).not.toMatch(/STOP/);
    expect(host.textContent).not.toMatch(/wajib memuat/);
    expect((tombol("Simpan") as HTMLButtonElement).disabled).toBe(false);
    await klik(tombol("Simpan")!);
    expect(simpan).toHaveBeenCalledWith({ kode: "G5a", teks: tanpaStop, aktif: true });
    expect(host.textContent).toContain("Tersimpan sebagai versi 2");
  });
  it("penghitung huruf tetap tampil (0 sampai 1200) dan tidak menyebut STOP, juga untuk naskah yang memuat STOP", async () => {
    await render(<TemplateEditor templates={templates} cabang={[]} boleh simpan={simpan} pratinjau={pratinjau} riwayat={riwayat} />);
    expect(host.textContent).toMatch(new RegExp(`${templates[0].teks.length}/1200 huruf`));
    await isi(host.querySelector("textarea")!, "Halo Kak {nama}, naskah lama masih boleh memuat STOP.");
    expect(host.textContent).toMatch(/\d+\/1200 huruf/);
    expect(host.textContent).not.toMatch(/Baris STOP ada|wajib memuat/);
  });
});

describe("DaftarPanel", () => {
  const b = (o: Partial<BarisKerja> = {}): BarisKerja => ({
    id: "22222222-2222-4222-8222-222222222222", customer_id: "c1", nama: "Rina Sari", hp: "••••0005", hewan: "Doby", segmen: "G5a", segmen_nama: "Grooming telat", tujuan: "grooming", perkiraan: false, alasan: { n_hari: 41 },
    cabang_id: "b1", cabang: "Ciawi", status: "Terdeteksi", status_efektif: "Terdeteksi", ditugaskan_ke: null, ditugaskan_nama: null, milik_saya: false, is_kontrol: false, jatuh_tempo: "2026-12-14", jumlah_kontak: 0, kontak_terakhir_at: null, janji_tanggal: null, izin: "belum_ada", siap: { boleh: true }, ...o,
  });
  const tugaskan = vi.fn(async () => ({ ok: true as const, data: { berhasil: 1, dilewati: 0 } }));
  it("petugas cabang: tanpa kotak centang, nomor tersamar, tombol Buka kartu", async () => {
    await render(<DaftarPanel baris={[b()]} bolehTugaskan={false} petugas={[]} tugaskan={tugaskan} />);
    expect(host.querySelector("input[type=checkbox]")).toBeNull(); expect(host.textContent).toContain("••••0005"); expect(host.textContent).not.toContain("0812");
    expect(host.querySelector<HTMLAnchorElement>("a[href$='/kartu/22222222-2222-4222-8222-222222222222']")).not.toBeNull();
  });
  it("manajer: tugaskan yang dicentang; kasus kontrol tidak bisa dicentang; Enter tidak menjalankan", async () => {
    await render(<DaftarPanel baris={[b(), b({ id: "33333333-3333-4333-8333-333333333333", is_kontrol: true })]} bolehTugaskan petugas={[{ user_id: "44444444-4444-4444-8444-444444444444", nama: "Admin Ciawi", cabang: ["CIAW"] }]} tugaskan={tugaskan} />);
    const cek = host.querySelectorAll<HTMLInputElement>("input[type=checkbox]"); expect(cek).toHaveLength(1);
    await klik(cek[0]);
    await isi(host.querySelector("select")!, "44444444-4444-4444-8444-444444444444");
    expect(enter(host.querySelector("select")!).defaultPrevented).toBe(true); expect(tugaskan).not.toHaveBeenCalled();
    await klik(tombol("Tugaskan yang dicentang")!);
    expect(tugaskan).toHaveBeenCalledWith({ kasus: ["22222222-2222-4222-8222-222222222222"], user: "44444444-4444-4444-8444-444444444444" });
  });
});

describe("PengaturanPanel dan IzinPanel", () => {
  const aksi = { setelan: vi.fn(async () => ({ ok: true as const, data: {} })), petugasAtur: vi.fn(async () => ({ ok: true as const, data: {} })), cabangAtur: vi.fn(async () => ({ ok: true as const, data: {} })), aturanSet: vi.fn(async () => ({ ok: true as const, data: {} })) };
  const aturan = [{ kunci: "vaksin_booster_hari", nilai: null, teks: null, satuan: "hari", catatan: "BELUM DITETAPKAN", ditetapkan: false }];
  it("Owner: nyalakan menu hanya lewat klik; Enter di kolom angka tidak menyimpan; aturan kosong ditandai belum ditetapkan", async () => {
    await render(<PengaturanPanel aktif={false} izinWajib={false} apiWaAktif={false} kontrolPersen={20} owner aturan={aturan} petugas={[]} calon={[]} cabang={[]} {...aksi} />);
    expect(host.textContent).toContain("MATI"); expect(host.textContent).toContain("belum ditetapkan"); expect(host.textContent).toContain("belum aktif");
    const inp = host.querySelector<HTMLInputElement>("input[aria-label=vaksin_booster_hari]")!;
    await isi(inp, "365");
    expect(enter(inp).defaultPrevented).toBe(true); expect(aksi.aturanSet).not.toHaveBeenCalled();
    await klik(tombol("Simpan")!);
    expect(aksi.aturanSet).toHaveBeenCalledWith({ kunci: "vaksin_booster_hari", nilai: 365, teks: null });
    await klik(tombol("Nyalakan menu")!); expect(aksi.setelan).toHaveBeenCalledWith({ aktif: true });
  });
  it("Admin Umum: tidak ada tombol nyalakan menu / ubah aturan", async () => {
    await render(<PengaturanPanel aktif owner={false} izinWajib={false} apiWaAktif={false} kontrolPersen={20} aturan={aturan} petugas={[]} calon={[]} cabang={[]} {...aksi} />);
    expect(tombol("Matikan menu")).toBeUndefined(); expect(tombol("Nyalakan menu")).toBeUndefined();
    expect(host.querySelector<HTMLInputElement>("input[aria-label=vaksin_booster_hari]")!.disabled).toBe(true);
  });
  it("Izin: STOP dicatat lewat tombol; Enter pada kolom cari tidak mencari/menulis", async () => {
    const cari = vi.fn(async () => ({ ok: true as const, data: { baris: [{ id: "55555555-5555-4555-8555-555555555555", nama: "Rina", hp: "••••0005", izin: "belum_ada" }] } }));
    const setIzin = vi.fn(async () => ({ ok: true as const, data: {} }));
    await render(<IzinPanel cari={cari} setIzin={setIzin} bolehIzin />);
    const inp = host.querySelector<HTMLInputElement>("input")!; await isi(inp, "Rina");
    expect(enter(inp).defaultPrevented).toBe(true); expect(cari).not.toHaveBeenCalled();
    await klik(tombol("Cari")!); await klik(tombol("Catat STOP")!);
    expect(setIzin).toHaveBeenCalledWith({ customer: "55555555-5555-4555-8555-555555555555", status: "stop", sumber: "kasir", catatan: "" });
  });
});

describe("DaftarPanel: Tutup kasus", () => {
  const A = "22222222-2222-4222-8222-222222222222", B2 = "33333333-3333-4333-8333-333333333333", KT = "44444444-4444-4444-8444-444444444444";
  const b = (id: string, o: Partial<BarisKerja> = {}): BarisKerja => ({
    id, customer_id: "c" + id.slice(0, 2), nama: "Pelanggan " + id.slice(0, 2), hp: "••••0005", hewan: "Doby", segmen: "G5a", segmen_nama: "Grooming telat", tujuan: "grooming", perkiraan: false, alasan: { n_hari: 41 },
    cabang_id: "b1", cabang: "Ciawi", status: "Terdeteksi", status_efektif: "Terdeteksi", ditugaskan_ke: null, ditugaskan_nama: null, milik_saya: false, is_kontrol: false, jatuh_tempo: "2026-12-14", jumlah_kontak: 0, kontak_terakhir_at: null, janji_tanggal: null, izin: "belum_ada", siap: null, ...o,
  });
  const tugaskan = vi.fn(async () => ({ ok: true as const, data: {} }));
  const tutup = vi.fn(async (i: { kasus: string[]; alasan: string; catatan: string }) => { void i; return { ok: true as const, data: { berhasil: 1, dilewati: 0 } } as { ok: true; data: unknown } | { ok: false; pesan: string; kode?: string }; });
  beforeEach(() => { tugaskan.mockClear(); tutup.mockReset(); tutup.mockResolvedValue({ ok: true, data: { berhasil: 1, dilewati: 0 } }); });
  const panel = (o: { bolehTutup?: boolean; bolehTugaskan?: boolean; baris?: BarisKerja[]; tanpaTutup?: boolean } = {}) =>
    <DaftarPanel baris={o.baris ?? [b(A), b(B2), b(KT, { is_kontrol: true })]} bolehTugaskan={o.bolehTugaskan ?? true} petugas={[]} tugaskan={tugaskan} bolehTutup={o.bolehTutup ?? true} tutup={o.tanpaTutup ? undefined : tutup} />;
  const alasan = () => host.querySelector<HTMLSelectElement>("select[aria-label='Alasan penutupan']")!;
  const catatan = () => host.querySelector<HTMLInputElement>("input[aria-label='Catatan penutupan']")!;
  const centang = async (i: number) => klik(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]")[i]);
  const pesan = () => host.querySelector("[data-tutup-pesan]")?.textContent ?? "";

  it("tanpa hak tutup (petugas, Admin pusat) atau tanpa aksi: tidak ada panel Tutup kasus", async () => {
    await render(panel({ bolehTutup: false })); expect(tombol("Tutup kasus yang dicentang")).toBeUndefined(); expect(host.querySelector("select[aria-label='Alasan penutupan']")).toBeNull();
    await render(panel({ tanpaTutup: true })); expect(tombol("Tutup kasus yang dicentang")).toBeUndefined();
  });
  it("hanya hak tutup (tanpa hak tugaskan): kotak centang ada, kontrol tidak bisa dicentang, kolom Petugas untuk penugasan tidak muncul", async () => {
    await render(panel({ bolehTugaskan: false }));
    expect(host.querySelectorAll("tbody input[type=checkbox]")).toHaveLength(2);
    expect(tombol("Tugaskan yang dicentang")).toBeUndefined(); expect(host.querySelector("select[aria-label='Petugas']")).toBeNull(); expect(tombol("Tutup kasus yang dicentang")).toBeDefined();
  });
  it("Tutup tanpa centang / tanpa alasan / Lainnya tanpa catatan: pesan jelas, tidak ada konfirmasi, tidak memanggil server", async () => {
    await render(panel());
    await klik(tombol("Tutup kasus yang dicentang")!); expect(pesan()).toContain("Centang minimal satu pelanggan");
    await centang(0);
    await klik(tombol("Tutup kasus yang dicentang")!); expect(pesan()).toContain("Pilih alasan penutupan");
    await isi(alasan(), "lainnya");
    await klik(tombol("Tutup kasus yang dicentang")!); expect(pesan()).toContain("catatan");
    expect(tombol("Ya, tutup")).toBeUndefined(); expect(tutup).not.toHaveBeenCalled();
  });
  it("dua langkah: Tutup membuka konfirmasi (menyebut jumlah dan alasan), server baru dipanggil setelah 'Ya, tutup'; Enter di kolom mana pun tidak menutup", async () => {
    await render(panel());
    await centang(0); await centang(1);
    await isi(alasan(), "sudah_ditangani"); await isi(catatan(), "dihubungi lewat telepon");
    expect(enter(catatan()).defaultPrevented).toBe(true); expect(enter(alasan()).defaultPrevented).toBe(true);
    await klik(tombol("Tutup kasus yang dicentang")!);
    expect(tutup).not.toHaveBeenCalled();
    const k = host.querySelector("[data-tutup-konfirmasi]")!; expect(k.textContent).toContain("2 kasus"); expect(k.textContent).toContain("Sudah ditangani di luar sistem");
    expect(enter(host.querySelector("[data-tutup-konfirmasi] button")!).defaultPrevented).toBe(true); expect(tutup).not.toHaveBeenCalled();
    await klik(tombol("Ya, tutup 2 kasus")!);
    expect(tutup).toHaveBeenCalledTimes(1);
    expect(tutup).toHaveBeenCalledWith({ kasus: [A, B2], alasan: "sudah_ditangani", catatan: "dihubungi lewat telepon" });
    expect(refresh).toHaveBeenCalled(); expect(pesan()).toContain("1 kasus ditutup");
    expect(host.querySelector("[data-tutup-konfirmasi]")).toBeNull();
    expect(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:checked")).toHaveLength(0);
  });
  it("Batal menutup konfirmasi tanpa memanggil server dan tanpa menghapus centang", async () => {
    await render(panel());
    await centang(0); await isi(alasan(), "sudah_datang");
    await klik(tombol("Tutup kasus yang dicentang")!); await klik(tombol("Batal")!);
    expect(tutup).not.toHaveBeenCalled(); expect(host.querySelector("[data-tutup-konfirmasi]")).toBeNull(); expect(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:checked")).toHaveLength(1);
  });
  it("mengubah centang atau alasan saat konfirmasi terbuka membatalkan konfirmasi (tidak menutup kasus yang tidak dilihat)", async () => {
    await render(panel());
    await centang(0); await isi(alasan(), "sudah_datang"); await klik(tombol("Tutup kasus yang dicentang")!);
    await centang(1); expect(host.querySelector("[data-tutup-konfirmasi]")).toBeNull();
    await klik(tombol("Tutup kasus yang dicentang")!); expect(host.querySelector("[data-tutup-konfirmasi]")!.textContent).toContain("2 kasus");
    await isi(alasan(), "tidak_berminat"); expect(host.querySelector("[data-tutup-konfirmasi]")).toBeNull();
    expect(tutup).not.toHaveBeenCalled();
  });
  it("klik ganda 'Ya, tutup' = satu panggilan (tombol mati selama proses)", async () => {
    let selesai: (v: { ok: true; data: unknown }) => void = () => undefined;
    tutup.mockImplementationOnce(() => new Promise((r) => { selesai = r as typeof selesai; }));
    await render(panel());
    await centang(0); await isi(alasan(), "sudah_datang"); await klik(tombol("Tutup kasus yang dicentang")!);
    const ya = tombol("Ya, tutup 1 kasus") as HTMLButtonElement;
    await klik(ya); await klik(ya);
    expect(tutup).toHaveBeenCalledTimes(1);
    await act(async () => selesai({ ok: true, data: { berhasil: 1, dilewati: 0 } }));
    expect(pesan()).toContain("1 kasus ditutup");
  });
  it("sebagian dilewati dilaporkan apa adanya; galat server tampil sebagai peringatan dan centang tetap (aman diulang)", async () => {
    tutup.mockResolvedValueOnce({ ok: true, data: { berhasil: 1, dilewati: 2 } });
    await render(panel());
    await centang(0); await centang(1); await isi(alasan(), "sudah_datang"); await klik(tombol("Tutup kasus yang dicentang")!); await klik(tombol("Ya, tutup 2 kasus")!);
    expect(pesan()).toContain("1 kasus ditutup"); expect(pesan()).toContain("2 dilewati");
    tutup.mockResolvedValueOnce({ ok: false, pesan: "Akun Anda tidak berhak melakukan ini.", kode: "FU_AKSES" });
    await centang(0); await isi(alasan(), "sudah_datang"); await klik(tombol("Tutup kasus yang dicentang")!); await klik(tombol("Ya, tutup 1 kasus")!);
    const a = host.querySelector("[data-tutup-pesan][role=alert]")!; expect(a.textContent).toBe("Akun Anda tidak berhak melakukan ini."); expect(a.getAttribute("title")).toBe("FU_AKSES");
    expect(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:checked")).toHaveLength(1);
  });
  it("'Pilih semua di halaman' mencentang semua yang bisa dipilih (kontrol dan kasus tertutup tidak)", async () => {
    await render(panel({ baris: [b(A), b(B2, { status: "Dihubungi", status_efektif: "Dihubungi" }), b(KT, { is_kontrol: true }), b("55555555-5555-4555-8555-555555555555", { status: "Ditutup", status_efektif: "Ditutup" })] }));
    await klik(host.querySelector("thead input[type=checkbox]"));
    expect(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:checked")).toHaveLength(2);
    await isi(alasan(), "sudah_datang"); await klik(tombol("Tutup kasus yang dicentang")!); await klik(tombol("Ya, tutup 2 kasus")!);
    expect(tutup).toHaveBeenCalledWith({ kasus: [A, B2], alasan: "sudah_datang", catatan: "" });
    expect(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:checked")).toHaveLength(0);
    await klik(host.querySelector("thead input[type=checkbox]")); await klik(host.querySelector("thead input[type=checkbox]"));
    expect(host.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:checked")).toHaveLength(0);
  });
  it("baris 'menunggu' diberi tanda; tidak ada <form>", async () => {
    await render(panel({ baris: [b(A, { status: "Dihubungi", status_efektif: "Dihubungi", menunggu: true })] }));
    expect(host.textContent).toContain("menunggu"); expect(host.querySelector("form")).toBeNull();
  });
});

describe("KartuAksi: Tutup kasus", () => {
  const catatAksi = vi.fn(async () => ({ ok: true as const, data: {} }));
  const catatKontak = vi.fn(async () => ok);
  const ambil = vi.fn(async () => ({ ok: true as const, data: {} }));
  const tutup = vi.fn(async (i: { kasus: string[]; alasan: string; catatan: string }) => { void i; return { ok: true as const, data: { berhasil: 1, dilewati: 0 } } as { ok: true; data: unknown } | { ok: false; pesan: string; kode?: string }; });
  beforeEach(() => { catatAksi.mockClear(); catatKontak.mockClear(); ambil.mockClear(); tutup.mockReset(); tutup.mockResolvedValue({ ok: true, data: { berhasil: 1, dilewati: 0 } }); });
  const tampil = (o: Partial<Kartu> = {}, dengan = true) => render(<KartuAksi kartu={kartu(o)} catatAksi={catatAksi} catatKontak={catatKontak} ambil={ambil} tutup={dengan ? tutup : undefined} />);
  const pilih = () => host.querySelector<HTMLSelectElement>("select[aria-label='Alasan penutupan']")!;

  it("tombol Tutup kasus hanya untuk yang berhak dan kasus terbuka bukan kontrol; layar awal tidak berubah (tetap 2 pilihan, panel tertutup)", async () => {
    await tampil(); expect(tombol("Tutup kasus")).toBeDefined(); expect(host.querySelectorAll("select")).toHaveLength(2); expect(pilih()).toBeNull();
    for (const o of [{ nomor_penuh_boleh: false }, { is_kontrol: true }, { status: "Ditutup" }, { status: "Ditolak" }, { status: "Datang" }, { status: "Ulang" }] as Partial<Kartu>[]) { await tampil(o); expect(tombol("Tutup kasus"), JSON.stringify(o)).toBeUndefined(); }
    await tampil({}, false); expect(tombol("Tutup kasus")).toBeUndefined();
  });
  it("alur dua langkah: buka panel, pilih alasan, Tutup -> konfirmasi -> Ya; Enter tidak menutup; sesudahnya halaman disegarkan", async () => {
    await tampil();
    await klik(tombol("Tutup kasus")!);
    await isi(pilih(), "nomor_salah");
    expect(enter(pilih()).defaultPrevented).toBe(true);
    await klik(tombol("Tutup kasus ini")!);
    expect(tutup).not.toHaveBeenCalled(); expect(host.querySelector("[data-tutup-konfirmasi]")!.textContent).toContain("Nomor salah");
    await klik(tombol("Ya, tutup kasus")!);
    expect(tutup).toHaveBeenCalledTimes(1);
    expect(tutup).toHaveBeenCalledWith({ kasus: [kartu().id], alasan: "nomor_salah", catatan: "" });
    expect(refresh).toHaveBeenCalled(); expect(host.querySelector("[role=status]")!.textContent).toContain("Kasus ditutup");
  });
  it("tanpa alasan atau Lainnya tanpa catatan: ditolak di layar; galat server tampil ramah tanpa kode", async () => {
    await tampil(); await klik(tombol("Tutup kasus")!);
    await klik(tombol("Tutup kasus ini")!); expect(host.textContent).toContain("Pilih alasan penutupan");
    await isi(pilih(), "lainnya"); await klik(tombol("Tutup kasus ini")!); expect(host.textContent).toContain("catatan");
    await isi(host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Catatan penutupan']")!, "pelanggan pindah kota"); await klik(tombol("Tutup kasus ini")!);
    tutup.mockResolvedValueOnce({ ok: false, pesan: "Kasus ini sudah ditutup (selesai, ditolak, atau pelanggan sudah datang), jadi tidak bisa dicatat atau diambil lagi.", kode: "FU_KASUS_TUTUP" });
    await klik(tombol("Ya, tutup kasus")!);
    expect(tutup).toHaveBeenCalledWith({ kasus: [kartu().id], alasan: "lainnya", catatan: "pelanggan pindah kota" });
    const a = host.querySelector("[role=alert]")!; expect(a.textContent).not.toMatch(/FU_/);
  });
  it("tidak ada <form> dan Catat hasil lama tetap menyimpan", async () => {
    await tampil(); expect(host.querySelector("form")).toBeNull();
    await isi(host.querySelectorAll("select")[1] as HTMLSelectElement, "terkirim"); await klik(tombol("Simpan hasil")!); expect(catatKontak).toHaveBeenCalledTimes(1);
  });
});
