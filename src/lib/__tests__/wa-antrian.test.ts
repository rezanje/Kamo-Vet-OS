// Antrian Kirim WA: penyiapan draf, kalimat galat (tabel diuji terhadap kode di migrasi), label jadwal, kalimat konfirmasi, aksi server.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { alasanBaris, kalimatKonfirmasi, kalimatKuota, labelJadwal, pesanGalatAntrian, siapkanDraf, type Pratinjau } from "../wa-antrian";

const dbRpc = (hasil: unknown) => ({ rpc: vi.fn(async () => hasil) });

describe("siapkanDraf", () => {
  it("memotong paket 200 dan menjumlahkan hasil; tanpa kandidat tetap membersihkan yang kedaluwarsa", async () => {
    const db = { rpc: vi.fn(async () => ({ data: { dibuat: 150, duplikat: 30, ditahan: 20, kedaluwarsa: 1 }, error: null })) };
    const items = Array.from({ length: 450 }, (_, i) => ({ jalur: "retensi" as const, trigger_key: "lapsed", customer_id: null, branch_id: null, phone: "0812", message: "m", idempotency_key: `k${i}` }));
    expect(await siapkanDraf(db, items)).toEqual({ disiapkan: 450, duplikat: 90, ditahan: 60, kedaluwarsa: 3 });
    expect(db.rpc).toHaveBeenCalledTimes(3);
    expect((db.rpc.mock.calls[0] as unknown as [string, { p_items: unknown[] }])[1].p_items).toHaveLength(200);
    const kosong = dbRpc({ data: { dibuat: 0, duplikat: 0, ditahan: 0, kedaluwarsa: 2 }, error: null });
    expect((await siapkanDraf(kosong, [])).kedaluwarsa).toBe(2);
    expect(kosong.rpc).toHaveBeenCalledTimes(1);
  });
  it.each([[{ data: null, error: { message: "x" } }], [{ data: null, error: null }], [{ data: "ok", error: null }]])("galat database = melempar, tidak diam-diam sukses (%#)", async (hasil) => {
    await expect(siapkanDraf(dbRpc(hasil), [])).rejects.toThrow(/disiapkan/);
  });
  it("kode sumber tidak memuat jalur kirim (hanya rpc wa_antrian_siapkan)", () => {
    const src = readFileSync(resolve(__dirname, "../wa-antrian.ts"), "utf8").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/kirimWA|fetch\(|wa-provider|openwa/i);
    expect(src.match(/rpc\("([a-z_]+)"/g)).toEqual(['rpc("wa_antrian_siapkan"']);
  });
});

describe("pesanGalatAntrian", () => {
  it("semua kode WA_* yang di-raise migrasi Antrian Kirim punya kalimat sendiri (bukan kalimat umum)", () => {
    const dir = resolve(__dirname, "../../../supabase/migrations");
    const f = readdirSync(dir).find((n) => n.endsWith("_wa_antrian_kirim.sql"))!;
    const sql = readFileSync(resolve(dir, f), "utf8");
    // kode yang sampai ke layar: dipakai pengguna (bukan jalur server). Pencarian terhadap RAISE di migrasi.
    const kode = [...new Set([...sql.matchAll(/raise exception '(WA_[A-Z_]+)/g)].map((m) => m[1]))];
    const SERVER_SAJA = ["WA_PRECONDITION", "WA_ANTRIAN_TETAP", "WA_ANTRIAN_ISI", "WA_ANTRIAN_STATUS", "WA_PRATINJAU"]; // pagar tabel/server, tidak muncul dari klik layar
    const umum = pesanGalatAntrian(new Error("galat tak dikenal"));
    for (const k of kode.filter((x) => !SERVER_SAJA.includes(x))) expect(pesanGalatAntrian(new Error(`${k}: detail`)), k).not.toBe(umum);
  });
  it("kode mentah tidak pernah tampil; galat tak dikenal diganti kalimat umum", () => {
    expect(pesanGalatAntrian({ message: "WA_DIHENTIKAN: pengiriman WA sedang dihentikan oleh admin" })).toMatch(/DIHENTIKAN\. Lanjutkan/);
    const umum = pesanGalatAntrian({ message: "duplicate key value violates unique constraint wa_outbox_idempotency_key_key" });
    expect(umum).not.toMatch(/duplicate|constraint/);
    expect(pesanGalatAntrian(null)).toBe(umum);
  });
  it("alasan baris dikenal dan punya cadangan", () => {
    expect(alasanBaris("STOP_NOMOR")).toMatch(/STOP/);
    expect(alasanBaris("TANPA_PENGIRIM")).toMatch(/nomor WA pengirim/);
    expect(alasanBaris("ANEH")).toBe("tidak bisa diproses");
    expect(alasanBaris(null)).toBe("tidak bisa diproses");
  });
});

describe("label jadwal dan kalimat", () => {
  const sekarang = new Date("2026-12-18T03:00:00Z"); // 10.00 WIB
  it("hari ini / besok / tanggal, jam WIB dengan titik", () => {
    expect(labelJadwal("2026-12-18T07:05:00Z", sekarang)).toBe("hari ini 14.05 WIB");
    expect(labelJadwal("2026-12-19T02:00:00Z", sekarang)).toBe("besok 09.00 WIB");
    expect(labelJadwal("2026-12-21T02:00:00Z", sekarang)).toMatch(/^21 Des 09\.00 WIB$/);
    expect(labelJadwal(null, sekarang)).toBe("-");
    expect(labelJadwal("bukan tanggal", sekarang)).toBe("-");
  });
  it("tengah malam WIB jatuh ke hari berikutnya", () => {
    expect(labelJadwal("2026-12-18T17:30:00Z", sekarang)).toBe("besok 00.30 WIB");
  });
  it("kalimat kuota", () => expect(kalimatKuota({ terkirim_hari_ini: 12, kuota: 30 })).toBe("terkirim 12 dari 30 hari ini"));
  it("kalimat konfirmasi memakai angka dari pengaturan, bukan angka mati, dan menyebut sisa yang menunggu hari berikutnya", () => {
    const p: Pratinjau = { jumlah_ok: 12, jumlah_ditolak: 1, ditolak: [{ id: "x", kode: "STOP_NOMOR" }],
      pengirim: [{ pengirim: "s1", nomor: "628110000001", nama: "kamo-a", jumlah: 12, pertama: "2026-12-18T07:00:00Z", terakhir: "2026-12-19T03:00:00Z", besok_atau_nanti: 2, kuota: 10 }] };
    const t = kalimatKonfirmasi(p, { jeda_min_menit: 5, jeda_maks_menit: 9 }, sekarang);
    expect(t[0]).toBe("Kirim 12 pesan dari nomor +628110000001? Terkirim satu per satu berjeda 5-9 menit, maks 10/hari/nomor. Perkiraan selesai besok 10.00 WIB. 2 pesan melewati kuota hari ini dan menunggu hari kirim berikutnya.");
    expect(t[1]).toMatch(/1 pesan tidak ikut: pelanggan minta berhenti \(STOP\)/);
    expect(kalimatKonfirmasi({ jumlah_ok: 0, jumlah_ditolak: 0, ditolak: [], pengirim: [] }, { jeda_min_menit: 4, jeda_maks_menit: 7 })).toEqual(["Tidak ada pesan yang bisa dijadwalkan."]);
  });
});

// ── aksi server ──
const fx = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null, rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: fx.revalidate }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: fx.user } }) }, rpc: fx.rpc }) }));

describe("aksi server Antrian Kirim", () => {
  const ID1 = "00000000-0000-4000-8000-000000000001", ID2 = "00000000-0000-4000-8000-000000000002";
  let a: typeof import("../../app/(app)/pengaturan/wa-engine/antrian-actions");
  beforeEach(async () => { fx.user = { id: "u1" }; fx.rpc.mockReset(); fx.revalidate.mockReset(); a = await import("../../app/(app)/pengaturan/wa-engine/antrian-actions"); });

  it("tekanSatuAksi memanggil wa_antrian_tekan untuk SATU id dan melaporkan jadwal", async () => {
    fx.rpc.mockResolvedValue({ data: { ok: true, kode: "OK", dijadwalkan_pada: new Date(Date.now() + 3600_000).toISOString() }, error: null });
    const r = await a.tekanSatuAksi(ID1);
    expect(r.ok).toBe(true); expect(r.pesan).toMatch(/^Dijadwalkan .*WIB\.$/);
    expect(fx.rpc).toHaveBeenCalledTimes(1); expect(fx.rpc).toHaveBeenCalledWith("wa_antrian_tekan", { p_id: ID1 });
  });
  it("id tidak valid atau tanpa sesi: tidak memanggil database", async () => {
    expect((await a.tekanSatuAksi("bukan-uuid")).ok).toBe(false);
    fx.user = null;
    expect((await a.tekanSatuAksi(ID1)).pesan).toMatch(/Sesi habis/);
    expect((await a.tekanBanyakAksi([ID1], 1)).ok).toBe(false);
    expect((await a.hentikanAksi("x")).ok).toBe(false);
    expect(fx.rpc).not.toHaveBeenCalled();
  });
  it("baris ditolak database ditampilkan dengan alasan, bukan kode", async () => {
    fx.rpc.mockResolvedValue({ data: { ok: false, kode: "STOP_NOMOR" }, error: null });
    expect((await a.tekanSatuAksi(ID1)).pesan).toBe("Tidak dijadwalkan: pelanggan minta berhenti (STOP).");
    fx.rpc.mockResolvedValue({ data: null, error: { message: "WA_DIHENTIKAN: ..." } });
    expect((await a.tekanSatuAksi(ID1)).pesan).toMatch(/DIHENTIKAN/);
  });
  it("tekanBanyakAksi: jumlah konfirmasi harus sama dengan id unik; maks 100; hasil sebagian dilaporkan", async () => {
    expect((await a.tekanBanyakAksi([ID1, ID2], 3)).ok).toBe(false);
    expect((await a.tekanBanyakAksi([ID1, ID1], 2)).ok).toBe(false); // duplikat dihitung satu
    expect((await a.tekanBanyakAksi([], 0)).ok).toBe(false);
    expect(fx.rpc).not.toHaveBeenCalled();
    fx.rpc.mockResolvedValue({ data: { hasil: [{ ok: true }, { ok: false, kode: "STATUS" }] }, error: null });
    const r = await a.tekanBanyakAksi([ID1, ID2], 2);
    expect(fx.rpc).toHaveBeenCalledWith("wa_antrian_tekan_banyak", { p_ids: [ID1, ID2], p_jumlah: 2 });
    expect(r).toEqual({ ok: true, pesan: "1 pesan dijadwalkan. 1 tidak ikut: sudah diproses." });
  });
  it("pratinjauAksi meneruskan hasil; batal/hentikan/lanjutkan/atur memetakan galat", async () => {
    fx.rpc.mockResolvedValue({ data: { jumlah_ok: 1, jumlah_ditolak: 0, ditolak: [], pengirim: [] }, error: null });
    expect((await a.pratinjauAksi([ID1])).pratinjau?.jumlah_ok).toBe(1);
    fx.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    expect((await a.batalAksi(ID1, "salah")).ok).toBe(true);
    expect(fx.rpc).toHaveBeenLastCalledWith("wa_antrian_batal", { p_id: ID1, p_alasan: "salah" });
    expect((await a.hentikanAksi("darurat")).ok).toBe(true);
    expect((await a.lanjutkanAksi()).ok).toBe(true);
    fx.rpc.mockResolvedValue({ data: null, error: { message: "ACCESS_DENIED" } });
    expect((await a.lanjutkanAksi()).pesan).toMatch(/tidak punya hak/);
    expect((await a.aturAksi({ kuota_harian_bawaan: 40 })).ok).toBe(false);
    fx.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    expect((await a.aturAksi({ jeda_min_menit: 4.5 as number })).pesan).toMatch(/angka bulat/);
    expect((await a.aturAksi({ kuota_harian_bawaan: 40, jam_mulai: 8 })).ok).toBe(true);
    expect(fx.rpc).toHaveBeenLastCalledWith("wa_antrian_atur", { p_perubahan: { kuota_harian_bawaan: 40, jam_mulai: 8 } });
    expect((await a.aturKuotaNomorAksi(ID1, null)).ok).toBe(true);
    expect(fx.rpc).toHaveBeenLastCalledWith("wa_pengirim_atur_kuota", { p_sender: ID1, p_kuota: null });
    expect((await a.aturKuotaNomorAksi("x", 5)).ok).toBe(false);
  });
  it("tidak ada aksi yang mengirim WA atau memanggil fungsi pengirim server", () => {
    const src = readFileSync(resolve(__dirname, "../../app/(app)/pengaturan/wa-engine/antrian-actions.ts"), "utf8").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/kirimWA|wa_antrian_ambil|wa_antrian_selesai|wa_pengirim_lapor|createServiceClient|SERVICE_ROLE/);
  });
});
