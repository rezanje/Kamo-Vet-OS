import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  akses: { ok: true, role: "OWNER", bolehUnduh: true } as { ok: boolean; role: string | null; bolehUnduh: boolean }, daftar: vi.fn(),
  papan: vi.fn(), tindak: vi.fn(), baru: vi.fn(), riwayat: vi.fn(),
}));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("./actions", () => ({ catatDihubungiAksi: vi.fn(), pindahTahapAksi: vi.fn() }));
vi.mock("@/lib/marketing-followup-server", () => ({
  MarketingError: class extends Error {},
  periksaAksesMarketing: async () => mock.akses,
  muatDaftarMarketing: (...a: unknown[]) => mock.daftar(...a),
}));
vi.mock("@/lib/marketing-pipeline-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/marketing-pipeline-server")>()),
  muatPapan: (...a: unknown[]) => mock.papan(...a), muatTindak: (...a: unknown[]) => mock.tindak(...a),
  muatJumlahBaru: (...a: unknown[]) => mock.baru(...a), muatRiwayatPelanggan: (...a: unknown[]) => mock.riwayat(...a),
}));
import Page from "./page";
import { SEMUA_TAHAP } from "@/lib/marketing-pipeline";

const hasil = { tab: "lama", hari_ini: "2026-11-15", periode: 90, interval: 30, depan: 0, cooldown: 14, status: "belum", total: 0, ditampilkan: 0, belum: 0, sudah: 0,
  bucket: { "60": 0, "90": 0, "180": 0 }, cabang: [], tanpa_nomor: 0, dikecualikan: { kunjungan_belum_selesai: 0, hewan_tiada: 0, disembunyikan: 0 }, riwayat_belanja_mulai: "2026-11-01", baris: [] };
const render = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));

const papan = { hari_ini: "2026-12-01", jendela: 30, total: 0, tahap: Object.fromEntries(SEMUA_TAHAP.map(x => [x, 0])), terlambat: 0, hari_ini_n: 0, ditampilkan: 0, cabang: [], staf: [], baris: [] };
const tindak = { hari_ini: "2026-12-01", total: 0, terlambat: 0, hari_ini_n: 0, akan_datang: 0, baris: [] };
beforeEach(() => {
  mock.akses = { ok: true, role: "OWNER", bolehUnduh: true }; mock.daftar.mockReset(); mock.daftar.mockResolvedValue(hasil);
  for (const f of [mock.papan, mock.tindak, mock.baru, mock.riwayat]) f.mockReset();
  mock.papan.mockResolvedValue(papan); mock.tindak.mockResolvedValue(tindak); mock.baru.mockResolvedValue({ lama: 1, grooming: 2, hari_ini: 3, baru: 4 }); mock.riwayat.mockResolvedValue(null);
});

describe("halaman Follow up pelanggan", () => {
  it("tanpa akses: pesan, dan database tidak dibaca (nomor HP tidak bocor)", async () => {
    mock.akses = { ok: false, role: null, bolehUnduh: false };
    const html = await render();
    expect(html).toContain("belum diizinkan"); expect(html).toContain("Follow up pelanggan");
    expect(mock.daftar).not.toHaveBeenCalled();
  });
  it("saringan dari URL dinormalkan sebelum dikirim ke database", async () => {
    await render({ tab: "grooming", interval: "45", hari: "7", cabang: "x;drop", status: "sudah" });
    expect(mock.daftar.mock.calls[0][1]).toMatchObject({ tab: "grooming", interval: 45, hari: 90, cabang: "", status: "sudah" });
  });
  it("galat database: pesan, bukan crash", async () => {
    mock.daftar.mockRejectedValue(new Error("rahasia"));
    const html = await render();
    expect(html).toContain("Daftar belum dapat dimuat"); expect(html).not.toContain("rahasia");
  });
  it("hasil kosong tampil dengan keadaan kosong, tombol unduh hanya untuk yang boleh", async () => {
    const html = await render();
    expect(html).toContain("Tidak ada pelanggan di daftar ini."); expect(html).toContain("data-unduh");
    mock.akses = { ok: true, role: "STAFF", bolehUnduh: false };
    expect(await render()).not.toContain("data-unduh");
  });

  it("tab=pipeline: papan, tindak lanjut dan jumlah Baru dimuat dengan saringan dari URL; daftar lama tidak dibaca", async () => {
    const html = await render({ tab: "pipeline", cabang: "kosong", jenis: "grooming", periode: "30", hari: "14", riwayat: "bukan-uuid" });
    expect(html).toContain("PIPELINE PELANGGAN"); expect(html).toContain("data-tindak"); expect(html).toContain("data-papan"); expect(html).toContain(">Pipeline<");
    expect(mock.daftar).not.toHaveBeenCalled();
    expect(mock.papan.mock.calls[0][1]).toMatchObject({ cabang: "kosong", jenis: "grooming", periode: 30, hari: 14, riwayat: "" });
    expect(mock.tindak).toHaveBeenCalledTimes(1); expect(mock.baru).toHaveBeenCalledTimes(1); expect(mock.riwayat).not.toHaveBeenCalled();
  });
  it("tab=pipeline&riwayat=<uuid>: linimasa pelanggan dimuat; unduh hanya untuk yang boleh", async () => {
    const id = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b7a";
    mock.riwayat.mockResolvedValue({ hari_ini: "2026-12-01", customer_id: id, nama: "Budi", tahap: null, tahap_simpan: null, tindak_lanjut: null, terlambat_hari: null, datang: null, baris: [] });
    expect(await render({ tab: "pipeline", riwayat: id })).toContain("data-linimasa");
    expect(mock.riwayat.mock.calls[0].slice(1)).toEqual([id, 30]);
    expect(await render({ tab: "pipeline" })).toContain("data-unduh");
    mock.akses = { ok: true, role: "STAFF", bolehUnduh: false };
    expect(await render({ tab: "pipeline" })).not.toContain("data-unduh");
  });
  it("tab=pipeline tanpa akses: pesan izin, tidak satu pun fungsi pipeline dibaca (peran tersembunyi: Admin Online/Finance/Dokter tidak melihat apa pun)", async () => {
    mock.akses = { ok: false, role: null, bolehUnduh: false };
    const html = await render({ tab: "pipeline" });
    expect(html).toContain("belum diizinkan");
    for (const f of [mock.papan, mock.tindak, mock.baru, mock.riwayat, mock.daftar]) expect(f).not.toHaveBeenCalled();
  });
  it("galat database di tab pipeline: pesan aman, bukan crash dan tidak membocorkan isi galat", async () => {
    mock.papan.mockRejectedValue(new Error("rahasia"));
    const html = await render({ tab: "pipeline" });
    expect(html).toContain("Daftar belum dapat dimuat"); expect(html).not.toContain("rahasia");
  });
  it("tab lain yang bukan pipeline tetap membuka daftar kerja lama", async () => {
    await render({ tab: "grooming" });
    expect(mock.daftar).toHaveBeenCalledTimes(1); expect(mock.papan).not.toHaveBeenCalled();
  });
});
