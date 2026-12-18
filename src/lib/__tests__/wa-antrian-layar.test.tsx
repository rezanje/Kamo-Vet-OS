// @vitest-environment jsdom
// Layar Antrian Kirim: satu klik = satu pesan; centang banyak selalu lewat dialog konfirmasi; Enter tidak menekan apa pun;
// hentikan semua; kuota terlihat; tidak ada <form>. Aksi server dipalsukan (tidak ada WA nyata, tidak ada jaringan).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const A = vi.hoisted(() => ({
  tekanSatu: vi.fn(), pratinjau: vi.fn(), tekanBanyak: vi.fn(), batal: vi.fn(), hentikan: vi.fn(), lanjutkan: vi.fn(), atur: vi.fn(), aturKuota: vi.fn(), refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: A.refresh }) }));
vi.mock("@/app/(app)/pengaturan/wa-engine/antrian-actions", () => ({
  tekanSatuAksi: A.tekanSatu, pratinjauAksi: A.pratinjau, tekanBanyakAksi: A.tekanBanyak, batalAksi: A.batal,
  hentikanAksi: A.hentikan, lanjutkanAksi: A.lanjutkan, aturAksi: A.atur, aturKuotaNomorAksi: A.aturKuota,
}));
import { AntrianKirim, type BarisAntrian, type PropsAntrian } from "@/app/(app)/pengaturan/wa-engine/AntrianKirim";

const mk = (n: number, o: Partial<BarisAntrian> = {}): BarisAntrian => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, jalur: "retensi", trigger_key: "post_treatment", status: "draf", phone: `62812345${String(n).padStart(5, "0")}`,
  message: `Halo Kak Uji ${n}, boleh kami cek kembali kondisi anabul.`, dibuat_pada: "2026-12-18T02:00:00Z", dijadwalkan_pada: null, error: null, hasil_tidak_pasti: false, alasan_batal: null,
  pelanggan: `Pelanggan ${n}`, cabang: "Cimanggu", ditekan_oleh_nama: null, ditekan_pada: null, ...o,
});
const SETTING = { hentikan_semua: false, hentikan_alasan: null, kuota_harian_bawaan: 30, jeda_min_menit: 4, jeda_maks_menit: 7, jam_mulai: 9, jam_selesai: 19 };
const PENGIRIM = [{ id: "s1", nama: "kamo-cimanggu", nomor: "628110000001", status: "ready", kuota: 30, terkirim_hari_ini: 12, terjadwal_hari_ini: 14, menunggu: 2, jadwal_berikut: "2026-12-18T07:30:00Z" }];
const props = (o: Partial<PropsAntrian> = {}): PropsAntrian => ({
  baris: [mk(1), mk(2), mk(3), mk(4, { jalur: "tagihan" }), mk(5, { status: "menunggu", dijadwalkan_pada: "2026-12-18T07:30:00Z", ditekan_oleh_nama: "Admin Uji" })],
  setting: SETTING, pengirim: PENGIRIM, putus: [], riwayat: [], bolehAtur: true, bolehLanjutkan: true, ...o,
});

let root: Root, host: HTMLDivElement;
const tampil = (p: PropsAntrian) => act(async () => root.render(<AntrianKirim {...p} />));
const tombol = (teks: string | RegExp) => [...host.querySelectorAll("button")].find((b) => (typeof teks === "string" ? b.textContent?.trim() === teks : teks.test(b.textContent ?? ""))) as HTMLButtonElement | undefined;
const klik = (el: Element | undefined | null) => act(async () => { (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const centang = (i: number) => klik(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[i]);
const idBaris = (n: number) => mk(n).id;

beforeEach(() => {
  Object.values(A).forEach((f) => f.mockReset());
  A.tekanSatu.mockResolvedValue({ ok: true, pesan: "Dijadwalkan hari ini 14.35 WIB." });
  A.tekanBanyak.mockResolvedValue({ ok: true, pesan: "2 pesan dijadwalkan." });
  A.batal.mockResolvedValue({ ok: true, pesan: "Pesan dibatalkan." });
  A.hentikan.mockResolvedValue({ ok: true, pesan: "dihentikan" });
  A.lanjutkan.mockResolvedValue({ ok: true, pesan: "dilanjutkan" });
  A.pratinjau.mockResolvedValue({ ok: true, pesan: "", pratinjau: { jumlah_ok: 2, jumlah_ditolak: 0, ditolak: [], pengirim: [{ pengirim: "s1", nomor: "628110000001", nama: "kamo-cimanggu", jumlah: 2, pertama: "2026-12-18T07:40:00Z", terakhir: "2026-12-18T07:47:00Z", besok_atau_nanti: 0, kuota: 30 }] } });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("Antrian Kirim: satu klik = satu pesan", () => {
  it("tombol Kirim per baris menjadwalkan TEPAT pesan itu, sekali", async () => {
    await tampil(props());
    const kirim = host.querySelectorAll<HTMLButtonElement>("button[data-kirim-satu]");
    expect(kirim).toHaveLength(4); // hanya baris draf
    await klik(kirim[1]);
    expect(A.tekanSatu).toHaveBeenCalledTimes(1);
    expect(A.tekanSatu).toHaveBeenCalledWith(idBaris(2));
    expect(A.tekanBanyak).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Dijadwalkan hari ini 14.35 WIB.");
    expect(A.refresh).toHaveBeenCalled();
  });

  it("baris yang sudah dijadwalkan tidak punya tombol Kirim, hanya Batalkan; jadwal dan penekan terlihat", async () => {
    await tampil(props());
    await klik(tombol(/^Dijadwalkan/));
    expect(host.querySelectorAll("button[data-kirim-satu]")).toHaveLength(0);
    expect(host.querySelectorAll("button[data-batal]")).toHaveLength(1);
    expect(host.textContent).toMatch(/dijadwalkan .*WIB/);
    expect(host.textContent).toContain("ditekan Admin Uji");
  });

  it("Batalkan per pesan memanggil batal untuk pesan itu saja", async () => {
    await tampil(props());
    await klik(host.querySelector('button[data-batal="' + idBaris(3) + '"]'));
    expect(A.batal).toHaveBeenCalledWith(idBaris(3), expect.any(String));
    expect(A.tekanSatu).not.toHaveBeenCalled();
  });
});

describe("Antrian Kirim: centang beberapa + dialog konfirmasi", () => {
  it("mencentang tidak mengirim apa pun; tombol menampilkan jumlah; dialog menyebut N, nomor, jeda, kuota, perkiraan selesai", async () => {
    await tampil(props());
    await centang(0); await centang(1);
    expect(A.tekanBanyak).not.toHaveBeenCalled(); expect(A.tekanSatu).not.toHaveBeenCalled();
    const kirimDicentang = tombol(/Kirim yang dicentang \(2\)/);
    expect(kirimDicentang).toBeTruthy();
    await klik(kirimDicentang);
    expect(A.pratinjau).toHaveBeenCalledWith([idBaris(1), idBaris(2)]);
    const dlg = host.querySelector('[role="dialog"]')!;
    expect(dlg.textContent).toContain("Kirim 2 pesan dari nomor +628110000001?");
    expect(dlg.textContent).toContain("berjeda 4-7 menit, maks 30/hari/nomor");
    expect(dlg.textContent).toContain("Perkiraan selesai");
    expect(A.tekanBanyak).not.toHaveBeenCalled(); // belum ada yang dijadwalkan sebelum 'Ya, kirim'
  });

  it("Batal menutup dialog tanpa menjadwalkan; 'Ya, kirim' menjadwalkan persis yang dicentang dengan jumlah konfirmasi", async () => {
    await tampil(props());
    await centang(0); await centang(1);
    await klik(tombol(/Kirim yang dicentang/));
    await klik([...host.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Batal"));
    expect(host.querySelector('[role="dialog"]')).toBeNull(); expect(A.tekanBanyak).not.toHaveBeenCalled();
    await klik(tombol(/Kirim yang dicentang/));
    await klik([...host.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Ya, kirim"));
    expect(A.tekanBanyak).toHaveBeenCalledTimes(1);
    expect(A.tekanBanyak).toHaveBeenCalledWith([idBaris(1), idBaris(2)], 2);
  });

  it("'Centang semua yang tampil' hanya mencentang baris perlu-dikirim sesuai saringan, tidak langsung mengirim", async () => {
    await tampil(props());
    await klik(tombol("Tagihan")); // saringan jalur: hanya 1 draf tagihan
    await klik(tombol(/^Centang semua yang tampil/));
    expect(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')).toHaveLength(1);
    expect(tombol(/Kirim yang dicentang \(1\)/)).toBeTruthy();
    await klik(tombol("Semua"));
    await klik(tombol(/^Centang semua yang tampil/));
    expect(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')).toHaveLength(4);
    expect(A.tekanBanyak).not.toHaveBeenCalled(); expect(A.tekanSatu).not.toHaveBeenCalled();
  });

  it("dialog menampilkan alasan baris yang tidak ikut dan melarang kirim bila tidak ada yang bisa", async () => {
    A.pratinjau.mockResolvedValue({ ok: true, pesan: "", pratinjau: { jumlah_ok: 0, jumlah_ditolak: 1, ditolak: [{ id: idBaris(1), kode: "STOP_NOMOR" }], pengirim: [] } });
    await tampil(props());
    await centang(0);
    await klik(tombol(/Kirim yang dicentang/));
    const dlg = host.querySelector('[role="dialog"]')!;
    expect(dlg.textContent).toContain("Tidak ada pesan yang bisa dijadwalkan");
    expect((tombol("Ya, kirim") as HTMLButtonElement).disabled).toBe(true);
  });

  it("pratinjau gagal: tidak ada dialog, galat tampil, tidak ada yang dijadwalkan", async () => {
    A.pratinjau.mockResolvedValue({ ok: false, pesan: "Pengiriman WA sedang DIHENTIKAN." });
    await tampil(props());
    await centang(0);
    await klik(tombol(/Kirim yang dicentang/));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain("DIHENTIKAN");
    expect(A.tekanBanyak).not.toHaveBeenCalled();
  });
});

describe("Antrian Kirim: keamanan layar", () => {
  it("Enter di kotak isian atau kotak centang tidak menekan/menjadwalkan apa pun", async () => {
    await tampil(props());
    const sasaran = [host.querySelector<HTMLInputElement>('input[type="checkbox"]')!, ...host.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    for (const el of sasaran) {
      const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      await act(async () => { el.dispatchEvent(e); });
      expect(e.defaultPrevented).toBe(true);
    }
    expect(Object.values(A).filter((f) => f !== A.refresh).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("tidak ada <form>, semua tombol type=button, dan tidak ada tombol 'kirim semua' tanpa konfirmasi", async () => {
    await tampil(props());
    expect(host.querySelector("form")).toBeNull();
    expect([...host.querySelectorAll("button")].every((b) => b.getAttribute("type") === "button")).toBe(true);
    expect(host.textContent?.toLowerCase()).not.toContain("kirim semua");
    const sumber = readFileSync(resolve(__dirname, "../../app/(app)/pengaturan/wa-engine/AntrianKirim.tsx"), "utf8").replace(/\/\/.*$/gm, "");
    expect(sumber).not.toMatch(/<form[\s>]/);
    expect(sumber).not.toMatch(/useEffect|setInterval|setTimeout/); // tidak ada pengiriman/penyegaran otomatis
  });

  it("kuota terlihat per nomor: 'terkirim 12 dari 30'", async () => {
    await tampil(props());
    expect(host.querySelector("[data-kuota]")?.textContent).toBe("terkirim 12 dari 30 hari ini");
  });

  it("Hentikan semua minta konfirmasi dulu; baru 'Ya' memanggil aksi; saat dihentikan Kirim terkunci dan Lanjutkan hanya untuk yang berhak", async () => {
    await tampil(props());
    await klik(tombol(/^Hentikan semua pengiriman/));
    expect(A.hentikan).not.toHaveBeenCalled();
    await klik(tombol("Ya, hentikan semua"));
    expect(A.hentikan).toHaveBeenCalledTimes(1);
    await tampil(props({ setting: { ...SETTING, hentikan_semua: true, hentikan_alasan: "uji" }, bolehLanjutkan: false }));
    expect(host.textContent).toContain("PENGIRIMAN WA DIHENTIKAN");
    expect([...host.querySelectorAll<HTMLButtonElement>("button[data-kirim-satu]")].every((b) => b.disabled)).toBe(true);
    expect(tombol("Lanjutkan pengiriman")).toBeUndefined();
    await tampil(props({ setting: { ...SETTING, hentikan_semua: true, hentikan_alasan: null }, bolehLanjutkan: true }));
    await klik(tombol("Lanjutkan pengiriman"));
    expect(A.lanjutkan).toHaveBeenCalledTimes(1);
  });

  it("banner nomor putus tampil dengan jumlah pesan menunggu", async () => {
    await tampil(props({ putus: [{ sender_id: "s1", nama: "kamo-cimanggu", nomor: "628110000001", alasan: "Nomor tidak tersambung (status disconnected)", menunggu: 3 }] }));
    const b = host.querySelector("[data-nomor-putus]")!;
    expect(b.textContent).toContain("Nomor WA putus"); expect(b.textContent).toContain("3 pesan menunggu");
  });

  it("bagian Batas kirim: hanya Owner/Admin bisa mengubah; simpan mengirim angka bulat dari isian", async () => {
    await tampil(props({ bolehAtur: false }));
    expect(tombol("Simpan batas kirim")).toBeUndefined();
    expect([...host.querySelectorAll<HTMLInputElement>('[data-batas-kirim] input[type="number"]')].every((i) => i.disabled)).toBe(true);
    A.atur.mockResolvedValue({ ok: true, pesan: "Batas kirim tersimpan" });
    await tampil(props({ bolehAtur: true }));
    await klik(tombol("Simpan batas kirim"));
    expect(A.atur).toHaveBeenCalledWith({ kuota_harian_bawaan: 30, jeda_min_menit: 4, jeda_maks_menit: 7, jam_mulai: 9, jam_selesai: 19 });
  });
});
