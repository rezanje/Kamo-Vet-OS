// Halaman Pipeline Follow-up: hak diputuskan database (status), pesan akses jelas, petugas hanya melihat nomor tersamar, tanpa kirim massal, tombol Hubungi tidak menjadi tombol kirim.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ rpc: [] as { name: string; args: Record<string, unknown> }[], jawab: {} as Record<string, { data?: unknown; error?: unknown }> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => { state.rpc.push({ name, args }); const j = state.jawab[name]; return j ? { data: j.data ?? null, error: j.error ?? null } : { data: null, error: { code: "XX000", message: "tidak diatur" } }; },
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import Page from "./page";
import KartuPage from "./kartu/[id]/page";
import TemplatePage from "./template/page";
import PengaturanPage from "./pengaturan/page";

const CAB = "b0000000-0000-4000-8000-000000000004";
const KASUS = "11111111-1111-4111-8111-111111111111";
const status = (o: Record<string, unknown> = {}) => ({ aktif: true, level: "petugas", peran: "ADMIN", api_wa_aktif: false, izin_wajib: false, boleh_kelola: false, boleh_ringkasan: false, boleh_edit_naskah: false, nomor_penuh_semua: false, hari: "2026-12-14", jam_mulai: 9, jam_selesai: 19, jeda_hari: 7, maks_per_30_hari: 3, kontrol_persen: 20, ...o });
const baris = (o: Record<string, unknown> = {}) => ({ id: KASUS, customer_id: "c1", nama: "Rina Sari", hp: "••••0005", hewan: "Doby", segmen: "G5a", segmen_nama: "Grooming telat", tujuan: "grooming", perkiraan: false, alasan: { n_hari: 41 }, cabang_id: CAB, cabang: "Kamo Pets Clinic Ciawi", status: "Ditugaskan", status_efektif: "Ditugaskan", ditugaskan_ke: "u1", ditugaskan_nama: "Admin Ciawi", milik_saya: true, is_kontrol: null, jatuh_tempo: "2026-12-14", jumlah_kontak: 0, kontak_terakhir_at: null, janji_tanggal: null, izin: "belum_ada", siap: { boleh: true }, ...o });
const daftar = (rows = [baris()]) => ({ hari: "2026-12-14", level: "petugas", total: rows.length, penghitung: { terdeteksi: 0, ditugaskan: rows.length, dihubungi: 0, tertarik_janji: 0, datang: 2, ulang: 0, ditolak: 0, ditutup: 0, hari_ini: rows.length, milik_saya: rows.length }, per_segmen: { G5a: rows.length }, baris: rows });
const buka = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));
beforeEach(() => { state.rpc = []; state.jawab = {}; });

describe("akses", () => {
  it("tanpa tingkat akses (Finance/Admin Online/akun lain): pesan jelas dan TIDAK ada panggilan data", async () => {
    state.jawab.followup_status = { data: status({ level: null, peran: null }) };
    const h = await buka();
    expect(h).toContain("hanya untuk Owner, Admin Umum, Admin pusat, dan petugas follow-up");
    expect(state.rpc.map((r) => r.name)).toEqual(["followup_status"]);
  });
  it("menu belum dinyalakan: petugas diberi tahu; Owner diarahkan ke Pengaturan", async () => {
    state.jawab.followup_status = { data: status({ aktif: false }) };
    expect(await buka()).toContain("belum dinyalakan oleh Owner");
    state.jawab.followup_status = { data: status({ aktif: false, level: "owner", boleh_kelola: true, boleh_ringkasan: true }) };
    expect(await buka()).toContain("tab Pengaturan");
    expect(state.rpc.some((r) => r.name === "followup_daftar_kerja")).toBe(false);
  });
  it("database tidak tersedia: galat ramah tanpa detail teknis", async () => {
    state.jawab.followup_status = { error: { code: "PGRST202", message: "Could not find the function public.followup_status" } };
    const h = await buka();
    expect(h).toContain("Fitur belum terpasang di database."); expect(h).not.toContain("PGRST202");
  });
});

describe("petugas cabang", () => {
  beforeEach(() => { state.jawab.followup_status = { data: status() }; state.jawab.followup_daftar_kerja = { data: daftar() }; });
  it("melihat daftar tersamar, penghitung, banner Tahap 1; tanpa pembuat daftar, tanpa penugasan, tanpa kirim massal", async () => {
    const h = await buka();
    expect(h).toContain("Rina Sari"); expect(h).toContain("••••0005"); expect(h).not.toMatch(/0812\d{6}/);
    expect(h).toContain("Pengiriman WhatsApp belum aktif"); expect(h).toContain("Tidak ada kirim massal");
    expect(h).not.toMatch(/kirim semua|Hubungi semua|Kirim massal<|Buat daftar|Tugaskan yang dicentang/i);
    expect(h).toContain("Buka kartu");
    expect(state.rpc.some((r) => r.name === "followup_konfigurasi")).toBe(false);
  });
  it("saringan dari URL diteruskan apa adanya ke database (petugas tidak bisa meminta kontrol)", async () => {
    await buka({ segmen: "G5a", status: "Dihubungi", saya: "1", kontrol: "semua", cabang: CAB });
    const a = state.rpc.find((r) => r.name === "followup_daftar_kerja")!.args;
    expect(a).toMatchObject({ p_segmen: "G5a", p_status: "Dihubungi", p_saya: true, p_cabang: CAB, p_halaman: 1, p_per: 50 });
  });
  it("saringan Enter = formulir GET (memuat ulang saja)", async () => {
    const h = await buka();
    expect(h).toMatch(/<form[^>]*method="get"/); expect(h).not.toMatch(/<form[^>]*action=/);
  });
});

describe("Owner / Admin Umum", () => {
  it("melihat pembuat daftar, penugasan, kelompok pembanding, dan konfigurasi dimuat", async () => {
    state.jawab.followup_status = { data: status({ level: "owner", boleh_kelola: true, boleh_ringkasan: true, boleh_edit_naskah: true, nomor_penuh_semua: true }) };
    state.jawab.followup_daftar_kerja = { data: daftar([baris({ is_kontrol: false })]) };
    state.jawab.followup_konfigurasi = { data: { segmen: [{ kode: "G5a", nama: "Grooming telat" }], cabang: [{ cabang_id: CAB, nama: "Kamo Pets Clinic Ciawi", aktif: true }], petugas: [{ user_id: "u1", nama: "Admin Ciawi", aktif: true, cabang: ["CIAW"] }] } };
    const h = await buka();
    expect(h).toContain("Buat daftar"); expect(h).toContain("Hitung dulu"); expect(h).toContain("Tugaskan yang dicentang"); expect(h).toContain("Pembanding saja");
    expect(h).toContain("Ringkasan"); expect(h).toContain("Pengaturan");
  });
});

describe("kartu", () => {
  const kartuData = { id: KASUS, customer_id: "c1", nama: "Rina Sari", hp: "••••0005", nomor_penuh: "081200000005", nomor_wa: "6281200000005", nomor_penuh_boleh: true, hewan: "Doby", segmen: "G5a", segmen_nama: "Grooming telat", perkiraan: false, alasan: { n_hari: 41 }, cabang_id: CAB, cabang: "Kamo Pets Clinic Ciawi", alamat: "Jl. Contoh 1", telepon_cabang: "0251-1", status: "Ditugaskan", is_kontrol: false, ditugaskan_ke: "u1", milik_saya: true, jatuh_tempo: "2026-12-14", jumlah_kontak: 0, jumlah_tidak_dibalas: 0, kontak_terakhir_at: null, janji_tanggal: null, izin: "belum_ada", naskah: "Halo Kak Rina Sari. Balas STOP bila tidak ingin menerima pesan.", template_kode: "G5a", naskah_catatan: null, siap: { boleh: true }, api_wa_aktif: false, riwayat: [] };
  const bukaKartu = async (id: string) => renderToStaticMarkup(await KartuPage({ params: Promise.resolve({ id }) }));
  it("membuka kartu = satu panggilan followup_buka_kartu (yang dicatat audit); nomor lengkap hanya dari jawaban database", async () => {
    state.jawab.followup_status = { data: status() }; state.jawab.followup_buka_kartu = { data: kartuData };
    const h = await bukaKartu(KASUS);
    expect(state.rpc.filter((r) => r.name === "followup_buka_kartu")).toHaveLength(1);
    expect(h).toContain("081200000005"); expect(h).toContain("Salin naskah"); expect(h).toContain("Pengiriman WhatsApp belum aktif"); expect(h).toContain("Catat hasil");
  });
  it("id tidak sah: tidak memanggil database; ditolak cabang: kalimat ramah tanpa kode, tanpa nomor", async () => {
    state.jawab.followup_status = { data: status() };
    expect(await bukaKartu("../../etc")).toContain("Kasus tidak ditemukan.");
    expect(state.rpc.some((r) => r.name === "followup_buka_kartu")).toBe(false);
    state.jawab.followup_buka_kartu = { error: { code: "42501", message: "FU_AKSES_CABANG: kasus tidak ditemukan di cabang yang boleh Anda akses" } };
    const h = await bukaKartu(KASUS);
    expect(h).toContain("hanya bisa dibuka atau dicatat oleh petugas yang ditugaskan di cabangnya"); expect(h).not.toMatch(/FU_|0812/);
  });
});

describe("Template pesan dan Pengaturan", () => {
  it("Admin pusat: Template hanya lihat (boleh_edit_naskah=false); Admin Umum: bisa menyunting", async () => {
    const konf = { template: [{ kode: "G5a", judul: "Grooming telat", segmen: "G5a", teks: "Halo Kak {nama}. Balas STOP bila tidak ingin menerima pesan.", catatan: null, aktif: true, versi: 1, diubah_pada: null }], cabang: [] };
    state.jawab.followup_konfigurasi = { data: konf };
    state.jawab.followup_status = { data: status({ level: "admin_pusat", boleh_ringkasan: true }) };
    expect(renderToStaticMarkup(await TemplatePage())).toContain("hanya bisa melihat");
    state.jawab.followup_status = { data: status({ level: "admin_umum", boleh_kelola: true, boleh_ringkasan: true, boleh_edit_naskah: true }) };
    const h = renderToStaticMarkup(await TemplatePage());
    expect(h).not.toContain("hanya bisa melihat"); expect(h).toContain("Pratinjau"); expect(h).toContain("Riwayat perubahan"); expect(h).toContain("{nama_hewan}");
  });
  it("Template dan Pengaturan tidak bergantung pada menu dinyalakan (Owner merapikan naskah sebelum menyalakan)", async () => {
    state.jawab.followup_status = { data: status({ aktif: false, level: "owner", boleh_kelola: true, boleh_ringkasan: true, boleh_edit_naskah: true }) };
    state.jawab.followup_konfigurasi = { data: { template: [], cabang: [], aturan: [], petugas: [], calon_petugas: [] } };
    expect(renderToStaticMarkup(await TemplatePage())).not.toContain("belum dinyalakan");
    expect(renderToStaticMarkup(await PengaturanPage())).toContain("Nyalakan menu");
  });
  it("petugas biasa ditolak di Pengaturan", async () => {
    state.jawab.followup_status = { data: status() };
    expect(renderToStaticMarkup(await PengaturanPage())).toContain("hanya untuk Owner dan Admin Umum");
  });
});
