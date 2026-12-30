import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BomLapDokumen } from "@/lib/bahan-operasional-medis-laporan";

const U1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const I1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const state = vi.hoisted(() => ({
  akses: { ok: true, role: "OWNER", lihatNilai: true, branches: [{ id: "b1", name: "Kamo Satu" }], setelan: { aktif: true, beban_code: "740024", peran: ["STAFF"], mundur_hari: 1 }, supabase: {} } as Record<string, unknown>,
  muat: [] as unknown[][], opsi: 0, dokumen: [] as unknown[], jurnal: [] as unknown[] | null, galat: "",
}));
vi.mock("@/lib/bahan-operasional-medis-laporan-server", () => ({
  siapkanLaporanBom: async () => state.akses,
  muatOpsiLaporanBom: async () => { state.opsi++; return { gudang: [{ id: "g1", name: "Gudang Klinik" }], barang: [], pembuat: [] }; },
  muatLaporanBom: async (...a: unknown[]) => { state.muat.push(a); if (state.galat) throw new Error(state.galat); return { dokumen: state.dokumen, gudang: new Map([["g1", "Gudang Klinik"]]), jurnal: state.jurnal, galatJurnal: state.jurnal === null && state.akses.lihatNilai ? "Cek jurnal belum dapat dimuat. Angka laporan tetap lengkap." : "" }; },
}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a> }));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ siap, children, ringkasan, filter, aksi, desc }: { siap: boolean; children?: unknown; ringkasan?: unknown; filter?: unknown; aksi?: unknown; desc?: string }) => <div><p>{desc}</p>{aksi as never}{filter as never}{siap ? <>{ringkasan as never}{children as never}</> : "BELUM"}</div>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <div>{items.map((i) => `${i.label}=${i.nilai}`).join("|")}</div>,
  TabelKosong: ({ pesan }: { pesan: string }) => <tr><td>{pesan}</td></tr>,
}));
import Page from "./page";

const dok = (o: Partial<BomLapDokumen>): BomLapDokumen => ({
  id: "d1", no_dok: "PBO-2612-0001", branch_id: "b1", warehouse_id: "g1", tanggal: "2026-12-10", catatan: "rekap sore", total_nilai: 2000, beban_code: "740024", dibuat_oleh: U1,
  dibuat_nama: "Sinta", created_at: "2026-12-10T08:00:00Z", status: "aktif", batal_nama: null, batal_at: null, batal_alasan: null,
  lines: [{ item_id: I1, nama: "Sarung tangan", satuan: "pcs", qty: 10, qty_dasar: 10, nilai: 2000, kode: "SG-1", unit_dasar: "pcs" }], ...o,
});
const render = async (sp: Record<string, string>) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));
beforeEach(() => {
  state.akses = { ok: true, role: "OWNER", lihatNilai: true, branches: [{ id: "b1", name: "Kamo Satu" }], setelan: { aktif: true, beban_code: "740024", peran: ["STAFF"], mundur_hari: 1 }, supabase: {} };
  state.muat = []; state.opsi = 0; state.galat = "";
  state.dokumen = [dok({}), dok({ id: "d2", no_dok: "PBO-2612-0002", total_nilai: 700, status: "batal", batal_nama: "Reza", batal_alasan: "salah input", lines: [{ item_id: I1, nama: "Sarung tangan", satuan: "pcs", qty: 7, qty_dasar: 7, nilai: 700, kode: "SG-1", unit_dasar: "pcs" }] })];
  state.jurnal = [{ sumber: "bahan-ops-medis", debit: 2700, kredit: 0 }, { sumber: "bahan-ops-medis-batal", debit: 0, kredit: 700 }];
});

describe("gerbang", () => {
  it.each(["login", "akses", "peran"])("ditolak (%s): pemberitahuan, tidak ada data dibaca", async (alasan) => {
    state.akses = { ok: false, alasan };
    const html = await render({ tampil: "1" });
    expect(html).toContain(`data-bom-tolak="${alasan}"`);
    expect(state.muat).toEqual([]);
    expect(state.opsi).toBe(0);
  });
  it("pesan peran menyebut Pengaturan Bahan Operasional Medis", async () => {
    state.akses = { ok: false, alasan: "peran" };
    expect(await render({})).toContain("Pengaturan Bahan Operasional Medis");
  });
  it("sebelum Tampilkan: laporan tidak dibaca (hanya pilihan filter kecil)", async () => {
    const html = await render({});
    expect(html).toContain("BELUM");
    expect(state.muat).toEqual([]);
  });
});

describe("tampilan Owner/Admin/Finance (nilai terlihat)", () => {
  it("filter lengkap tersedia dan bawaan = bulan berjalan penuh, status aktif", async () => {
    const html = await render({});
    for (const n of ["name=\"dari\"", "name=\"sampai\"", "name=\"cabang\"", "name=\"gudang\"", "name=\"barang\"", "name=\"status\"", "name=\"pembuat\""]) expect(html).toContain(n);
    expect(html).toMatch(/name="dari"[^>]*value="\d{4}-\d{2}-01"/);
    expect(html).toContain("Aktif saja");
  });
  it("filter dikirim ke pembaca; kolom, total, rekap, dan cek jurnal tampil; dokumen batal TIDAK tampil bila status aktif", async () => {
    const html = await render({ tampil: "1", dari: "2026-12-01", sampai: "2026-12-31", status: "aktif" });
    expect(state.muat).toHaveLength(1);
    expect((state.muat[0][1] as Record<string, string>)).toMatchObject({ dari: "2026-12-01", sampai: "2026-12-31", status: "aktif", cabang: "" });
    expect(state.muat[0][3]).toBe(true);
    for (const k of ["Tanggal pakai", "No. dokumen", "Cabang", "Gudang", "Barang", "Kode", "Jumlah", "HPP satuan", "Nilai biaya", "Pembuat", "Catatan", "Status"]) expect(html).toContain(k);
    expect(html).toContain("PBO-2612-0001");
    expect(html).not.toContain("PBO-2612-0002");
    expect(html).toContain("Total nilai biaya (aktif)=Rp 2.000");
    expect(html).toContain("Batal (tidak masuk total)=1 dok · Rp 700");
    expect(html).toContain("data-bom-rekap-barang");
    expect(html).toContain("data-bom-rekap-cabang");
    expect(html).toContain("data-bom-total-barang");
    expect(html).toContain("Cek dengan jurnal (akun 740024)");
    expect(html).toContain("Cocok (Rp 0)");
    expect(html).toContain("/laporan/bahan-operasional-medis/unduh?");
    expect(html).toContain("/keuangan/buku-besar?akun=740024");
  });
  it("status 'semua': dokumen batal tampil dengan alasan, tetapi total tetap hanya aktif", async () => {
    const html = await render({ tampil: "1", status: "semua" });
    expect(html).toContain("PBO-2612-0002");
    expect(html).toContain("Batal — salah input (Reza)");
    expect(html).toContain("Total nilai biaya (aktif)=Rp 2.000");
    expect(html).not.toContain("Total nilai biaya (aktif)=Rp 2.700");
    expect(html).toContain("Batal (tidak masuk total)=1 dok · Rp 700");
  });
  it("selisih dengan jurnal ditandai merah dengan angkanya", async () => {
    state.jurnal = [{ sumber: "bahan-ops-medis", debit: 2000, kredit: 0 }];
    const html = await render({ tampil: "1" });
    expect(html).toContain("data-bom-selisih");
    expect(html).toContain("Rp 700");
    expect(html).not.toContain("Cocok (Rp 0)");
  });
  it("jurnal gagal dibaca: laporan utama tetap tampil, kotak cek jurnal menunjukkan galat", async () => {
    state.jurnal = null;
    const html = await render({ tampil: "1" });
    expect(html).toContain("PBO-2612-0001");
    expect(html).toContain("data-bom-cek-jurnal");
  });
  it("galat pembacaan: pesan galat, tanpa tabel angka", async () => {
    state.galat = "Dokumen Bahan Operasional Medis belum dimuat lengkap. Coba muat ulang.";
    const html = await render({ tampil: "1" });
    expect(html).toContain("belum dimuat lengkap");
    expect(html).not.toContain("PBO-2612-0001");
  });
});

describe("tampilan Staf/Dokter (jumlah saja)", () => {
  beforeEach(() => { state.akses = { ...state.akses, role: "STAFF", lihatNilai: false }; state.jurnal = null; });
  it("tanpa HPP, nilai, total rupiah, dan cek jurnal; jumlah tetap ada", async () => {
    const html = await render({ tampil: "1", status: "semua" });
    expect(state.muat[0][3]).toBe(false);
    expect(html).toContain("PBO-2612-0001");
    expect(html).toContain("10 pcs");
    expect(html).not.toContain("HPP satuan");
    expect(html).not.toContain("Nilai biaya");
    expect(html).not.toContain("Rp ");
    expect(html).not.toContain("data-bom-cek-jurnal");
    expect(html).not.toContain("buku-besar");
  });
});
