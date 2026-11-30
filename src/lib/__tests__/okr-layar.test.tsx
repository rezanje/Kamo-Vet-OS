// Layar Dashboard OKR & Task Manager: hak akses, angka otomatis ERP, tab, saringan, dan Excel.
import React from "react";
import ExcelJS from "exceljs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { mentah } from "./fixtures/ringkasan-mentah";

const O1 = "a1111111-1111-4111-8111-111111111111";
const O2 = "a2222222-2222-4222-8222-222222222222";
const K1 = "b1111111-1111-4111-8111-111111111111";
const st = vi.hoisted(() => ({
  role: "OWNER", aktif: true, rpc: vi.fn(),
  tabel: {} as Record<string, Record<string, unknown>[]>,
  galatTabel: null as string | null,
}));

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/tanggal", () => ({ hariIniWIB: () => "2026-11-10" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => {
  const buat = (nama: string) => {
    const filter: [string, unknown][] = [];
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filter.push([k, v]); return q; },
      in: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: { role: st.role, is_active: st.aktif }, error: null }),
      then: (ok: (v: unknown) => unknown) => {
        if (st.galatTabel === nama) return Promise.resolve({ data: null, error: { message: "boom" } }).then(ok);
        const data = (st.tabel[nama] ?? []).filter((r) => filter.every(([k, v]) => String(r[k]) === String(v)));
        return Promise.resolve({ data, error: null }).then(ok);
      },
    };
    return q;
  };
  return { auth: { getUser: async () => ({ data: { user: { id: "u" } } }) }, from: buat, rpc: st.rpc };
} }));

import Page from "../../app/(app)/laporan/okr/page";
import { GET } from "../../app/(app)/laporan/okr/unduh/route";

const render = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));

beforeEach(() => {
  st.role = "OWNER"; st.aktif = true; st.galatTabel = null;
  st.rpc.mockReset();
  st.rpc.mockImplementation(async () => ({ data: mentah(), error: null }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  st.tabel = {
    okr_objectives: [
      { id: O1, tahun: 2026, bulan: 11, unit: "ALL PETSHOP", objective: "Rata - rata transaksi / Customer", nilai_awal: 100000, target: 120000, nilai_manual: 67734, sumber: "petshop_rata_trx", urutan: 1 },
      { id: O2, tahun: 2026, bulan: 11, unit: "GROUP", objective: "Cost Rasio", nilai_awal: 50, target: 60, nilai_manual: 55, sumber: "manual", urutan: 2 },
    ],
    okr_key_results: [
      { id: K1, objective_id: O1, unit: "ALL PETSHOP", key_result: "Transaksi per hari, semua petshop", nilai_awal: 0, target: 2, nilai_manual: 1, sumber: "petshop_trx_per_hari", urutan: 1 },
    ],
    okr_tasks: [
      { id: "t1", tahun: 2026, bulan: 11, key_result_id: K1, kode_kr_lama: null, tugas: "Promo 11.11", pic: "Andri", status: "Selesai", tenggat: "2026-11-05", tenggat_teks: null, laporan: "B1G1 selesai", tautan: "https://drive.google.com/x", urutan: 1 },
      { id: "t2", tahun: 2026, bulan: 11, key_result_id: null, kode_kr_lama: "KR-1790826979445", tugas: "Audit grooming", pic: "Faizal", status: "Dalam Proses", tenggat: "2026-11-08", tenggat_teks: null, laporan: null, tautan: null, urutan: 2 },
      { id: "t3", tahun: 2026, bulan: 11, key_result_id: null, kode_kr_lama: null, tugas: "Rekap mingguan", pic: "Faizal", status: "Belum Dimulai", tenggat: null, tenggat_teks: "Setiap Senin", laporan: null, tautan: null, urutan: 3 },
    ],
  };
});

it("peran tanpa hak (STAFF/DOCTOR/ADMIN_ONLINE/nonaktif) hanya melihat penolakan, database OKR tidak dibaca", async () => {
  for (const [role, aktif] of [["STAFF", true], ["DOCTOR", true], ["ADMIN_ONLINE", true], ["OWNER", false]] as const) {
    st.role = role; st.aktif = aktif;
    const h = await render();
    expect(h).toContain("hanya untuk Owner, Admin, Admin Umum, dan Finance");
    expect(h).not.toContain("Rata - rata transaksi");
    expect(st.rpc).not.toHaveBeenCalled();
  }
});

it("Dashboard: angka ERP otomatis (Petshop omzet ÷ transaksi), progres, rekap tugas & PIC; satu panggilan ringkasan bulan berjalan", async () => {
  const h = await render({ tahun: "2026", bulan: "11" });
  expect(h).toContain("Dashboard OKR &amp; Task Manager");
  expect(h).toContain("Rp 110.000");          // 1.100.000 ÷ 10 transaksi Petshop
  expect(h).toContain("50,00%");               // (110.000 − 100.000) ÷ (120.000 − 100.000)
  expect(h).toContain("ERP");
  expect(h).toContain("Hari berjalan: <b>10</b> / 30");
  expect(h).toContain("1 / 3");                // tugas selesai
  expect(h).toContain("Faizal");
  expect(st.rpc).toHaveBeenCalledTimes(1);
  expect(st.rpc).toHaveBeenCalledWith("dashboard_ringkasan_transaksi", { p_dari: "2026-11-01", p_sampai: "2026-11-10", p_cabang: null });
});

it("OKR Target: start/target/current, sumber ERP, manual tetap; form tambah & edit", async () => {
  const h = await render({ tahun: "2026", bulan: "11", tab: "okr" });
  expect(h).toContain("Target general OKR bulanan per unit");
  expect(h).toContain("Petshop · rata-rata belanja per transaksi");
  expect(h).toContain("Cost Rasio");
  expect(h).toContain("55");
  expect(h).not.toContain("Tambah objective");
  expect(await render({ tahun: "2026", bulan: "11", tab: "okr", ubah: "baru" })).toContain("Tambah objective");
  const edit = await render({ tahun: "2026", bulan: "11", tab: "okr", ubah: O2 });
  expect(edit).toContain("Ubah objective");
  expect(edit).toContain('value="Cost Rasio"');
});

it("Key Result: dikelompokkan per objective, per hari dibagi hari berjalan, jumlah tugas", async () => {
  const h = await render({ tahun: "2026", bulan: "11", tab: "kr" });
  expect(h).toContain("Transaksi per hari, semua petshop");
  expect(h).toContain("<b>1</b>");             // 10 transaksi ÷ 10 hari
  expect(h).toContain("1/1");                  // tugas selesai/total KR ini
});

it("Task: saringan PIC & lewat deadline, KR lama, link bukti, tenggat berulang", async () => {
  const semua = await render({ tahun: "2026", bulan: "11", tab: "tugas" });
  expect(semua).toContain("(3 dari 3)");
  expect(semua).toContain("(KR lama KR-1790826979445)");
  expect(semua).toContain('href="https://drive.google.com/x"');
  expect(semua).toContain("Setiap Senin");
  expect(semua).toContain("· telat");
  const faizal = await render({ tahun: "2026", bulan: "11", tab: "tugas", pic: "Faizal" });
  expect(faizal).toContain("(2 dari 3)");
  expect(faizal).not.toContain("Promo 11.11");
  const telat = await render({ tahun: "2026", bulan: "11", tab: "tugas", status: "telat" });
  expect(telat).toContain("(1 dari 3)");
  expect(telat).toContain("Audit grooming");
});

it("galat ringkasan tidak menjatuhkan halaman: angka manual dipakai dengan keterangan", async () => {
  st.rpc.mockImplementation(async () => ({ data: null, error: { code: "XX000", message: "boom" } }));
  const h = await render({ tahun: "2026", bulan: "11", tab: "okr" });
  expect(h).toContain("angka manual dipakai sementara");
  expect(h).toContain("67.734");
});

it("FINANCE/ADMIN_UMUM/ADMIN boleh; tabel gagal dibaca = pesan, bukan halaman rusak", async () => {
  for (const role of ["FINANCE", "ADMIN_UMUM", "ADMIN"]) { st.role = role; expect(await render()).toContain("Dashboard OKR &amp; Task Manager"); }
  st.galatTabel = "okr_objectives";
  expect(await render()).toContain("Dashboard OKR belum dapat dimuat");
});

it("Excel bulan ini: lembar OKR / Key Result / Task dengan angka berjalan & progres; peran lain 403", async () => {
  const res = await GET(new Request("http://x/laporan/okr/unduh?tahun=2026&bulan=11"));
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Disposition")).toContain("okr-2026-11.xlsx");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  expect(wb.worksheets.map((w) => w.name)).toEqual(["OKR", "Key Result", "Task", "Keterangan"]);
  const okr = wb.getWorksheet("OKR")!;
  expect(okr.getRow(2).getCell(4).value).toBe("Rata - rata transaksi / Customer");
  expect(okr.getRow(2).getCell(7).value).toBe(110000);
  expect(okr.getRow(2).getCell(8).value).toBe(50);
  expect(wb.getWorksheet("Task")!.rowCount).toBe(4);
  st.role = "STAFF";
  expect((await GET(new Request("http://x/laporan/okr/unduh?tahun=2026&bulan=11"))).status).toBe(403);
});
