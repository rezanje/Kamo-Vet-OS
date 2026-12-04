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
const info = (o: Partial<PetugasInfo> = {}): PetugasInfo => ({ wajib: false, boleh_atur: true, petugas: [baris(), baris({ id: "p2", user_id: "u2", nama: "Dimas Cahyana", peran_akun: "STAFF", category_id: "k1", kategori: "Makanan kucing", baris_terkunci: 3 })], ...o });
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
  const html = view(info({ boleh_atur: false }));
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
