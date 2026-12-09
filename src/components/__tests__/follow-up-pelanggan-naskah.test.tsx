// @vitest-environment jsdom
// Tombol WhatsApp di CRM > Follow up pelanggan (halaman lama) memakai naskah dari Template pesan (L_*), dengan teks bawaan lama sebagai cadangan.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { FollowUpPelanggan, type CatatFn } from "../FollowUpPelanggan";
import { FILTER_AWAL, type BarisFollowUp, type HasilDaftar, type NaskahLama } from "@/lib/marketing-followup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const baris = (): BarisFollowUp => ({ customer_id: "c1", pet_id: null, nama: "WULAN JULIANA", hp: "0812-3456-7890", wa: "6281234567890", hewan: ["DOBY"], hewan_total: 1, cabang_id: "b1", cabang: "Kamo Pets Clinic Ciawi",
  terakhir: "2026-08-01T03:00:00Z", jenis_terakhir: "Klinik", total_belanja: 250000, kunjungan: 3, hari: 106, sumber: null, jadwal: null, groomer: null, item: null, dihubungi: null });
const data = (tab: HasilDaftar["tab"]): HasilDaftar => ({ tab, hari_ini: "2026-11-15", periode: 90, interval: 30, depan: 0, cooldown: 14, status: "belum", total: 1, ditampilkan: 1, belum: 1, sudah: 0, bucket: { "60": 1, "90": 1, "180": 1 },
  cabang: [{ id: "b1", nama: "Kamo Pets Clinic Ciawi", jumlah: 1 }], tanpa_nomor: 0, dikecualikan: { kunjungan_belum_selesai: 0, hewan_tiada: 0, disembunyikan: 0 }, riwayat_belanja_mulai: "2026-11-01", baris: [baris()] });
const teksWa = async (tab: HasilDaftar["tab"], naskah: NaskahLama | null | undefined) => {
  await act(async () => root.render(<FollowUpPelanggan data={data(tab)} filter={{ ...FILTER_AWAL, tab }} bolehUnduh catat={vi.fn<CatatFn>(async () => ({ ok: true, sudahAda: false }))} naskah={naskah} />));
  const a = [...host.querySelectorAll("a")].find((x) => x.textContent?.includes("Buka WhatsApp")) as HTMLAnchorElement;
  return new URL(a.href).searchParams.get("text")!;
};
const LAMA = "Halo Kak WULAN JULIANA, ini dari Kamo Pets. DOBY sudah waktunya grooming lagi. Mau kami jadwalkan? Terima kasih. — Kamo Pets Clinic Ciawi";

describe("naskah WhatsApp halaman lama", () => {
  it("tanpa naskah (prop kosong / fungsi database belum ada): teks bawaan LAMA persis", async () => {
    expect(await teksWa("grooming", undefined)).toBe(LAMA);
    expect(await teksWa("grooming", null)).toBe(LAMA);
  });
  it("naskah L_GROOMING terisi: dipakai, memuat nama cabang + alamat + telepon dari cabang, tanpa 'Kamo Pets' generik", async () => {
    const t = await teksWa("grooming", { grooming: "Halo Kak {nama}, kami dari {cabang} 🛁 {nama_hewan} sudah waktunya grooming lagi. Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.", cabang: { b1: { nama: "Kamo Pets Clinic Ciawi", alamat: "Jl. Raya Ciawi No. 1", telepon: "0251-111" } } });
    expect(t).toBe("Halo Kak WULAN JULIANA, kami dari Kamo Pets Clinic Ciawi 🛁 DOBY sudah waktunya grooming lagi. Kami di Jl. Raya Ciawi No. 1, telepon 0251-111. Balas STOP bila tidak ingin menerima pesan.");
    expect(t).not.toContain("ini dari Kamo Pets.");
  });
  it("naskah untuk tab lain tidak dipakai di tab ini; naskah kosong = cadangan lama", async () => {
    expect(await teksWa("grooming", { lama_tidak_balik: "Halo {nama} STOP" })).toBe(LAMA);
    expect(await teksWa("grooming", { grooming: "  " })).toBe(LAMA);
    expect(await teksWa("lama", { lama_tidak_balik: "Halo Kak {nama}, kabar {nama_hewan}? Balas STOP bila tidak ingin menerima pesan." })).toBe("Halo Kak WULAN JULIANA, kabar DOBY? Balas STOP bila tidak ingin menerima pesan.");
  });
  it("{promo} hanya muncul bila admin mengisinya", async () => {
    const n = { grooming: "Halo Kak {nama}, {nama_hewan} waktunya grooming. {promo} Balas STOP bila tidak ingin menerima pesan." };
    expect(await teksWa("grooming", n)).not.toMatch(/ {2}|\{promo\}/);
    expect(await teksWa("grooming", { ...n, promo: "Diskon 10% minggu ini." })).toContain("Diskon 10% minggu ini.");
  });
});
