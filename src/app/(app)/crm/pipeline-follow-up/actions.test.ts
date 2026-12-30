import { beforeEach, describe, expect, it, vi } from "vitest";

// Aksi "Catat hasil": balasan pelanggan tanpa kontak sebelumnya = DUA catatan berurutan (kontak otomatis, lalu balasan), aturan database tidak dilonggarkan.
type Panggilan = { fn: string; args: Record<string, unknown> };
type Jawab = { data?: unknown; error?: { message?: string; code?: string } | null };
const mock = vi.hoisted(() => ({ calls: [] as { fn: string; args: Record<string, unknown> }[], jawab: (() => ({ data: null, error: null })) as (c: { fn: string; args: Record<string, unknown> }, n: number) => { data?: unknown; error?: { message?: string; code?: string } | null }, revalidate: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async (fn: string, args: Record<string, unknown>) => { const c = { fn, args }; mock.calls.push(c); const r = mock.jawab(c, mock.calls.length); return { data: r.data ?? null, error: r.error ?? null }; } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => mock.revalidate(...a) }));

import { catatKontakAksi, tutupKasusAksi } from "./actions";
import { kunciKontakOtomatis } from "@/lib/followup-catat-server";

const KASUS = "11111111-1111-4111-8111-111111111111";
const KUNCI = "22222222-2222-4222-8222-222222222222";
const besok = () => new Date(Date.now() + 36 * 3600_000).toISOString().slice(0, 10);
const masuk = (o: Partial<Parameters<typeof catatKontakAksi>[0]> = {}) => ({ kasus: KASUS, saluran: "manual_wa", hasil: "janji_datang", catatan: "ini hanya contoh / sudah saya followup", janji: besok(), kunci: KUNCI, kodeTemplate: "G5a", ...o });
const kartu = (jumlah: number): Jawab => ({ data: { id: KASUS, jumlah_kontak: jumlah, status: "Ditugaskan" } });
const tulis = () => mock.calls.filter((c) => c.fn === "followup_catat_kontak");
const hasilTulis = (r: Panggilan) => r.args.p_hasil;

/** Database tiruan: kasus dengan jumlah kontak awal; aturan penting ditegakkan seperti fungsi asli (kunci idempoten, balasan butuh kontak, penolakan aturan). */
function dbTiruan(awal: { kontak: number; tolakKontak?: { message: string }; gagalBalasanSekali?: boolean }) {
  const kunciPernah = new Map<string, string>(); let kontak = awal.kontak; let gagalBalasan = awal.gagalBalasanSekali === true;
  mock.jawab = (c) => {
    if (c.fn === "followup_buka_kartu") return kartu(kontak);
    if (c.fn !== "followup_catat_kontak") return { data: {} };
    const a = c.args; const key = String(a.p_request_key);
    if (kunciPernah.has(key)) return { data: { ok: true, idempotent: true, status: "Dihubungi" } };
    if (a.p_jenis === "kontak" && awal.tolakKontak) return { error: { message: awal.tolakKontak.message, code: "P0001" } };
    if (a.p_jenis === "balasan" && a.p_hasil !== "stop" && kontak < 1) return { error: { message: "FU_BALASAN: belum ada kontak yang dibalas; catat sebagai kontak", code: "P0001" } };
    if (a.p_jenis === "balasan" && gagalBalasan) { gagalBalasan = false; return { error: { message: "network down", code: "08006" } }; }
    kunciPernah.set(key, String(a.p_hasil)); if (a.p_jenis === "kontak") kontak += 1;
    return { data: { ok: true, idempotent: false, status: a.p_jenis === "kontak" ? "Dihubungi" : "Tertarik/Janji" } };
  };
  return { kontak: () => kontak };
}

beforeEach(() => { mock.calls.length = 0; mock.revalidate.mockClear(); mock.jawab = () => ({ data: {} }); });

describe("catatKontakAksi: balasan pertama tanpa kontak", () => {
  it("jumlah_kontak 0 + Janji datang: kontak otomatis DULU (terkirim, saluran sama, kunci turunan), baru balasan dengan kunci utama", async () => {
    const db = dbTiruan({ kontak: 0 });
    const r = await catatKontakAksi(masuk());
    expect(r.ok).toBe(true);
    const t = tulis();
    expect(t).toHaveLength(2);
    expect(t[0].args).toMatchObject({ p_kasus: KASUS, p_saluran: "manual_wa", p_hasil: "terkirim", p_jenis: "kontak", p_janji: null, p_kode_template: "G5a", p_request_key: kunciKontakOtomatis(KUNCI) });
    expect(String(t[0].args.p_catatan)).toMatch(/otomatis/);
    expect(t[1].args).toMatchObject({ p_kasus: KASUS, p_saluran: "manual_wa", p_hasil: "janji_datang", p_jenis: "balasan", p_request_key: KUNCI, p_catatan: "ini hanya contoh / sudah saya followup" });
    expect(t[1].args.p_janji).toBe(besok());
    expect(kunciKontakOtomatis(KUNCI)).not.toBe(KUNCI);
    expect(db.kontak()).toBe(1);
    expect(mock.revalidate).toHaveBeenCalled();
  });
  it("kunci turunan deterministik dan berbentuk UUID; kunci utama lain = kunci turunan lain", () => {
    expect(kunciKontakOtomatis(KUNCI)).toBe(kunciKontakOtomatis(KUNCI));
    expect(kunciKontakOtomatis(KUNCI)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(kunciKontakOtomatis("33333333-3333-4333-8333-333333333333")).not.toBe(kunciKontakOtomatis(KUNCI));
  });
  it.each(["tertarik", "nanti", "tidak_berminat", "nomor_salah"])("balasan %s tanpa kontak juga dua catatan berurutan", async (hasil) => {
    dbTiruan({ kontak: 0 });
    const r = await catatKontakAksi(masuk({ hasil, janji: "" }));
    expect(r.ok).toBe(true);
    expect(tulis().map(hasilTulis)).toEqual(["terkirim", hasil]);
  });
  it("jumlah_kontak >= 1: satu panggilan saja (balasan), tanpa kontak otomatis", async () => {
    dbTiruan({ kontak: 1 });
    const r = await catatKontakAksi(masuk());
    expect(r.ok).toBe(true);
    expect(tulis()).toHaveLength(1);
    expect(tulis()[0].args).toMatchObject({ p_jenis: "balasan", p_hasil: "janji_datang", p_request_key: KUNCI });
  });
  it("hasil jenis kontak (terkirim / tidak dibalas): satu panggilan, tanpa membaca kartu", async () => {
    dbTiruan({ kontak: 0 });
    for (const h of ["terkirim", "tidak_dibalas"]) { mock.calls.length = 0; expect((await catatKontakAksi(masuk({ hasil: h, janji: "" }))).ok).toBe(true); expect(tulis()).toHaveLength(1); expect(mock.calls.some((c) => c.fn === "followup_buka_kartu")).toBe(false); }
  });
  it("STOP tidak berubah: satu panggilan balasan stop, tanpa kontak otomatis, tanpa membaca kartu", async () => {
    dbTiruan({ kontak: 0 });
    const r = await catatKontakAksi(masuk({ hasil: "stop", janji: "" }));
    expect(r.ok).toBe(true);
    expect(tulis()).toHaveLength(1);
    expect(tulis()[0].args).toMatchObject({ p_hasil: "stop", p_jenis: "balasan", p_request_key: KUNCI });
    expect(mock.calls.some((c) => c.fn === "followup_buka_kartu")).toBe(false);
  });
});

describe("catatKontakAksi: aturan database menolak kontak", () => {
  it.each([
    ["FU_JEDA: Pelanggan ini sudah dihubungi 05-12-2026 10:00. Jeda minimal 7 hari antar kontak.", /dihubungi|jeda/i],
    ["FU_MAKS_30_HARI: Pelanggan ini sudah dihubungi 3 kali dalam 30 hari (batas 3).", /30 hari/],
    ["FU_JAM: Pengiriman otomatis hanya jam 09:00-19:00 WIB.", /jam/i],
    ["FU_KONTROL: Pelanggan ini kelompok kontrol pengukuran: tidak boleh dihubungi selama pilot.", /pembanding|kontrol/i],
    ["FU_STOP: Pelanggan ini membalas STOP: tidak pernah dihubungi lagi.", /STOP/],
  ])("%s => tidak ada balasan ditulis, pesan jelas tanpa kode", async (message, pola) => {
    dbTiruan({ kontak: 0, tolakKontak: { message } });
    const r = await catatKontakAksi(masuk());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.pesan).toMatch(pola); expect(r.pesan).not.toMatch(/FU_/);
    expect(r.pesan).toMatch(/balasan.*belum (disimpan|tercatat)/i);
    const t = tulis();
    expect(t).toHaveLength(1); expect(t[0].args.p_jenis).toBe("kontak");
    expect(t.some((c) => c.args.p_jenis === "balasan")).toBe(false);
  });
  it("kartu tidak bisa dibaca (tak berhak): tidak ada tulisan sama sekali", async () => {
    mock.jawab = (c) => c.fn === "followup_buka_kartu" ? { error: { message: "FU_AKSES_CABANG: kasus tidak ditemukan di cabang yang boleh Anda akses", code: "42501" } } : { data: {} };
    const r = await catatKontakAksi(masuk());
    expect(r.ok).toBe(false); if (!r.ok) expect(r.pesan).not.toMatch(/FU_/);
    expect(tulis()).toHaveLength(0);
  });
  it("tanggal janji sudah lewat / kosong ditolak SEBELUM menulis apa pun (tidak ada kontak setengah jadi)", async () => {
    dbTiruan({ kontak: 0 });
    for (const janji of ["", "2020-01-01", "bukan-tanggal"]) {
      const r = await catatKontakAksi(masuk({ janji }));
      expect(r.ok).toBe(false); if (!r.ok) expect(r.pesan).toMatch(/tanggal janji/i);
    }
    expect(mock.calls).toHaveLength(0);
  });
});

describe("catatKontakAksi: aman diulang (klik ganda, muat ulang, setengah jalan)", () => {
  it("kontak berhasil tetapi balasan gagal: pesan jelas (kontak sudah tercatat), ulangi dengan kunci sama = TIDAK ada kontak ganda", async () => {
    const db = dbTiruan({ kontak: 0, gagalBalasanSekali: true });
    const r1 = await catatKontakAksi(masuk());
    expect(r1.ok).toBe(false);
    if (!r1.ok) { expect(r1.pesan).toMatch(/pesan terkirim sudah tercatat/i); expect(r1.pesan).toMatch(/simpan hasil/i); expect(r1.pesan).not.toMatch(/FU_/); }
    expect(db.kontak()).toBe(1);
    expect(mock.revalidate).toHaveBeenCalled();
    const r2 = await catatKontakAksi(masuk());
    expect(r2.ok).toBe(true);
    expect(db.kontak()).toBe(1);
    const kontakTertulis = tulis().filter((c) => c.args.p_jenis === "kontak");
    expect(kontakTertulis).toHaveLength(1);
  });
  it("kirim ulang setelah semuanya sukses: kunci sama, hasil idempoten, jumlah kontak tetap 1", async () => {
    const db = dbTiruan({ kontak: 0 });
    expect((await catatKontakAksi(masuk())).ok).toBe(true);
    const r = await catatKontakAksi(masuk());
    expect(r.ok).toBe(true);
    expect(db.kontak()).toBe(1);
    const ids = tulis().filter((c) => c.args.p_jenis === "kontak").map((c) => c.args.p_request_key);
    expect(new Set(ids).size).toBe(1);
  });
  it("kontak otomatis dijawab idempoten (sudah pernah tercatat): lanjut menulis balasan, tidak gagal", async () => {
    mock.jawab = (c) => c.fn === "followup_buka_kartu" ? kartu(0) : c.args.p_jenis === "kontak" ? { data: { ok: true, idempotent: true, status: "Dihubungi" } } : { data: { ok: true, idempotent: false, status: "Tertarik/Janji" } };
    const r = await catatKontakAksi(masuk());
    expect(r.ok).toBe(true);
    expect(tulis().map(hasilTulis)).toEqual(["terkirim", "janji_datang"]);
  });
});

describe("catatKontakAksi: validasi bentuk tidak berubah", () => {
  it("hasil/kunci/kasus/saluran tak sah ditolak tanpa menyentuh database", async () => {
    for (const o of [{ hasil: "ngawur" }, { kasus: "x" }, { kunci: "x" }, { saluran: "api_wa" }, { kodeTemplate: "bad code!" }]) {
      const r = await catatKontakAksi(masuk(o as never)); expect(r.ok).toBe(false);
    }
    expect(mock.calls).toHaveLength(0);
  });
});

describe("tutupKasusAksi", () => {
  const K2 = "33333333-3333-4333-8333-333333333333";
  const tutup = () => mock.calls.filter((c) => c.fn === "followup_tutup_kasus");
  it("kasus sah + alasan: satu panggilan followup_tutup_kasus (kasus, alasan, catatan dipangkas), halaman disegarkan, hasil diteruskan", async () => {
    mock.jawab = () => ({ data: { ok: true, berhasil: 2, dilewati: 0 } });
    const r = await tutupKasusAksi({ kasus: [KASUS, K2], alasan: "sudah_ditangani", catatan: "  sudah dihubungi lewat telepon  " });
    expect(r).toEqual({ ok: true, data: { ok: true, berhasil: 2, dilewati: 0 } });
    expect(tutup()).toHaveLength(1);
    expect(tutup()[0].args).toEqual({ p_kasus: [KASUS, K2], p_alasan: "sudah_ditangani", p_catatan: "sudah dihubungi lewat telepon" });
    expect(mock.revalidate).toHaveBeenCalled();
  });
  it("catatan kosong dikirim sebagai null; kasus kembar dibuang di sisi aplikasi", async () => {
    mock.jawab = () => ({ data: { ok: true, berhasil: 1, dilewati: 0 } });
    await tutupKasusAksi({ kasus: [KASUS, KASUS], alasan: "sudah_datang", catatan: "   " });
    expect(tutup()[0].args).toEqual({ p_kasus: [KASUS], p_alasan: "sudah_datang", p_catatan: null });
  });
  it.each([
    ["tanpa kasus", { kasus: [], alasan: "sudah_datang", catatan: "" }],
    ["kasus bukan uuid", { kasus: ["x"], alasan: "sudah_datang", catatan: "" }],
    ["kasus bukan larik", { kasus: KASUS as never, alasan: "sudah_datang", catatan: "" }],
    ["lebih dari 500 kasus", { kasus: Array.from({ length: 501 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`), alasan: "sudah_datang", catatan: "" }],
    ["alasan asing", { kasus: [KASUS], alasan: "bebas", catatan: "" }],
    ["alasan kosong", { kasus: [KASUS], alasan: "", catatan: "" }],
    ["Lainnya tanpa catatan", { kasus: [KASUS], alasan: "lainnya", catatan: "" }],
    ["Lainnya catatan terlalu pendek", { kasus: [KASUS], alasan: "lainnya", catatan: " ab " }],
    ["catatan lebih dari 300 huruf", { kasus: [KASUS], alasan: "sudah_datang", catatan: "x".repeat(301) }],
    ["catatan bukan teks", { kasus: [KASUS], alasan: "sudah_datang", catatan: 5 as never }],
  ])("%s ditolak tanpa menyentuh database", async (_n, i) => {
    const r = await tutupKasusAksi(i as never);
    expect(r.ok).toBe(false);
    expect(mock.calls).toHaveLength(0);
  });
  it("galat database ditampilkan sebagai kalimat ramah tanpa kode; kode asli di kodeGalat; halaman TIDAK disegarkan", async () => {
    mock.jawab = () => ({ error: { message: "FU_AKSES: fitur Follow-up Pipeline hanya untuk Owner", code: "42501" } });
    const r = await tutupKasusAksi({ kasus: [KASUS], alasan: "sudah_datang", catatan: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.pesan).toMatch(/tidak berhak/); expect(r.pesan).not.toMatch(/FU_/); expect(r.kode).toBe("FU_AKSES"); }
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it("kasus yang dilewati bukan galat: ok dengan hitungan; Lainnya + catatan sah diteruskan", async () => {
    mock.jawab = () => ({ data: { ok: true, berhasil: 0, dilewati: 1 } });
    const r = await tutupKasusAksi({ kasus: [KASUS], alasan: "lainnya", catatan: "pelanggan pindah kota" });
    expect(r.ok).toBe(true);
    expect(tutup()[0].args).toMatchObject({ p_alasan: "lainnya", p_catatan: "pelanggan pindah kota" });
  });
});
