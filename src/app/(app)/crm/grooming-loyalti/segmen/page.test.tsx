// Halaman Segmen Grooming: kartu persen, chip segmen, saringan (formulir GET), daftar, unduhan hanya bila nomor lengkap, galat ramah, halaman di luar jangkauan.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ role: "OWNER" as string | null, rpc: [] as { name: string; args: Record<string, unknown> }[], balas: [] as { data: unknown; error: unknown }[] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.role ? { role: state.role } : null }) }) }) }),
    rpc: async (name: string, args: Record<string, unknown>) => { state.rpc.push({ name, args }); return state.balas.shift() ?? { data: null, error: { code: "XX000", message: "habis" } }; },
  }),
}));

import Page from "./page";

const CAB = "b0000000-0000-4000-8000-000000000002";
const baris = (o: Record<string, unknown> = {}) => ({
  id: "c1", nama: "Rina Sari", hp: "081200000005", stempel: 4, sisa: 1, berhak: false, kartu_mulai: "2026-11-01", kartu_berakhir: "2027-04-30", hampir_kedaluwarsa: false, terakhir_grooming: "2026-12-01",
  cabang_id: CAB, cabang: "Petshop Dua", unit: "keduanya", pernah: true, aktif: true, nota_petshop: 3, nota_klinik: 4, belanja_petshop_90: 150000, belanja_klinik_90: 300000, anjing: 1, kucing: 2, ...o,
});
const jawab = (o: Record<string, unknown> = {}) => ({
  hari: "2026-12-08", ambang: 6, kedaluwarsa_hari: 180, program_aktif: false, peran: "OWNER", nomor_penuh: true,
  ringkasan: { pelanggan_semua: 16277, pelanggan_aktif: 8137, belum_pernah_aktif: 7319, belum_pernah_semua: 15255, pct_belum_aktif: 89.9, pct_belum_semua: 93.7,
    unit: { petshop: { aktif: 6308, belum_pernah: 6158, pct: 97.6 }, klinik: { aktif: 1203, belum_pernah: 825, pct: 68.6 }, keduanya: { aktif: 626, belum_pernah: 336, pct: 53.7 } },
    stempel: { s1: 642, s2: 212, s3: 48, s4: 21, s5_atau_lebih: 20 }, tinggal_1: 21, tinggal_2: 48, tinggal_3: 212, berhak: 20, hampir_kedaluwarsa: 3, aktif_punya_anjing: 237, belum_pernah_punya_anjing: 176, belum_pernah_belanja_3x: 1434 },
  per_cabang: [{ cabang_id: CAB, cabang: "Petshop Dua", cabang_kode: "P2", pelanggan_aktif: 600, belum_pernah: 570, pct_belum: 95, berhak: 1, tinggal_1_sampai_3: 9 }],
  total: 1, halaman: 1, per: 50, baris: [baris()], ...o,
});
const buka = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));

beforeEach(() => { state.role = "OWNER"; state.rpc = []; state.balas = []; });

describe("Segmen Grooming: tampilan", () => {
  it("kartu persen dan angka, chip dengan jumlah, tanda perkiraan karena program belum menyala", async () => {
    state.balas = [{ data: jawab(), error: null }];
    const h = await buka();
    expect(h).toContain("89,9%"); expect(h).toContain("97,6%"); expect(h).toContain("68,6%"); expect(h).toContain("53,7%");
    expect(h).toContain("7.319 orang"); expect(h).toContain("8.137"); expect(h).toContain("16.277");
    expect(h).toContain("tinggal 1: 21"); expect(h).toMatch(/Berhak gratis<b>20<\/b>/); expect(h).toMatch(/Tinggal 3 lagi<b>212<\/b>/);
    expect(h).toContain("Program belum dinyalakan"); expect(h).toContain("perkiraan"); expect(h).toContain("31 Okt 2026");
    expect(h).toMatch(/aria-current="true"[^>]*>Semua pelanggan/);
  });
  it("memanggil SATU RPC dengan saringan dari alamat dan menandai chip aktif; urut bawaan menyesuaikan segmen", async () => {
    state.balas = [{ data: jawab(), error: null }];
    const h = await buka({ segmen: "tinggal_2", cabang: CAB, unit: "klinik", anjing: "ya", cari: "Rina", urut: "nama", hal: "1" });
    expect(state.rpc).toHaveLength(1);
    expect(state.rpc[0]).toEqual({ name: "loyalti_grooming_segmen", args: { p_segmen: "tinggal_2", p_cabang: CAB, p_unit: "klinik", p_anjing: true, p_cari: "Rina", p_urut: "nama", p_halaman: 1, p_per: 50, p_ekspor: false } });
    expect(h).toMatch(/aria-current="true"[^>]*>Tinggal 2 lagi/);
    expect(h).toContain('value="Rina"');
  });
  it("baris: nama menaut ke kartu pelanggan di CRM (nomor penuh + pilih id), nomor tampil, status dan stempel/5", async () => {
    state.balas = [{ data: jawab(), error: null }];
    const h = await buka();
    expect(h).toContain('href="/crm/pelanggan?cari=081200000005&amp;pilih=c1"');
    expect(h).toContain("Rina Sari"); expect(h).toContain("081200000005"); expect(h).toContain("Tinggal 1 lagi"); expect(h).toContain("4/5"); expect(h).toContain("2027-04-30"); expect(h).toContain("Rp 450.000");
    expect(h).toContain("Petshop + klinik");
  });
  it("Finance: nomor tersamar, tautan kartu memakai NAMA, TIDAK ada tombol unduh (hanya penjelasan)", async () => {
    state.role = "FINANCE";
    state.balas = [{ data: jawab({ peran: "FINANCE", nomor_penuh: false, baris: [baris({ hp: "••••0005" })] }), error: null }];
    const h = await buka();
    expect(h).toContain("••••0005"); expect(h).not.toContain("081200000005");
    expect(h).toContain('href="/crm/pelanggan?cari=Rina+Sari&amp;pilih=c1"');
    expect(h).not.toContain("/segmen/unduh"); expect(h).not.toContain("Unduh Excel");
    expect(h).toContain("hanya 4 digit akhir");
  });
  it("Owner: tombol Unduh Excel dan CSV adalah tautan biasa (GET) berisi saringan, tanpa halaman", async () => {
    state.balas = [{ data: jawab({ total: 120 }), error: null }];
    const h = await buka({ segmen: "belum_pernah", unit: "petshop", hal: "2" });
    expect(h).toContain('href="/crm/grooming-loyalti/segmen/unduh?format=xlsx&amp;segmen=belum_pernah&amp;unit=petshop"');
    expect(h).toContain('href="/crm/grooming-loyalti/segmen/unduh?format=csv&amp;segmen=belum_pernah&amp;unit=petshop"');
    expect(h).toContain("nomor HP lengkap");
  });
  it("saringan = formulir GET; tidak ada formulir POST/aksi server, tidak ada tombol hapus/simpan (Enter hanya mencari ulang)", async () => {
    state.balas = [{ data: jawab(), error: null }];
    const h = await buka();
    const forms = h.match(/<form\b[^>]*>/g) ?? [];
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatch(/method="get"/); expect(forms[0]).toContain('action="/crm/grooming-loyalti/segmen"');
    expect(h).not.toMatch(/method="post"/i); expect(h).not.toMatch(/formAction|formaction/);
    expect((h.match(/<button\b[^>]*>/g) ?? []).every((b) => /type="submit"/.test(b))).toBe(true);
    expect(h).not.toMatch(/Hapus|Simpan|Sinkron/);
  });
  it("per cabang: tautan ke daftar belum-pernah-grooming cabang itu; pilihan cabang di saringan", async () => {
    state.balas = [{ data: jawab(), error: null }];
    const h = await buka();
    expect(h).toContain(`href="/crm/grooming-loyalti/segmen?segmen=belum_pernah&amp;cabang=${CAB}"`);
    expect(h).toContain(`<option value="${CAB}"`);
  });
  it("tab Segmen aktif; tab Pengaturan hanya untuk Owner/Admin/Admin Umum", async () => {
    state.balas = [{ data: jawab(), error: null }];
    expect(await buka()).toContain('href="/crm/grooming-loyalti"');
    state.role = "FINANCE"; state.balas = [{ data: jawab(), error: null }];
    const h = await buka();
    expect(h).not.toMatch(/href="\/crm\/grooming-loyalti"[^>]*role="tab"/);
    expect(h).toMatch(/aria-selected="true"[^>]*>(<i[^>]*><\/i>)? Segmen/);
  });
});

describe("Segmen Grooming: galat dan batas", () => {
  it("ditolak database (42501) = pesan ramah tanpa daftar dan tanpa teks database", async () => {
    state.balas = [{ data: null, error: { code: "42501", message: "LG_AKSES: SECRET-DETAIL" } }];
    const h = await buka();
    expect(h).toContain("Owner, Admin, Admin Umum, dan Finance"); expect(h).not.toContain("SECRET"); expect(h).not.toContain("<table");
  });
  it("fungsi belum ada / bentuk jawaban salah / galat lain = pesan ramah", async () => {
    for (const [balas, pesan] of [[{ data: null, error: { code: "PGRST202", message: "x" } }, "belum tersedia"], [{ data: { aneh: 1 }, error: null }, "belum dapat dibaca"], [{ data: null, error: { code: "XX000", message: "SECRET" } }, "belum dapat dibaca"]] as const) {
      state.balas = [balas];
      const h = await buka(); expect(h).toContain(pesan); expect(h).not.toContain("SECRET");
    }
  });
  it("halaman di luar jangkauan: dibuka ulang di halaman 1 (dua panggilan RPC), bukan daftar kosong", async () => {
    state.balas = [{ data: jawab({ total: 30, baris: [] }), error: null }, { data: jawab({ total: 30 }), error: null }];
    const h = await buka({ hal: "9" });
    expect(state.rpc.map((r) => r.args.p_halaman)).toEqual([9, 1]);
    expect(h).toContain("Rina Sari");
  });
  it("daftar kosong: pesan tidak ada pelanggan; paginasi tidak memuat form lompat bersarang", async () => {
    state.balas = [{ data: jawab({ total: 0, baris: [] }), error: null }];
    const h = await buka({ segmen: "berhak" });
    expect(h).toContain("Tidak ada pelanggan yang sesuai saringan"); expect((h.match(/<form\b/g) ?? []).length).toBe(1);
  });
  it("tidak menulis apa pun: hanya RPC loyalti_grooming_segmen dipanggil", async () => {
    state.balas = [{ data: jawab(), error: null }];
    await buka({ segmen: "semua" });
    expect([...new Set(state.rpc.map((r) => r.name))]).toEqual(["loyalti_grooming_segmen"]);
  });
});
