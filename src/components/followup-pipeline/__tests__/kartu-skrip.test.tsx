import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { KartuAksi } from "../KartuAksi";
import type { Kartu } from "@/lib/followup-pipeline";

const kartu = { id: "11111111-1111-4111-8111-111111111111", customer_id: "c1", nama: "Rina", hp: "x", nomor_penuh: null, nomor_wa: null, nomor_penuh_boleh: false, hewan: "Doby", segmen: "G5a", segmen_nama: "x", perkiraan: false, alasan: null, cabang_id: "b", cabang: "c", alamat: null, telepon_cabang: null, status: "Ditugaskan", is_kontrol: false, ditugaskan_ke: "u", milik_saya: true, jatuh_tempo: null, jumlah_kontak: 0, jumlah_tidak_dibalas: 0, kontak_terakhir_at: null, janji_tanggal: null, izin: "belum_ada", naskah: "Halo", template_kode: "G5", naskah_catatan: null, siap: { boleh: true }, api_wa_aktif: false, riwayat: [] } as Kartu;

describe("KartuAksi menampilkan skrip balasan CS", () => {
  it("skrip tampil dengan nama hewan kartu, tidak menambah <form> maupun tombol kirim", () => {
    const html = renderToStaticMarkup(<KartuAksi kartu={kartu} catatAksi={vi.fn()} catatKontak={vi.fn()} ambil={vi.fn()} />);
    expect(html).toContain("data-skrip-balasan");
    expect(html).toContain("semoga Doby sehat selalu");
    expect(html).not.toContain("<form");
    expect(html).toContain("data-hubungi");
  });
});
