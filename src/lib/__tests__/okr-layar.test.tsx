import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: true as boolean,
  rpc: [] as { name: string; args: Record<string, unknown> }[],
  out: {} as Record<string, { data: unknown; error: null | { message: string } }>,
  revalidated: [] as string[],
}));
class Pindah extends Error { constructor(public url: string) { super(url); } }
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { state.revalidated.push(p); } }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Pindah(u); }, useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/okr", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string; prefetch?: boolean }>) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user ? { id: "99999999-9999-4999-8999-999999999999" } : null }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [{ id: "c1", code: "TKI", name: "Petshop TKI" }], error: null }) }) }) }),
    rpc: async (name: string, args: Record<string, unknown>) => { state.rpc.push({ name, args }); return state.out[name] ?? { data: null, error: null }; },
  }),
}));

import OkrPage from "@/app/(app)/okr/page";
import SalinPage from "@/app/(app)/okr/salin/page";
import BaruPage from "@/app/(app)/okr/baru/page";
import KrPage from "@/app/(app)/okr/kr/[id]/page";
import * as aksi from "@/app/(app)/okr/actions";
import { FormItem } from "@/components/okr/OkrUi";
import { bacaItem } from "@/lib/okr";

const O = "11111111-1111-4111-8111-111111111111", K = "22222222-2222-4222-8222-222222222222", T = "33333333-3333-4333-8333-333333333333", K2 = "55555555-5555-4555-8555-555555555555", KEY = "44444444-4444-4444-8444-444444444444";
const html = (n: React.ReactElement) => renderToStaticMarkup(n);
const sp = (o: Record<string, string> = {}) => Promise.resolve(o);
const kr = (o: Record<string, unknown> = {}) => ({ id: K, tipe: "kr", nama: "Transaksi per hari <b>x</b>", bulan: "2026-11-01", satuan: "transaksi", arah: "naik", jenis: "level", start_value: 458, target_value: 518, nilai: 488, sumber: "otomatis",
  nilai_otomatis: 488, tanggal_nilai: "2026-11-15", progres_mentah: 50, progres: 50, target_berjalan: 488, warna: "hijau", metric_key: "petshop_trx_per_hari", tren: [{ t: "2026-11-14", v: 470 }, { t: "2026-11-15", v: 488 }], arsip: false, tugas: { total: 3, selesai: 1 }, pic_label: "ANDRI", ...o });
const bulan = (objs: unknown[] = [{ id: O, tipe: "objective", nama: "Rata-rata transaksi", unit: "ALL_PETSHOP", bulan: "2026-11-01", satuan: "rupiah", arah: "naik", jenis: "level", start_value: 60000, target_value: 71000, nilai: 67734, sumber: "manual", progres_mentah: 70, progres: 70, target_berjalan: 65000, warna: "kuning", tren: [], arsip: false, krs: [kr()] }]) =>
  ({ data: { bulan: "2026-11-01", hari_ini: "2026-11-15", hari_berjalan: 15, hari_bulan: 30, objectives: objs }, error: null });
const akses = (lihat: boolean, kelola: boolean) => ({ data: { lihat, kelola, peran: "ADMIN" }, error: null });

beforeEach(() => {
  state.user = true; state.rpc = []; state.revalidated = [];
  state.out = { okr_akses: akses(true, true), okr_bulan: bulan(), okr_bulan_daftar: { data: [{ bulan: "2026-11-01", objective: 1, kr: 1 }], error: null }, okr_tugas_saya: { data: [], error: null },
    okr_metrik_katalog: { data: [{ key: "petshop_trx_per_hari", label: "Transaksi Petshop per hari", satuan: "transaksi", jenis: "level", unit: "PETSHOP", cabang: true, param: null, definisi: "Jumlah dokumen dibagi hari.", rilis: 1 }], error: null },
    okr_pic_pilihan: { data: [{ id: "99999999-9999-4999-8999-999999999999", nama: "Andri", peran: "OWNER" }], error: null } };
});
async function jatuh(fn: () => Promise<void>): Promise<string> {
  try { await fn(); } catch (e) { if (e instanceof Pindah) return e.url; throw e; }
  return "(tidak berpindah)";
}
const form = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x); return f; };
const panggilan = (n: string) => state.rpc.filter((r) => r.name === n);

describe("halaman OKR", () => {
  it("pemegang kelola melihat Objective, KR, tombol kelola, badge Otomatis, progres dan 'seharusnya hari ini'", async () => {
    const h = html(await OkrPage({ searchParams: sp({ bulan: "2026-11" }) }));
    expect(h).toContain("Rata-rata transaksi"); expect(h).toContain("Transaksi per hari &lt;b&gt;x&lt;/b&gt;"); expect(h).not.toContain("<b>x</b>");
    expect(h).toContain("Otomatis"); expect(h).toContain("Manual"); expect(h).toContain("Perbarui dari data sistem"); expect(h).toContain("Objective baru"); expect(h).toContain("Salin dari bulan lalu");
    expect(h).toContain("Seharusnya hari ini"); expect(h).toContain("role=\"progressbar\""); expect(h).toContain("Rp 67.734"); expect(h).toContain("tampilkan arsip");
    expect(h).toContain("Hari ke-15 dari 30");
  });
  it("peran hanya-lihat: tombol kelola dan opsi arsip disembunyikan", async () => {
    state.out.okr_akses = akses(true, false);
    const h = html(await OkrPage({ searchParams: sp({ bulan: "2026-11" }) }));
    expect(h).toContain("Rata-rata transaksi"); expect(h).not.toContain("Objective baru"); expect(h).not.toContain("Salin dari bulan lalu"); expect(h).not.toContain("tampilkan arsip");
    expect(h).toContain("Perbarui dari data sistem");
  });
  it("tanpa hak lihat: pesan akses, tanpa membaca data OKR", async () => {
    state.out.okr_akses = akses(false, false);
    const h = html(await OkrPage({ searchParams: sp() }));
    expect(h).toContain("belum punya akses"); expect(panggilan("okr_bulan")).toHaveLength(0);
  });
  it("tanpa sesi: dianggap tanpa akses", async () => {
    state.user = false;
    expect(html(await OkrPage({ searchParams: sp() }))).toContain("belum punya akses"); expect(panggilan("okr_akses")).toHaveLength(0);
  });
  it("keadaan kosong: bulan tanpa OKR (kelola dan hanya-lihat)", async () => {
    state.out.okr_bulan = bulan([]);
    expect(html(await OkrPage({ searchParams: sp({ bulan: "2026-12" }) }))).toContain("Buat Objective baru, atau salin dari bulan lalu");
    state.out.okr_akses = akses(true, false);
    expect(html(await OkrPage({ searchParams: sp({ bulan: "2026-12" }) }))).toContain("Minta Owner/Admin menambahkannya");
  });
  it("galat database ditampilkan tanpa menjatuhkan halaman (pesan tanpa kode)", async () => {
    state.out.okr_bulan = { data: null, error: { message: "OKR_BULAN: bulan wajib diisi." } };
    const h = html(await OkrPage({ searchParams: sp() }));
    expect(h).toContain("bulan wajib diisi."); expect(h).not.toContain("OKR_BULAN");
  });
  it("Admin Online (ditolak database) tidak melihat data", async () => {
    state.out.okr_akses = { data: null, error: { message: "ADMIN_ONLINE_FUNCTION_DENIED" } };
    const h = html(await OkrPage({ searchParams: sp() }));
    expect(h).toContain("belum punya akses"); expect(panggilan("okr_bulan")).toHaveLength(0);
  });
  it("bulan/unit liar di alamat dibuang ke bawaan; arsip hanya untuk pemegang kelola", async () => {
    await OkrPage({ searchParams: sp({ bulan: "zzz", unit: "HACK", arsip: "1" }) });
    const a = panggilan("okr_bulan")[0].args; expect(a.p_unit).toBeNull(); expect(String(a.p_bulan)).toMatch(/^\d{4}-\d{2}-01$/); expect(a.p_arsip).toBe(true);
    state.rpc = []; state.out.okr_akses = akses(true, false);
    await OkrPage({ searchParams: sp({ arsip: "1" }) });
    expect(panggilan("okr_bulan")[0].args.p_arsip).toBe(false);
  });
  it("tugas saya tampil dengan form status+report (mode pic)", async () => {
    state.out.okr_tugas_saya = { data: [{ id: T, kr_id: K, kr: "Transaksi per hari", bulan: "2026-11-01", judul: "Kunjungan toko", status: "Berjalan", deadline: "2026-11-20", report: null }, { id: "t2", kr_id: K, kr: "Transaksi per hari", bulan: "2026-11-01", judul: "Sudah beres", status: "Selesai", deadline: null, report: null }], error: null };
    const h = html(await OkrPage({ searchParams: sp({ bulan: "2026-11" }) }));
    expect(h).toContain("Tugas saya (1 belum selesai)"); expect(h).toContain("Kunjungan toko"); expect(h).not.toContain("Sudah beres"); expect(h).toContain('name="mode" value="pic"');
  });
  it("pesan sukses/galat dari alamat ditampilkan sebagai teks (bukan HTML)", async () => {
    const h = html(await OkrPage({ searchParams: sp({ error: "<img src=x onerror=1>", success: "ok" }) }));
    expect(h).toContain("&lt;img"); expect(h).not.toContain("<img src=x");
  });
});

describe("halaman Objective baru dan Salin", () => {
  it("Objective baru: tanpa hak kelola ditolak tanpa memuat katalog", async () => {
    state.out.okr_akses = akses(true, false);
    expect(html(await BaruPage({ searchParams: sp({ bulan: "2026-11" }) }))).toContain("Hanya Owner, Admin, Admin Umum");
    expect(panggilan("okr_metrik_katalog")).toHaveLength(0);
  });
  it("Objective baru: form memuat unit, sumber nilai, katalog dan cabang", async () => {
    const h = html(await BaruPage({ searchParams: sp({ bulan: "2026-11", unit: "ALL_KLINIK" }) }));
    expect(h).toContain("Objective baru — November 2026"); expect(h).toContain("Semua Klinik"); expect(h).toContain("Transaksi Petshop per hari"); expect(h).toContain("TKI"); expect(h).toContain("Manual (diisi tangan)");
  });
  it("Salin: usulan awal/target bisa diedit; tanpa kelola ditolak", async () => {
    const h = html(await SalinPage({ searchParams: sp({ ke: "2026-12", dari: "2026-11" }) }));
    expect(h).toContain("Salin November 2026 → Desember 2026"); expect(h).toContain(`name="start_${O}"`); expect(h).toContain(`name="target_${K}"`); expect(h).toContain("salin tugas yang belum selesai");
    state.out.okr_akses = akses(true, false);
    expect(html(await SalinPage({ searchParams: sp({ ke: "2026-12" }) }))).toContain("Hanya pemegang hak");
  });
});

describe("halaman Key Result", () => {
  const detail = (o: Record<string, unknown> = {}) => ({ data: { item: kr(), objective: { id: O, nama: "Rata-rata transaksi", unit: "ALL_PETSHOP", bulan: "2026-11-01", arsip: false },
    tugas: [{ id: T, kr_id: K, judul: "Kunjungan toko", pic_user_id: "99999999-9999-4999-8999-999999999999", pic_label: "ANDRI", status: "Belum", deadline: "2026-11-20", report: null, nilai_aktivitas: 5, archived_at: null }],
    snapshot: [{ tanggal: "2026-11-15", nilai: 488, otomatis: 488, sumber: "otomatis", start: 458, target: 518 }], riwayat: [{ id: 1, objek: "kr", objek_id: K, aksi: "ubah", kolom: "target_value", nilai_lama: "500", nilai_baru: "518", alasan: "naikkan", actor_nama: "Andri", at: "2026-11-10T03:00:00Z" }], ...o }, error: null });
  it("kelola: tugas dengan form lengkap, ubah KR, nilai manual (timpa), arsip, riwayat dengan pelaku", async () => {
    state.out.okr_detail = detail();
    const h = html(await KrPage({ params: Promise.resolve({ id: K }), searchParams: sp() }));
    expect(h).toContain("Timpa nilai otomatis dengan nilai manual"); expect(h).toContain("Kunjungan toko"); expect(h).toContain('name="judul"'); expect(h).toContain("Tambah tugas"); expect(h).toContain("Arsipkan Key Result");
    expect(h).toContain("target_value: 500 → 518"); expect(h).toContain("Andri"); expect(h).toContain("alasan: naikkan"); expect(h).toContain("Nilai per hari"); expect(h).toContain("Definisi: Jumlah dokumen dibagi hari.");
  });
  it("hanya-lihat dan PIC tugas: form sempit (status+report), tanpa tambah/ubah/arsip", async () => {
    state.out.okr_akses = akses(true, false); state.out.okr_detail = detail();
    const h = html(await KrPage({ params: Promise.resolve({ id: K }), searchParams: sp() }));
    expect(h).toContain('name="mode" value="pic"'); expect(h).not.toContain('name="judul"'); expect(h).not.toContain("Tambah tugas"); expect(h).not.toContain("Arsipkan"); expect(h).not.toContain("Ubah Key Result"); expect(h).not.toContain("Timpa nilai");
  });
  it("hanya-lihat dan bukan PIC: tidak ada form tugas sama sekali", async () => {
    state.out.okr_akses = akses(true, false);
    state.out.okr_detail = detail({ tugas: [{ id: T, kr_id: K, judul: "Tugas orang lain", pic_user_id: "88888888-8888-4888-8888-888888888888", pic_label: "FAIZAL", status: "Belum", deadline: null, report: "laporan", nilai_aktivitas: null, archived_at: null }] });
    const h = html(await KrPage({ params: Promise.resolve({ id: K }), searchParams: sp() }));
    expect(h).toContain("Tugas orang lain"); expect(h).toContain("laporan"); expect(h).not.toContain('name="status"');
  });
  it("id bukan uuid ditolak tanpa memanggil database", async () => {
    expect(html(await KrPage({ params: Promise.resolve({ id: "bukan-uuid" }), searchParams: sp() }))).toContain("tidak dikenal"); expect(state.rpc).toHaveLength(0);
  });
  it("badge 'Ditimpa manual' dan 'belum ada data' untuk KR otomatis tanpa snapshot", async () => {
    state.out.okr_detail = detail({ item: kr({ sumber: "ditimpa", manual_value: 500, manual_note: "koreksi" }) });
    expect(html(await KrPage({ params: Promise.resolve({ id: K }), searchParams: sp() }))).toContain("Ditimpa manual");
    state.out.okr_detail = detail({ item: kr({ nilai: null, nilai_otomatis: null, progres: null, progres_mentah: null, warna: "abu", tren: [] }), snapshot: [] });
    const h = html(await KrPage({ params: Promise.resolve({ id: K }), searchParams: sp() }));
    expect(h).toContain("belum ada data"); expect(h).toContain("Belum ada snapshot");
  });
});

describe("form Objective/KR", () => {
  it("edit: nilai terisi, metrik terpilih, cabang tercentang; baru: unit dipilih", () => {
    const item = bacaItem(kr({ metric_cabang_ids: ["c1"], metric_param: 5 }));
    const h = html(<FormItem tipe="kr" item={item} bulan="2026-11-01" katalog={[{ key: "petshop_trx_per_hari", label: "Transaksi Petshop per hari", satuan: "transaksi", jenis: "level", unit: "PETSHOP", cabang: true, param: null, definisi: "d", rilis: 1 }]} cabang={[{ id: "c1", code: "TKI", name: "x" }]} pic={[]} kembali="/okr" kunci={KEY} />);
    expect(h).toContain('value="458"'); expect(h).toContain('value="518"'); expect(h).toContain("Simpan perubahan"); expect(h).toContain(`name="id" value="${K}"`); expect(h.match(/<input[^>]*name="cabang"[^>]*>/)?.[0]).toContain("checked");
    expect(h).toContain("Alasan perubahan");
  });
});

describe("aksi: validasi sebelum database, pemetaan argumen, penolakan lewat alamat", () => {
  const dasar = { request_key: KEY, kembali: "/okr?bulan=2026-11", bulan: "2026-11-01", nama: "Transaksi per hari", satuan: "transaksi", arah: "naik", jenis: "level", start: "458", target: "518", sumber: "manual", pic: "", pic_label: "ANDRI" };
  it("objective baru: kirim bulan+unit; berhasil pindah ke halaman Objective", async () => {
    state.out.okr_objective_simpan = { data: { id: O, revision: 0 }, error: null };
    const u = await jatuh(() => aksi.simpanObjective(form({ ...dasar, unit: "ALL_PETSHOP" })));
    expect(u).toMatch(new RegExp(`^/okr/objective/${O}\\?success=`));
    const a = panggilan("okr_objective_simpan")[0].args; expect(a.p_id).toBeNull(); expect(a.p_request_key).toBe(KEY);
    expect(a.p_data).toMatchObject({ bulan: "2026-11-01", unit: "ALL_PETSHOP", nama: "Transaksi per hari", start_value: 458, target_value: 518, metric_key: null, pic_label: "ANDRI" });
  });
  it("edit: tidak mengirim bulan/unit; alasan ikut", async () => {
    state.out.okr_objective_simpan = { data: { id: O, revision: 1 }, error: null };
    await jatuh(() => aksi.simpanObjective(form({ ...dasar, id: O, unit: "ALL_KLINIK", alasan: "target naik" })));
    const a = panggilan("okr_objective_simpan")[0].args; expect(a.p_id).toBe(O); expect(a.p_alasan).toBe("target naik"); expect(a.p_data).not.toHaveProperty("bulan"); expect(a.p_data).not.toHaveProperty("unit");
  });
  it("angka bahasa Indonesia dibaca benar", async () => {
    state.out.okr_kr_simpan = { data: { id: K, revision: 0 }, error: null };
    await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, start: "26.400.000", target: "35,5", satuan: "rupiah", arah: "turun" })));
    expect(panggilan("okr_kr_simpan")[0].args.p_data).toMatchObject({ start_value: 26400000, target_value: 35.5 });
  });
  it("target = awal, angka sampah, arah salah, nama pendek: ditolak SEBELUM database", async () => {
    for (const [o, pesan] of [[{ target: "458" }, /berbeda/], [{ target: "abc" }, /valid/], [{ start: "100", target: "80" }, /Arah naik/], [{ nama: "a" }, /Nama/], [{ start: "" }, /awal wajib/i]] as [Record<string, string>, RegExp][]) {
      const u = await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, ...o })));
      expect(decodeURIComponent(u.replace(/\+/g, " ")), JSON.stringify(o)).toMatch(pesan); expect(u).toContain("error=");
    }
    expect(state.rpc).toHaveLength(0);
  });
  it("sumber otomatis wajib metrik; manual membuang metrik/cabang/periode", async () => {
    let u = await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, sumber: "otomatis", metric_key: "" })));
    expect(u).toContain("error="); expect(state.rpc).toHaveLength(0);
    state.out.okr_kr_simpan = { data: { id: K, revision: 0 }, error: null };
    await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, sumber: "manual", metric_key: "petshop_trx_per_hari", cabang: ["c1"], dari: "2026-11-08" })));
    expect(panggilan("okr_kr_simpan")[0].args.p_data).toMatchObject({ metric_key: null, metric_cabang_ids: null, periode_dari: null });
    state.rpc = [];
    await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, sumber: "otomatis", metric_key: "petshop_trx_per_hari", cabang: ["11111111-1111-4111-8111-111111111111"], dari: "2026-11-08", sampai: "2026-11-21" })));
    expect(panggilan("okr_kr_simpan")[0].args.p_data).toMatchObject({ metric_key: "petshop_trx_per_hari", metric_cabang_ids: ["11111111-1111-4111-8111-111111111111"], periode_dari: "2026-11-08", periode_sampai: "2026-11-21" });
    u = await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, sumber: "otomatis", metric_key: "x", cabang: ["bukan-uuid"] })));
    expect(u).toContain("error=");
  });
  it("penolakan database (peran tanpa hak, Admin Online) kembali lewat alamat dengan pesan Indonesia", async () => {
    state.out.okr_kr_simpan = { data: null, error: { message: "OKR_DITOLAK: butuh hak okr.kelola." } };
    expect(decodeURIComponent((await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O })))).replace(/\+/g, " "))).toContain("butuh hak okr.kelola.");
    state.out.okr_kr_simpan = { data: null, error: { message: "ADMIN_ONLINE_FUNCTION_DENIED" } };
    expect(decodeURIComponent((await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O })))).replace(/\+/g, " "))).toContain("Admin Online");
  });
  it("tanpa sesi: tidak memanggil database", async () => {
    state.user = false;
    const u = await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O })));
    expect(u).toContain("error="); expect(state.rpc).toHaveLength(0);
  });
  it("kunci permintaan hilang/rusak dan alamat kembali jahat ditolak", async () => {
    let u = await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, request_key: "x" }))); expect(u).toContain("error=");
    u = await jatuh(() => aksi.simpanKr(form({ ...dasar, induk: O, kembali: "https://evil.test", start: "5", target: "5" }))); expect(u.startsWith("/okr")).toBe(true);
    expect(state.rpc).toHaveLength(0);
  });
  it("tugas PIC (mode pic) hanya mengirim status+report; kelola mengirim semua kolom", async () => {
    state.out.okr_tugas_simpan = { data: { id: T, revision: 1 }, error: null };
    await jatuh(() => aksi.simpanTugas(form({ request_key: KEY, kembali: `/okr/kr/${K}`, id: T, kr_id: K, mode: "pic", status: "Selesai", report: "sudah", judul: "diubah", pic: O, deadline: "2026-01-01" })));
    const a = panggilan("okr_tugas_simpan")[0].args; expect(Object.keys(a.p_data as object).sort()).toEqual(["report", "status"]); expect(a.p_kr_id).toBeNull();
    state.rpc = [];
    await jatuh(() => aksi.simpanTugas(form({ request_key: KEY, kembali: `/okr/kr/${K}`, kr_id: K, judul: "Kunjungan", status: "Belum", deadline: "2026-11-20", nilai: "5", pic_label: "FAIZAL" })));
    const b = panggilan("okr_tugas_simpan")[0].args; expect(b.p_id).toBeNull(); expect(b.p_kr_id).toBe(K); expect(b.p_data).toMatchObject({ judul: "Kunjungan", deadline: "2026-11-20", nilai_aktivitas: 5, pic_label: "FAIZAL" });
  });
  it("tugas: status/tenggat/nilai/judul tidak valid ditolak sebelum database", async () => {
    for (const o of [{ status: "Batal" }, { deadline: "2026-02-30" }, { nilai: "x" }, { judul: "a" }] as Record<string, string>[]) {
      const u = await jatuh(() => aksi.simpanTugas(form({ request_key: KEY, kembali: "/okr", kr_id: K, judul: "Kunjungan", status: "Belum", ...o }))); expect(u, JSON.stringify(o)).toContain("error=");
    }
    expect(state.rpc).toHaveLength(0);
  });
  it("arsip dan pulihkan (bukan hapus permanen)", async () => {
    state.out.okr_arsip = { data: { id: K, arsip: true }, error: null };
    let u = await jatuh(() => aksi.arsipkan(form({ request_key: KEY, kembali: "/okr", tipe: "kr", id: K, alasan: "tidak dipakai" })));
    expect(decodeURIComponent(u.replace(/\+/g, " "))).toContain("Diarsipkan"); expect(panggilan("okr_arsip")[0].args).toMatchObject({ p_tipe: "kr", p_arsip: true, p_alasan: "tidak dipakai" });
    state.rpc = [];
    u = await jatuh(() => aksi.arsipkan(form({ request_key: KEY, kembali: "/okr", tipe: "kr", id: K, pulihkan: "1" })));
    expect(panggilan("okr_arsip")[0].args.p_arsip).toBe(false);
    state.rpc = [];
    u = await jatuh(() => aksi.arsipkan(form({ request_key: KEY, kembali: "/okr", tipe: "pelanggan", id: K }))); expect(u).toContain("error="); expect(state.rpc).toHaveLength(0);
  });
  it("nilai manual: angka valid, catatan; kosongkan = kembali ke otomatis; sampah ditolak", async () => {
    state.out.okr_nilai_manual = { data: {}, error: null };
    await jatuh(() => aksi.simpanNilaiManual(form({ request_key: KEY, kembali: "/okr", tipe: "kr", id: K, nilai: "1,54", catatan: "dari laporan" })));
    expect(panggilan("okr_nilai_manual")[0].args).toMatchObject({ p_tipe: "kr", p_id: K, p_nilai: 1.54, p_catatan: "dari laporan" });
    state.rpc = [];
    await jatuh(() => aksi.simpanNilaiManual(form({ request_key: KEY, kembali: "/okr", tipe: "kr", id: K, hapus: "1" })));
    expect(panggilan("okr_nilai_manual")[0].args.p_nilai).toBeNull();
    state.rpc = [];
    for (const nilai of ["", "abc"]) expect(await jatuh(() => aksi.simpanNilaiManual(form({ request_key: KEY, kembali: "/okr", tipe: "kr", id: K, nilai })))).toContain("error=");
    expect(state.rpc).toHaveLength(0);
  });
  it("perbarui dari data sistem (semua item bulan) dan pembaruan otomatis harian", async () => {
    state.out.okr_perbarui = { data: { tanggal: "2026-11-15", diperbarui: 9, belum_ada_data: 2, dilewati: 0 }, error: null };
    const u = await jatuh(() => aksi.perbaruiBulan(form({ request_key: KEY, kembali: "/okr?bulan=2026-11", bulan: "2026-11-01" })));
    expect(decodeURIComponent(u.replace(/\+/g, " "))).toContain("9 item"); expect(panggilan("okr_perbarui")[0].args).toMatchObject({ p_bulan: "2026-11-01", p_ids: null });
    state.rpc = [];
    expect(await aksi.perbaruiOtomatis("2026-11-01")).toEqual({ ok: true, diperbarui: 9 });
    expect(await aksi.perbaruiOtomatis("ngawur")).toEqual({ ok: false }); expect(state.rpc).toHaveLength(1);
    state.out.okr_perbarui = { data: null, error: { message: "OKR_CABANG_PARSIAL: x" } };
    expect(await aksi.perbaruiOtomatis("2026-11-01")).toEqual({ ok: false });
  });
  it("salin: susun item Objective/KR dengan target baru; kosong ditolak; bulan sama ditolak", async () => {
    state.out.okr_salin_bulan = { data: { bulan: "2026-12-01", objective: 1, kr: 1, tugas: 2, sudah_ada: 0 }, error: null };
    const u = await jatuh(() => aksi.salinBulan(form({ request_key: KEY, kembali: "/okr/salin", dari: "2026-11", ke: "2026-12", obj: [O], [`start_${O}`]: "67734", [`target_${O}`]: "72.000", [`kr_${O}`]: [K, K2], [`start_${K}`]: "448", [`target_${K}`]: "500", [`tugas_${K}`]: "1", [`start_${K2}`]: "10", [`target_${K2}`]: "20" })));
    expect(u).toMatch(/^\/okr\?bulan=2026-12&success=/);
    expect(panggilan("okr_salin_bulan")[0].args).toMatchObject({ p_dari: "2026-11-01", p_ke: "2026-12-01", p_items: [{ objective_id: O, start_value: 67734, target_value: 72000, krs: [{ kr_id: K, start_value: 448, target_value: 500, tugas: true }, { kr_id: K2, start_value: 10, target_value: 20, tugas: false }] }] });
    state.rpc = [];
    expect(await jatuh(() => aksi.salinBulan(form({ request_key: KEY, kembali: "/okr/salin", dari: "2026-11", ke: "2026-12" })))).toContain("error=");
    expect(await jatuh(() => aksi.salinBulan(form({ request_key: KEY, kembali: "/okr/salin", dari: "2026-11", ke: "2026-11", obj: [O] })))).toContain("error=");
    expect(await jatuh(() => aksi.salinBulan(form({ request_key: KEY, kembali: "/okr/salin", dari: "2026-11", ke: "2026-12", obj: [O], [`start_${O}`]: "x" })))).toContain("error=");
    expect(state.rpc).toHaveLength(0);
  });
});
