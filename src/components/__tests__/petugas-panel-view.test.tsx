import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PetugasPanelView } from "@/components/PetugasPanelView";
import type { PetugasBaris, PetugasInfo } from "@/lib/opname-petugas";

// Panel "Petugas SO" pada detail SO: nama akun, peran, lingkup, baris dikunci, jam, status sakelar; formulir hanya bila database mengizinkan dan SO Terbuka.
const ORDER = "10000000-0000-4000-8000-000000000001";
const baris = (o: Partial<PetugasBaris> = {}): PetugasBaris => ({
  id: "p1", user_id: "u1", nama: "Santhi Yanithasari", peran_akun: "ADMIN", category_id: null, kategori: null, status: "aktif", ditugaskan_oleh_nama: "Owner Kamo",
  ditugaskan_at: "2026-12-03T02:00:00Z", dicabut_at: null, dicabut_alasan: null, baris_terkunci: 12, kunci_pertama: "2026-12-03T03:00:00Z", kunci_terakhir: "2026-12-03T05:30:00Z", ...o,
});
const info = (o: Partial<PetugasInfo> = {}): PetugasInfo => ({ wajib: false, boleh_atur: true, boleh_sakelar: true, petugas: [baris(), baris({ id: "p2", user_id: "u2", nama: "Dimas Cahyana", peran_akun: "STAFF", category_id: "k1", kategori: "Makanan kucing", baris_terkunci: 3 })], ...o });
const noop = vi.fn();
const view = (i: PetugasInfo, terbuka = true) => renderToStaticMarkup(
  <PetugasPanelView info={i} orderId={ORDER} terbuka={terbuka} kembali="pos" calon={[{ user_id: "u3", full_name: "Darul Firdaus", role: "STAFF" }]} kategori={[{ id: "k1", name: "Makanan kucing" }]} tugaskan={noop} cabut={noop} atur={noop} />,
);

it("menampilkan nama akun, peran, lingkup (semua / kategori), baris dikunci, yang menugaskan", () => {
  const html = view(info());
  expect(html).toContain("PETUGAS SO");
  expect(html).toContain("Santhi Yanithasari"); expect(html).toContain("Dimas Cahyana");
  expect(html).toContain("Admin"); expect(html).toContain("Staf");
  expect(html).toContain("Semua barang"); expect(html).toContain("Kategori: Makanan kucing");
  expect(html).toContain("Owner Kamo");
  expect(html).toMatch(/<td[^>]*>12<\/td>/); expect(html).toMatch(/<td[^>]*>3<\/td>/);
  expect((html.match(/data-petugas-aktif/g) ?? []).length).toBe(2);
});

it("status sakelar wajib petugas: mati / menyala dengan tombol lawannya", () => {
  const mati = view(info({ wajib: false }));
  expect(mati).toContain("Wajib petugas: mati"); expect(mati).toContain('name="wajib" value="1"'); expect(mati).toContain("Nyalakan");
  const hidup = view(info({ wajib: true }));
  expect(hidup).toContain("Wajib petugas: MENYALA"); expect(hidup).toContain('name="wajib" value="0"'); expect(hidup).toContain("Matikan");
});

it("yang berhak mengatur melihat formulir cabut (dengan alasan) dan tambah petugas (pemilih)", () => {
  const html = view(info());
  expect((html.match(/name="petugas_id"/g) ?? []).length).toBe(2);
  expect(html).toContain('placeholder="Alasan (opsional)"'); expect(html).toContain("Cabut");
  expect(html).toContain("data-petugas-picker"); expect(html).toContain("Simpan petugas");
  expect(html).toContain(`name="order_id" value="${ORDER}"`); expect(html).toContain('name="kembali" value="pos"');
});

it("bukan pengatur: hanya lihat; tidak ada formulir apa pun; keterangan siapa yang boleh mengatur", () => {
  const html = view(info({ boleh_atur: false, boleh_sakelar: false }));
  expect(html).toContain("Santhi Yanithasari");
  expect(html).not.toContain("<form"); expect(html).not.toContain("Cabut"); expect(html).not.toContain("Nyalakan");
  expect(html).toContain("hanya untuk Owner, Admin, Admin Umum, atau pembuat SO");
});

it("SO sudah selesai/batal: tidak bisa diubah walau berhak (tanpa formulir, tanpa keterangan pengatur)", () => {
  const html = view(info(), false);
  expect(html).not.toContain("<form"); expect(html).not.toContain("Simpan petugas");
  expect(html).not.toContain("hanya untuk Owner, Admin");
});

it("petugas yang dicabut tampil dicoret dengan alasan; belum ada petugas -> keterangan teks bebas tetap berlaku", () => {
  const html = view(info({ petugas: [baris({ status: "dicabut", dicabut_at: "2026-12-03T06:00:00Z", dicabut_alasan: "pindah shift" })] }));
  expect(html).toContain("data-petugas-dicabut"); expect(html).toContain("pindah shift"); expect(html).not.toContain("data-petugas-aktif");
  expect(html).toContain("Belum ada petugas akun");
  expect(html).toContain("teks bebas");
});

// Putaran review 1 (F3): sakelar hanya untuk Owner/Admin/Admin Umum; petugas pilihan Owner/Admin dilindungi dari pembuat SO yang kasir; riwayat sakelar tampil.
it("pembuat SO yang kasir (boleh_atur tetapi bukan boleh_sakelar): tidak ada tombol sakelar, keterangan siapa yang boleh; tambah petugas tetap ada", () => {
  const html = view(info({ boleh_sakelar: false }));
  expect(html).not.toContain("Nyalakan"); expect(html).not.toContain("Matikan"); expect(html).not.toContain('name="wajib"');
  expect(html).toContain("Menyalakan atau mematikan wajib petugas hanya untuk Owner, Admin, atau Admin Umum");
  expect(html).toContain("data-petugas-picker"); expect(html).toContain("Simpan petugas");
  expect(html).toContain("Wajib petugas: mati");
});

it("data lama tanpa boleh_sakelar: sakelar disembunyikan (gagal aman)", () => {
  const i = info(); delete (i as { boleh_sakelar?: boolean }).boleh_sakelar;
  const html = view(i);
  expect(html).not.toContain("Nyalakan");
});

it("petugas dengan boleh_cabut=false (dipilih Owner/Admin): tanpa formulir cabut, ada keterangan; yang lain tetap bisa dicabut", () => {
  const html = view(info({ petugas: [baris({ boleh_cabut: false }), baris({ id: "p2", user_id: "u2", nama: "Dimas Cahyana", boleh_cabut: true })] }));
  expect((html.match(/name="petugas_id"/g) ?? []).length).toBe(1);
  expect(html).toContain('value="p2"'); expect(html).not.toContain('name="petugas_id" value="p1"');
  expect((html.match(/data-petugas-dilindungi/g) ?? []).length).toBe(1);
  expect(html).toContain("hanya mereka yang bisa mencabut");
});

it("boleh_cabut tidak diisi (Owner/Admin atau data lama): formulir cabut tetap tampil seperti semula", () => {
  const html = view(info());
  expect((html.match(/name="petugas_id"/g) ?? []).length).toBe(2); expect(html).not.toContain("data-petugas-dilindungi");
});

it("riwayat sakelar: siapa dan kapan, terbaru lebih dulu; tanpa perubahan tidak tampil", () => {
  const html = view(info({ riwayat_sakelar: [
    { lama: false, baru: true, oleh_nama: "Owner Kamo", at: "2026-12-04T03:00:00Z" },
    { lama: true, baru: false, oleh_nama: null, at: "2026-12-04T02:00:00Z" },
  ] }));
  expect(html).toContain("data-riwayat-sakelar"); expect(html).toContain("Owner Kamo menyalakan"); expect(html).toContain("Sistem / database mematikan");
  expect(view(info())).not.toContain("data-riwayat-sakelar");
  expect(view(info({ riwayat_sakelar: [] }))).not.toContain("data-riwayat-sakelar");
});
