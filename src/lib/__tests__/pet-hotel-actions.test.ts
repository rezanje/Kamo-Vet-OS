import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Detail, Laporan, Papan } from "@/lib/pet-hotel";

const U1 = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b01";
const U2 = "1a6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b02";
const M1 = "3c6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b04";
const M2 = "4d6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b05";

const s = vi.hoisted(() => ({
  rpc: [] as { fn: string; args: Record<string, unknown> }[], rpcError: null as null | { message: string; code?: string }, rpcData: null as unknown, detail: null as unknown, phone: "0812-3456-7890",
  signed: true, user: true as boolean,
}));
class Redirect extends Error { constructor(public to: string) { super("REDIRECT:" + to); } }
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Redirect(to); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user ? { id: "u" } : null } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => { s.rpc.push({ fn, args }); return { data: s.rpcData, error: s.rpcError }; },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { visits: { customers: { phone: s.phone } } }, error: null }) }) }) }),
    storage: { from: () => ({ createSignedUrls: async (paths: string[], detik: number) => ({ data: s.signed ? paths.map((p) => ({ path: p, signedUrl: `https://signed/${p}?e=${detik}` })) : [] }) }) },
  }),
}));
vi.mock("@/lib/pet-hotel-server", async () => {
  const real = await vi.importActual<typeof import("@/lib/pet-hotel-server")>("@/lib/pet-hotel-server");
  return { ...real, muatDetail: async () => s.detail };
});
import { catatVisit, koreksiVisit, pindahKeSakit, sembunyikanMedia, simpanCheckin, siapkanBagi } from "@/app/(app)/klinik/pet-hotel/actions";
import { bangunExcelPetHotel, namaBerkasPetHotel, KOLOM_LAPORAN, KOLOM_TUGAS, NAMA_LEMBAR_PH } from "@/lib/pet-hotel-excel";

const form = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x); return f; };
const redirigi = async (p: Promise<unknown>) => { try { await p; } catch (e) { if (e instanceof Redirect) return e.to; throw e; } return null; };
const hariIni = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

const media = (id: string, hidden = false) => ({ id, path: `c/s/${id}.jpg`, type: "foto" as const, mime: "image/jpeg", size: 10, hidden, hidden_reason: null, created_at: "x" });
const detail = (): Detail => ({
  stay: { id: U1, branch_id: U2, branch_name: "Kamo Ciawi", visit_id: U2, stay_type: "pet_hotel", condition_status: "stabil", admitted_at: "2026-11-29T01:00:00Z", discharged_at: null, pet_name: "Mochi", species: "Kucing", breed: null, owner_name: "Budi", doctor_name: null },
  plan: null, sesi: [{ id: U1, tanggal: "2026-12-01", slot: 1, jam_rencana: "08:00", status: "selesai", jenis: "feeding", waktu: "x", porsi: null, makan_habis: null, minum: null, bab: null, bak: null, kondisi: "baik", catatan: null, paramedic_id: U1, paramedic_name: "P", revision: 1, recorded_at: "x", recorded_by_name: null, media: [media(M1), media(M2, true)] }],
  slots: [], eskalasi: null, perubahan: [], bagi: [], asof: "x", terlewat_menit: 60,
});
beforeEach(() => { s.rpc = []; s.rpcError = null; s.rpcData = null; s.detail = detail(); s.phone = "0812-3456-7890"; s.signed = true; s.user = true; });

describe("simpanCheckin", () => {
  const dasar = { stayId: U1, requestKey: "kunci-check-1", makanan_dari: "klinik", feeding_jam: ["13:00", "08:00"], barang_nama: ["Selimut"], barang_jumlah: ["1"], barang_baris_catatan: [""], tgl_masuk: "2026-11-29" };
  it("memanggil fungsi database dengan rencana yang sudah dirapikan + kunci idempotensi, lalu ke halaman tamu", async () => {
    const to = await redirigi(simpanCheckin(form(dasar)));
    expect(to).toBe(`/klinik/pet-hotel/${U1}?success=checkin`);
    expect(s.rpc).toHaveLength(1);
    expect(s.rpc[0].fn).toBe("pet_hotel_checkin_save");
    expect(s.rpc[0].args).toMatchObject({ p_stay_id: U1, p_request_key: "kunci-check-1", p_alasan: null });
    expect(s.rpc[0].args.p_plan).toMatchObject({ makanan_dari: "klinik", feeding_jam: ["08:00", "13:00"], tgl_masuk: "2026-11-29", barang_titipan: [{ nama: "Selimut", jumlah: "1", catatan: null }] });
  });
  it("alasan perubahan diteruskan", async () => {
    await redirigi(simpanCheckin(form({ ...dasar, alasan: "ganti jam makan" })));
    expect(s.rpc[0].args.p_alasan).toBe("ganti jam makan");
  });
  it("masukan salah: tidak menyentuh database, kembali ke form dengan pesan", async () => {
    const to = await redirigi(simpanCheckin(form({ ...dasar, feeding_jam: ["25:00"] })));
    expect(s.rpc).toHaveLength(0); expect(to).toContain(`/klinik/pet-hotel/${U1}/checkin?error=`); expect(decodeURIComponent(to!)).toContain("JJ:MM");
    expect(await redirigi(simpanCheckin(form({ ...dasar, requestKey: "pendek" })))).toContain("error="); expect(s.rpc).toHaveLength(0);
    expect(await redirigi(simpanCheckin(form({ ...dasar, stayId: "bukan-uuid" })))).toContain("error="); expect(s.rpc).toHaveLength(0);
  });
  it("galat database dipetakan ke pesan ramah, detail teknis tidak bocor", async () => {
    s.rpcError = { message: "PET_HOTEL_ALASAN: rencana check-in sudah ada; isi alasan" };
    expect(decodeURIComponent((await redirigi(simpanCheckin(form(dasar))))!)).toContain("rencana check-in sudah ada");
    s.rpcError = { message: 'duplicate key value violates unique constraint "x_pkey"' };
    const to = decodeURIComponent((await redirigi(simpanCheckin(form(dasar))))!);
    expect(to).not.toContain("x_pkey"); expect(to).toContain("Muat ulang");
  });
});

describe("catatVisit", () => {
  const dasar = { stayId: U1, requestKey: "kunci-visit-1", tanggal: hariIni, slot: "1", status: "selesai", jenis: "feeding", kondisi: "baik", paramedic_id: U1, makan_habis: "habis", catatan: "lahap",
    media: JSON.stringify([{ path: `${U2}/${U1}/${M1}.jpg`, type: "foto", mime: "image/jpeg", size: 1000 }]) };
  it("simpan satu transaksi: sesi + metadata media + kunci; sukses = pindah ke halaman tamu (redirect)", async () => {
    const to = await redirigi(catatVisit(form(dasar)));
    expect(to).toBe(`/klinik/pet-hotel/${U1}?success=visit`);
    expect(s.rpc[0].fn).toBe("pet_hotel_session_save");
    expect(s.rpc[0].args).toMatchObject({ p_stay_id: U1, p_tanggal: hariIni, p_slot: 1, p_request_key: "kunci-visit-1" });
    expect(s.rpc[0].args.p_session).toMatchObject({ status: "selesai", jenis: "feeding", kondisi: "baik", paramedic_id: U1, makan_habis: "habis", catatan: "lahap" });
    expect(s.rpc[0].args.p_media).toEqual([{ path: `${U2}/${U1}/${M1}.jpg`, type: "foto", mime: "image/jpeg", size: 1000 }]);
  });
  it("slot dilewati: tanpa media, alasan wajib, sukses ke ?success=dilewati", async () => {
    const r = await catatVisit(form({ ...dasar, status: "dilewati", catatan: "" }));
    expect(r).toEqual({ error: expect.stringContaining("alasan") }); expect(s.rpc).toHaveLength(0);
    expect(await redirigi(catatVisit(form({ ...dasar, status: "dilewati", catatan: "kucing tidur pulas" })))).toBe(`/klinik/pet-hotel/${U1}?success=dilewati`);
    expect(s.rpc[0].args.p_media).toEqual([]);
  });
  it("galat dikembalikan sebagai nilai (form tetap terbuka) dan tidak redirect", async () => {
    s.rpcError = { message: "IDEMPOTENCY_CONFLICT: kunci visit dipakai untuk data berbeda" };
    expect(await catatVisit(form(dasar))).toEqual({ error: "kunci visit dipakai untuk data berbeda" });
    expect(await catatVisit(form({ ...dasar, kondisi: "" }))).toEqual({ error: expect.stringContaining("kondisi") });
    expect(await catatVisit(form({ ...dasar, media: JSON.stringify(Array.from({ length: 7 }, () => ({ path: "x", type: "foto", mime: "image/jpeg", size: 1 }))) }))).toEqual({ error: expect.stringContaining("6") });
    expect(await catatVisit(form({ ...dasar, requestKey: "x" }))).toEqual({ error: expect.stringContaining("tidak lengkap") });
  });
});

describe("koreksi, sembunyikan, pindah ke sakit", () => {
  it("koreksi: alasan wajib; hanya isian yang diubah dikirim; kunci ikut", async () => {
    expect(await redirigi(koreksiVisit(form({ stayId: U1, sesiId: U2, requestKey: "kunci-koreksi", kondisi: "lesu" })))).toContain("error="); expect(s.rpc).toHaveLength(0);
    const to = await redirigi(koreksiVisit(form({ stayId: U1, sesiId: U2, requestKey: "kunci-koreksi", kondisi: "lesu", makan_habis: "", catatan: "lesu sesudah mandi", alasan: "salah pilih kondisi" })));
    expect(to).toBe(`/klinik/pet-hotel/${U1}?success=koreksi`);
    expect(s.rpc[0]).toEqual({ fn: "pet_hotel_session_edit", args: { p_session_id: U2, p_patch: { kondisi: "lesu", catatan: "lesu sesudah mandi" }, p_alasan: "salah pilih kondisi", p_request_key: "kunci-koreksi" } });
  });
  it("sembunyikan foto: alasan 3 sampai 500; hanya uuid", async () => {
    expect(await redirigi(sembunyikanMedia(form({ stayId: U1, mediaId: M1, alasan: "ab" })))).toContain("error="); expect(s.rpc).toHaveLength(0);
    expect(await redirigi(sembunyikanMedia(form({ stayId: U1, mediaId: "x", alasan: "buram sekali" })))).toContain("error="); expect(s.rpc).toHaveLength(0);
    expect(await redirigi(sembunyikanMedia(form({ stayId: U1, mediaId: M1, alasan: "buram sekali" })))).toBe(`/klinik/pet-hotel/${U1}/galeri?success=sembunyi`);
    expect(s.rpc[0]).toEqual({ fn: "pet_hotel_media_hide", args: { p_media_id: M1, p_alasan: "buram sekali" } });
  });
  it("pindah ke sakit: alasan & kunci wajib; sukses ke rawat inap yang SAMA; galat peran dari database ditampilkan", async () => {
    expect(await redirigi(pindahKeSakit(form({ stayId: U1, requestKey: "kunci-esk-1", alasan: "x" })))).toContain("error="); expect(s.rpc).toHaveLength(0);
    expect(await redirigi(pindahKeSakit(form({ stayId: U1, requestKey: "kunci-esk-1", alasan: "muntah berulang" })))).toBe(`/klinik/rawat-inap/${U1}?success=eskalasi`);
    expect(s.rpc[0]).toEqual({ fn: "pet_hotel_escalate", args: { p_stay_id: U1, p_alasan: "muntah berulang", p_request_key: "kunci-esk-1" } });
    s.rpcError = { message: "ACCESS_DENIED: pindah ke rawat inap sakit hanya oleh dokter, admin, atau owner" };
    expect(decodeURIComponent((await redirigi(pindahKeSakit(form({ stayId: U1, requestKey: "kunci-esk-2", alasan: "muntah berulang" }))))!)).toContain("hanya oleh dokter");
  });
});

describe("siapkanBagi (WhatsApp, tidak mengirim apa pun)", () => {
  beforeEach(() => { s.rpcData = { id: "b", expires_at: "2026-12-04T05:00:00Z", already_applied: false }; });
  it("mencatat pembagian di database dulu, membuat tautan bertanda tangan sesuai masa berlaku, merangkai pesan + wa.me", async () => {
    const r = await siapkanBagi(U1, [M1], 3, "kunci-bagi-1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(s.rpc).toEqual([{ fn: "pet_hotel_share_record", args: { p_stay_id: U1, p_media_ids: [M1], p_hari: 3, p_request_key: "kunci-bagi-1" } }]);
    expect(r.tautan).toEqual([`https://signed/c/s/${M1}.jpg?e=${3 * 86400}`]);
    expect(r.pesan).toContain("Halo Kak Budi"); expect(r.pesan).toContain(r.tautan[0]); expect(r.pesan).toContain("berlaku 3 hari");
    expect(r.wa!.startsWith("https://wa.me/6281234567890?text=")).toBe(true); expect(decodeURIComponent(r.wa!.split("text=")[1])).toBe(r.pesan);
  });
  it("nomor HP tak sah → tanpa tautan wa.me, pesan tetap ada untuk disalin", async () => {
    s.phone = "belum ada";
    const r = await siapkanBagi(U1, [M1], 1, "kunci-bagi-2");
    expect(r.ok && r.wa).toBeNull();
  });
  it("menolak: tanpa pilihan, >3, hari di luar 1/3/7, kunci pendek, berkas tersembunyi/bukan milik tamu; tidak mencatat apa pun", async () => {
    const ids = [M1, M2, U1, U2];
    for (const [a, h, k] of [[[], 3, "kunci-bagi-3"], [ids, 3, "kunci-bagi-3"], [[M1], 5, "kunci-bagi-3"], [[M1], 3, "x"], [["bukan-uuid"], 3, "kunci-bagi-3"], [[M1, M2], 3, "kunci-bagi-3"], [[U2], 3, "kunci-bagi-3"]] as [string[], number, string][]) {
      const r = await siapkanBagi(U1, a, h, k);
      expect(r.ok).toBe(false);
    }
    expect(s.rpc).toHaveLength(0);
  });
  it("tautan gagal dibuat → galat (pembagian sudah tercatat, staf bisa mengulang dengan kunci sama)", async () => {
    s.signed = false;
    const r = await siapkanBagi(U1, [M1], 3, "kunci-bagi-4");
    expect(r).toEqual({ ok: false, error: expect.stringContaining("Tautan belum dapat dibuat") });
  });
  it("galat database ditampilkan ramah; tamu tak ditemukan = galat", async () => {
    s.rpcError = { message: "PET_HOTEL_MEDIA: ada foto/video yang bukan milik tamu ini atau sudah disembunyikan" };
    expect(await siapkanBagi(U1, [M1], 3, "kunci-bagi-5")).toEqual({ ok: false, error: "ada foto/video yang bukan milik tamu ini atau sudah disembunyikan" });
    s.rpcError = null; s.detail = null;
    const r = await siapkanBagi(U1, [M1], 3, "kunci-bagi-6");
    expect(r.ok).toBe(false);
  });
});

describe("Excel Pet Hotel", () => {
  const papan: Papan = { tanggal: "2026-12-01", asof: "x", terlewat_menit: 60, ringkas: { tamu: 1, slot_total: 2, selesai: 1, dilewati: 0, terlewat: 1, belum: 0, jatuh_tempo: 2, selesai_jatuh_tempo: 1, kepatuhan_pct: 50 },
    tamu: [{ stay_id: U1, branch_id: U2, branch_name: "=CMD|' /C calc'!A0", pet_name: "+Mochi", species: "Kucing", owner_name: "@Budi", admitted_at: "x", discharged_at: null, condition_status: "stabil", stay_type: "pet_hotel", ada_rencana: true,
      rencana_keluar: null, makanan_dari: "klinik", merek: "RC", porsi: "1 cup", feeding_jam: ["08:00", "13:00"], alergi_ada: true, sesi_tambahan: 0, foto: 0,
      slots: [{ slot: 1, jam: "08:00", planned_at: "x", status: "selesai", session_id: "a", waktu: "2026-12-01T01:00:00Z" }, { slot: 2, jam: "13:00", planned_at: "x", status: "terlewat", session_id: null, waktu: null }] },
      { stay_id: U2, branch_id: U2, branch_name: "Kamo", pet_name: "Luna", species: "Kucing", owner_name: "Dedi", admitted_at: "x", discharged_at: null, condition_status: "stabil", stay_type: "pet_hotel", ada_rencana: false, rencana_keluar: null, makanan_dari: null,
        merek: null, porsi: null, feeding_jam: [], alergi_ada: false, sesi_tambahan: 0, foto: 0, slots: [] }] };
  const laporan: Laporan = { dari: "2026-11-18", sampai: "2026-12-01", asof: "x", terlewat_menit: 60, per_hari: [{ tanggal: "2026-12-01", hunian: 3 }],
    per_cabang: [{ branch_id: U2, branch_name: "Kamo", tamu: 2, hari_inap: 5, jatuh_tempo: 10, selesai: 9, dilewati: 0, tanpa_catatan: 1, kepatuhan_pct: 90, sesi_total: 12, sesi_tambahan: 2, media: 4 }] };
  const baca = async () => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await bangunExcelPetHotel(papan, laporan, { cabangDipilih: null })) as unknown as ArrayBuffer); return wb; };
  it("empat lembar bernama, kepala kolom, baris per slot, persen sebagai angka, tanpa nomor HP", async () => {
    const wb = await baca();
    expect(wb.worksheets.map((w) => w.name)).toEqual(Object.values(NAMA_LEMBAR_PH));
    expect((wb.getWorksheet(NAMA_LEMBAR_PH.papan)!.getRow(1).values as unknown[]).slice(1)).toEqual([...KOLOM_TUGAS]);
    expect((wb.getWorksheet(NAMA_LEMBAR_PH.laporan)!.getRow(1).values as unknown[]).slice(1)).toEqual([...KOLOM_LAPORAN]);
    const tugas = wb.getWorksheet(NAMA_LEMBAR_PH.papan)!;
    expect(tugas.rowCount).toBe(1 + 2 + 1);   // dua slot + tamu tanpa jadwal
    expect(tugas.getRow(2).getCell(5).value).toBe("Selesai"); expect(tugas.getRow(3).getCell(5).value).toBe("Terlewat"); expect(tugas.getRow(4).getCell(5).value).toBe("Belum check-in");
    expect(wb.getWorksheet(NAMA_LEMBAR_PH.laporan)!.getRow(2).getCell(8).value).toBe(0.9);
    expect(wb.getWorksheet(NAMA_LEMBAR_PH.laporan)!.getColumn(8).numFmt).toBe("0%");
    expect(JSON.stringify(wb.worksheets.map((w) => w.getSheetValues()))).not.toMatch(/0812|0899/);
  });
  it("teks yang diawali rumus diamankan (bukan rumus)", async () => {
    const tugas = (await baca()).getWorksheet(NAMA_LEMBAR_PH.papan)!;
    for (const c of [1, 2, 3]) expect(String(tugas.getRow(2).getCell(c).value)).toMatch(/^'[=+@]/);
  });
  it("nama berkas aman, memuat tanggal dan rentang", () => {
    expect(namaBerkasPetHotel("2026-11-18", "2026-12-01", "2026-12-01")).toBe("Pet-Hotel_2026-12-01_laporan-2026-11-18-sd-2026-12-01.xlsx");
  });
});
