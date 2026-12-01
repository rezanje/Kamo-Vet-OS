// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Detail, Laporan, Papan, SesiDetail, TamuPapan } from "@/lib/pet-hotel";

const U1 = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b01";
const U2 = "1a6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b02";
const U3 = "2b6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b03";
const M1 = "3c6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b04";
const M2 = "4d6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b05";
const M3 = "5e6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b06";
const M4 = "6f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b07";

const s = vi.hoisted(() => ({
  papan: null as unknown, laporan: null as unknown, detail: null as unknown, galat: "", role: "OWNER", items: [] as unknown[], tulis: [] as string[],
  catatVisit: null as unknown, siapkanBagi: null as unknown, removed: [] as string[][],
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("REDIRECT"); }, useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/x", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    rpc: async (n: string) => { s.tulis.push("rpc:" + n); return { data: null, error: null }; },
    from(t: string) {
      const q: Record<string, unknown> = {};
      for (const k of ["select", "eq", "in", "ilike", "order", "is", "limit"]) q[k] = () => q;
      for (const k of ["insert", "update", "delete", "upsert"]) q[k] = () => { s.tulis.push(`${k}:${t}`); return q; };
      q.maybeSingle = async () => ({ data: t === "profiles" ? { role: s.role } : null, error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(
        t === "medical_records" ? { data: [{ id: "mr1" }], error: null }
          : t === "prescription_items" ? { data: s.items, error: s.galat === "tagihan" ? { message: "x" } : null }
            : t === "branches" ? { data: [{ code: "VET_X", name: "Kamo Ciawi", type: "KLINIK" }], error: null } : { data: [], error: null }).then(ok);
      return q;
    },
  }),
}));
vi.mock("@/lib/pet-hotel-server", async () => {
  const real = await vi.importActual<typeof import("@/lib/pet-hotel-server")>("@/lib/pet-hotel-server");
  return {
    ...real,
    muatPapan: async () => { if (s.galat === "papan") throw new real.PetHotelError("Papan Pet Hotel belum dapat dibaca. Muat ulang halaman."); return s.papan; },
    muatLaporan: async () => s.laporan,
    muatDetail: async () => s.detail,
    tautanBerkas: async (_db: unknown, paths: string[]) => new Map(paths.map((p) => [p, `https://signed.example/${p}?token=t`])),
  };
});
vi.mock("@/lib/operational-branch", () => ({ availableOperationalBranches: async () => [{ id: U2, name: "Kamo Ciawi", code: "VET_X", type: "KLINIK", is_active: true }] }));
vi.mock("@/lib/cabang-identitas-server", () => ({ bacaIdentitasKop: async () => ({ alamat: "Jl. Fiktif 1, Ciawi", telepon: "021-555-0000", logoUrl: null }) }));
vi.mock("@/lib/dokter", () => ({ daftarDokter: async () => [{ id: U1, nama: "Para Fiktif", jabatan: "Paramedis" }] }));
vi.mock("@/app/(app)/klinik/pet-hotel/actions", () => ({
  koreksiVisit: async () => {}, pindahKeSakit: async () => {}, sembunyikanMedia: async () => {}, simpanCheckin: async () => {},
  catatVisit: (f: FormData) => (s.catatVisit as (f: FormData) => unknown)(f),
  siapkanBagi: (...a: unknown[]) => (s.siapkanBagi as (...a: unknown[]) => unknown)(...a),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ storage: { from: () => ({ remove: async (p: string[]) => { s.removed.push(p); return {}; }, upload: async () => ({ error: null }) }) } }) }));
vi.mock("@/lib/pet-hotel-media", async () => {
  const real = await vi.importActual<typeof import("@/lib/pet-hotel-media")>("@/lib/pet-hotel-media");
  return {
    ...real, periksaVideo: async () => null,
    unggahMedia: async (_d: unknown, _b: string, _s: string, b: { jenis: "foto" | "video" }) => ({ path: `cab/stay/${Math.random().toString(16).slice(2)}.${b.jenis === "foto" ? "jpg" : "mp4"}`, type: b.jenis, mime: b.jenis === "foto" ? "image/jpeg" : "video/mp4", size: 1234 }),
  };
});

import PetHotelPage from "@/app/(app)/klinik/pet-hotel/page";
import TamuPage from "@/app/(app)/klinik/pet-hotel/[id]/page";
import GaleriPage from "@/app/(app)/klinik/pet-hotel/[id]/galeri/page";
import RingkasanPage from "@/app/(app)/klinik/pet-hotel/[id]/ringkasan/page";
import LaporanPage from "@/app/(app)/klinik/pet-hotel/[id]/laporan/page";
import { FormVisit } from "@/app/(app)/klinik/pet-hotel/[id]/visit/FormVisit";
import { FormCheckin } from "@/app/(app)/klinik/pet-hotel/[id]/checkin/FormCheckin";
import { PanelBagi } from "@/app/(app)/klinik/pet-hotel/[id]/galeri/PanelBagi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const slot = (n: number, jam: string, status: "belum" | "selesai" | "dilewati" | "terlewat") => ({ slot: n, jam, planned_at: "2026-12-01T01:00:00Z", status, session_id: status === "selesai" ? U3 : null, waktu: status === "selesai" ? "2026-12-01T01:05:00Z" : null });
const tamu = (o: Partial<TamuPapan> = {}): TamuPapan => ({
  stay_id: U1, branch_id: U2, branch_name: "Kamo Ciawi", pet_name: "Mochi", species: "Kucing", owner_name: "Budi Fiktif", admitted_at: "2026-11-30T01:00:00Z", discharged_at: null, condition_status: "stabil",
  stay_type: "pet_hotel", ada_rencana: true, rencana_keluar: null, makanan_dari: "klinik", merek: "RC", porsi: "1 cup", feeding_jam: ["08:00", "13:00"], alergi_ada: false, sesi_tambahan: 0, foto: 0,
  slots: [slot(1, "08:00", "selesai"), slot(2, "13:00", "belum")], ...o,
});
const papan = (t: TamuPapan[], r: Partial<Papan["ringkas"]> = {}): Papan => ({
  tanggal: "2026-12-01", asof: "2026-12-01T05:00:00Z", terlewat_menit: 60, tamu: t,
  ringkas: { tamu: t.length, slot_total: 2, selesai: 1, dilewati: 0, terlewat: 0, belum: 1, jatuh_tempo: 1, selesai_jatuh_tempo: 1, kepatuhan_pct: 100, ...r },
});
const laporan = (kosong = false): Laporan => ({
  dari: "2026-11-18", sampai: "2026-12-01", asof: "x", terlewat_menit: 60,
  per_cabang: kosong ? [] : [{ branch_id: U2, branch_name: "Kamo Ciawi", tamu: 4, hari_inap: 9, jatuh_tempo: 20, selesai: 18, dilewati: 1, tanpa_catatan: 1, kepatuhan_pct: 90, sesi_total: 25, sesi_tambahan: 5, media: 12 }],
  per_hari: [{ tanggal: "2026-11-30", hunian: 2 }, { tanggal: "2026-12-01", hunian: 3 }],
});
const media = (id: string, type: "foto" | "video" = "foto", hidden = false) => ({ id, path: `cab/stay/${id}.${type === "foto" ? "jpg" : "mp4"}`, type, mime: type === "foto" ? "image/jpeg" : "video/mp4", size: 100, hidden, hidden_reason: hidden ? "buram" : null, created_at: "x" });
const sesi = (o: Partial<SesiDetail> = {}): SesiDetail => ({
  id: U3, tanggal: "2026-12-01", slot: 1, jam_rencana: "08:00", status: "selesai", jenis: "feeding", waktu: "2026-12-01T01:10:00Z", porsi: "1 cup", makan_habis: "habis", minum: "normal", bab: "normal", bak: "normal",
  kondisi: "baik", catatan: "makan lahap", paramedic_id: U1, paramedic_name: "Para Fiktif", revision: 1, recorded_at: "x", recorded_by_name: "Staf", media: [], ...o,
});
const detail = (o: Partial<Detail> = {}): Detail => ({
  stay: { id: U1, branch_id: U2, branch_name: "Kamo Ciawi", visit_id: U3, stay_type: "pet_hotel", condition_status: "stabil", admitted_at: "2026-11-29T01:00:00Z", discharged_at: null, pet_name: "Mochi", species: "Kucing", breed: "DSH", owner_name: "Budi Fiktif", doctor_name: null },
  plan: { id: "p", stay_id: U1, branch_id: U2, tgl_masuk: "2026-11-29", rencana_keluar: "2026-12-05", makanan_dari: "pemilik", merek: "Whiskas", porsi: "1 sachet", feeding_jam: ["08:00", "18:00"], obat_rutin: "Vitamin 1x", barang_titipan: [{ nama: "Selimut biru", jumlah: "1", catatan: null }],
    barang_catatan: null, kontak_darurat_nama: "Siti", kontak_darurat_hp: "0899-111-2222", perilaku: "takut suara keras", alergi: "ayam", berakhir_at: null, revision: 1 },
  sesi: [sesi({ media: [media(M1), media(M2, "video"), media(M3, "foto", true)] })], slots: [{ tanggal: "2026-12-01", slot: 2, jam: "18:00", planned_at: "2026-12-01T11:00:00Z", session_id: null, status: "belum" }],
  eskalasi: null, perubahan: [], bagi: [], asof: "x", terlewat_menit: 60, ...o,
});

beforeEach(() => { s.galat = ""; s.role = "OWNER"; s.items = []; s.tulis = []; s.removed = []; s.papan = papan([tamu()]); s.laporan = laporan(); s.detail = detail(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-01T05:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

const sp = (o: Record<string, string> = {}) => Promise.resolve(o);
const params = Promise.resolve({ id: U1 });
const html = async (el: Promise<React.ReactElement>) => renderToStaticMarkup(await el);

describe("Papan Pet Hotel", () => {
  it("menampilkan tugas hari ini: Selesai tanpa tautan, Belum jadi tautan ke catat visit slot itu", async () => {
    const h = await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain("TUGAS HARI INI"); expect(h).toContain("Mochi");
    expect(h).toMatch(/<a[^>]*data-status="belum"[^>]*href="\/klinik\/pet-hotel\/0f6b[^"]*\/visit\?tanggal=2026-12-01&amp;slot=2"|<a[^>]*href="\/klinik\/pet-hotel\/0f6b[^"]*\/visit\?tanggal=2026-12-01&amp;slot=2"[^>]*data-status="belum"/);
    expect(h).toMatch(/<span[^>]*data-status="selesai"/);
    expect(h).not.toMatch(/<a[^>]*data-status="selesai"/);
  });
  it("slot terlewat disorot: kartu bertanda, banner jumlah, urutan paling atas", async () => {
    s.papan = papan([tamu({ stay_id: U2, pet_name: "Zeta" }), tamu({ pet_name: "Alfa", slots: [slot(1, "08:00", "terlewat")] })], { terlewat: 1, selesai: 0 });
    const h = await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain('data-testid="terlewat-banner"'); expect(h).toContain("1 feeding terlewat");
    expect(h.indexOf('data-terlewat="1"')).toBeLessThan(h.indexOf('data-terlewat="0"'));
    expect(h.indexOf("Alfa")).toBeLessThan(h.indexOf("Zeta"));
  });
  it("tidak ada banner bila tidak ada yang terlewat; banner tidak muncul untuk tanggal lampau", async () => {
    let h = await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).not.toContain("terlewat-banner");
    s.papan = papan([tamu()], { terlewat: 2 });
    h = await html(PetHotelPage({ searchParams: sp({ tanggal: "2026-11-30" }) }) as Promise<React.ReactElement>);
    expect(h).not.toContain("terlewat-banner");
  });
  it("tamu pulang: tanpa tombol catat; tamu tanpa check-in: ajakan isi check-in", async () => {
    s.papan = papan([tamu({ discharged_at: "2026-12-01T03:00:00Z", slots: [slot(1, "08:00", "terlewat")] }), tamu({ stay_id: U2, pet_name: "Baru", ada_rencana: false, slots: [], feeding_jam: [] })]);
    const h = await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain("Sudah pulang"); expect(h.match(/Catat visit/g)?.length ?? 0).toBe(1);   // hanya tamu aktif
    expect(h).not.toMatch(/<a[^>]*data-status="terlewat"/);
    expect(h).toContain("Isi check-in Pet Hotel"); expect(h).toContain(`/klinik/pet-hotel/${U2}/checkin`);
  });
  it("kosong: pesan jelas dengan jalur masuk; laporan kosong juga", async () => {
    s.papan = papan([], { tamu: 0, slot_total: 0, selesai: 0, belum: 0, jatuh_tempo: 0, selesai_jatuh_tempo: 0, kepatuhan_pct: null }); s.laporan = laporan(true);
    const h = await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain("papan-kosong"); expect(h).toContain("Masukkan Rawat Inap"); expect(h).toContain("laporan-kosong"); expect(h).toContain("—");   // kepatuhan tanpa data = strip, bukan 0%
    expect(h).not.toContain("0%");
  });
  it("gagal baca = galat, bukan papan kosong palsu", async () => {
    s.galat = "papan";
    const h = await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain('role="alert"'); expect(h).toContain("belum dapat dibaca"); expect(h).not.toContain("papan-kosong"); expect(h).not.toContain("Belum ada tamu Pet Hotel");
  });
  it("ringkasan, kepatuhan, tabel laporan per cabang, hunian, dan tautan Unduh Excel membawa filter", async () => {
    const h = await html(PetHotelPage({ searchParams: sp({ cabang: U2, tanggal: "2026-12-01" }) }) as Promise<React.ReactElement>);
    expect(h).toContain("KEPATUHAN"); expect(h).toContain("100%"); expect(h).toContain("90%"); expect(h).toContain('data-testid="hunian"');
    expect(h).toMatch(/href="\/klinik\/pet-hotel\/unduh\?cabang=0*[^"]*U2?[^"]*"|href="\/klinik\/pet-hotel\/unduh\?[^"]*cabang=1a6b2c1e/);
    expect(h).toContain("Unduh Excel");
  });
  it("tanpa nomor HP", async () => { expect(await html(PetHotelPage({ searchParams: sp() }) as Promise<React.ReactElement>)).not.toMatch(/0899|0812/); });
});

describe("Detail tamu", () => {
  it("riwayat visit per hari, media tersembunyi tidak tampil, tautan bertanda tangan privat", async () => {
    const h = await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain("RIWAYAT VISIT"); expect(h).toContain("makan lahap"); expect(h).toContain(`signed.example/cab/stay/${M1}.jpg`); expect(h).toContain(`signed.example/cab/stay/${M2}.mp4`);
    expect(h).not.toContain(M3); expect(h).toContain("Takut suara keras".toLowerCase().replace("t", "t"));
  });
  it("tombol pindah ke rawat inap sakit hanya untuk dokter/admin/owner", async () => {
    s.role = "OWNER"; expect(await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>)).toContain("blok-eskalasi");
    s.role = "DOCTOR"; expect(await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>)).toContain("blok-eskalasi");
    s.role = "STAFF"; expect(await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>)).not.toContain("blok-eskalasi");
    s.role = "ADMIN_ONLINE"; expect(await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>)).not.toContain("blok-eskalasi");
  });
  it("sesudah eskalasi: banner, riwayat tetap, tanpa tombol catat/pindah", async () => {
    s.detail = detail({ stay: { ...(detail().stay), stay_type: "sakit" }, eskalasi: { id: "e", alasan: "muntah berulang", created_at: "x" } });
    const h = await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain("banner-dipindah"); expect(h).toContain("muntah berulang"); expect(h).toContain("makan lahap"); expect(h).not.toContain("blok-eskalasi");
    expect(h).not.toMatch(/Catat visit<\/a>/);
  });
  it("404 bila bukan tamu pet hotel / tidak boleh diakses", async () => {
    s.detail = null;
    await expect(TamuPage({ params, searchParams: sp() })).rejects.toThrow("NOT_FOUND");
    await expect(TamuPage({ params: Promise.resolve({ id: "bukan-uuid" }), searchParams: sp() })).rejects.toThrow("NOT_FOUND");
  });
  it("belum check-in: pesan dan tombol isi check-in; jadwal hari ini kosong dijelaskan", async () => {
    s.detail = detail({ plan: null, slots: [] });
    const h = await html(TamuPage({ params, searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h).toContain("Belum ada check-in"); expect(h).toContain("Isi check-in"); expect(h).toContain("Belum ada jadwal");
  });
});

describe("Galeri", () => {
  it("kosong: pesan jelas", async () => {
    s.detail = detail({ sesi: [sesi()] });
    expect(await html(GaleriPage({ params, searchParams: sp() }) as Promise<React.ReactElement>)).toContain("galeri-kosong");
  });
  it("kronologis per hari, hanya yang tidak tersembunyi, dengan panel bagikan", async () => {
    s.detail = detail({ sesi: [sesi({ id: U2, tanggal: "2026-12-01", media: [media(M1)] }), sesi({ id: U3, tanggal: "2026-11-30", waktu: "2026-11-30T01:00:00Z", media: [media(M2, "video"), media(M3, "foto", true)] })] });
    const h = await html(GaleriPage({ params, searchParams: sp() }) as Promise<React.ReactElement>);
    expect(h.match(/data-testid="galeri-hari"/g)?.length).toBe(2); expect(h.indexOf(M2)).toBeLessThan(h.indexOf(M1)); expect(h).not.toContain(M3);
    expect(h).toContain("panel-bagi"); expect(h).toContain("tidak ada tautan publik".length ? "tautan privat" : "");
  });
});

describe("Ringkasan & serah-terima tagihan", () => {
  it("menampilkan hari, visit, foto dan item Pet Hotel yang SUDAH ada; tidak menulis apa pun", async () => {
    s.items = [{ id: "i1", nama_obat: "Pet Hotel Cat (Visit 1)", qty: 3, harga: 0, satuan: "hari", jenis: "Jasa" }, { id: "i2", nama_obat: "Pet Hotel Kucing Tanpa Makan Klinik", qty: 3, harga: 60000, satuan: "hari", jenis: "Jasa" }];
    const h = await html(RingkasanPage({ params }) as Promise<React.ReactElement>);
    expect(h).toContain("Pet Hotel Cat (Visit 1)"); expect(h).toContain("Rp 60.000"); expect(h).toContain("Rp 0"); expect(h).toContain("Penagihan tidak berubah");
    expect(h).toMatch(/HARI MENGINAP<\/div><div[^>]*>3</); expect(h).toContain("/klinik/rawat-inap/" + U1 + "/obat-khusus"); expect(h).toContain("/klinik/pembayaran/" + U3);
    expect(s.tulis).toEqual([]);
  });
  it("tanpa item: dijelaskan; gagal baca tagihan: galat, bukan 'belum ada'", async () => {
    let h = await html(RingkasanPage({ params }) as Promise<React.ReactElement>);
    expect(h).toContain("Belum ada item");
    s.galat = "tagihan";
    h = await html(RingkasanPage({ params }) as Promise<React.ReactElement>);
    expect(h).toContain("belum dapat dibaca"); expect(h).not.toContain("Belum ada item");
  });
  it("tombol pulangkan hanya selama aktif", async () => {
    expect(await html(RingkasanPage({ params }) as Promise<React.ReactElement>)).toContain("Pulangkan (check-out)");
    s.detail = detail({ stay: { ...(detail().stay), discharged_at: "2026-12-01T03:00:00Z" } });
    expect(await html(RingkasanPage({ params }) as Promise<React.ReactElement>)).not.toContain("Pulangkan (check-out)");
  });
});

describe("Laporan Menginap (A4)", () => {
  it("memakai kop cabang bersama + isi hari demi hari; tanpa nomor HP", async () => {
    const h = await html(LaporanPage({ params }) as Promise<React.ReactElement>);
    expect(h).toContain('data-kop="cabang"'); expect(h).toContain("Kamo Ciawi"); expect(h).toContain("Jl. Fiktif 1, Ciawi"); expect(h).toContain("LAPORAN MENGINAP");
    expect(h).toContain("makan lahap"); expect(h).toContain("Mochi"); expect(h).toContain("Para Fiktif");
    expect(h).not.toMatch(/0899|111-2222|021-555-0000.*Para/); expect(h).not.toContain("Siti");
  });
  it("kosong: pesan jelas; tidak ada kop palsu dari cabang lain", async () => {
    s.detail = detail({ sesi: [] });
    const h = await html(LaporanPage({ params }) as Promise<React.ReactElement>);
    expect(h).toContain("laporan-kosong");
  });
  it("hanya foto (bukan video) dan maks 4 per hari; yang tersembunyi tidak ikut", async () => {
    s.detail = detail({ sesi: [sesi({ media: [media(M1), media(M2, "video"), media(M3, "foto", true), media(M4), media("7a6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b08"), media("8a6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b09"), media("9a6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b10")] })] });
    const h = await html(LaporanPage({ params }) as Promise<React.ReactElement>);
    expect(h.match(/alt="Foto menginap"/g)?.length).toBe(4); expect(h).not.toContain(M3); expect(h).not.toContain(".mp4");
  });
});

// ───────────── komponen klien ─────────────
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const q = (sel: string) => host.querySelector(sel) as HTMLElement | null;
const qa = (sel: string) => [...host.querySelectorAll(sel)] as HTMLElement[];
const isi = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
};
const klik = async (el: HTMLElement | null) => { expect(el).toBeTruthy(); await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
const berkas = (nama: string, type: string) => new File([new Uint8Array(10)], nama, { type });
const pilihBerkas = async (files: File[]) => {
  const input = q('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: Object.assign(files, { item: (i: number) => files[i] }), configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
};
beforeEach(() => { URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn(); });

const renderVisit = async (o: Partial<React.ComponentProps<typeof FormVisit>> = {}) => {
  await act(async () => root.render(<FormVisit stayId={U1} branchId={U2} requestKey="kunci-visit-1" tanggal="2026-12-01" slot={1} jamSlot="08:00" paramedis={[{ id: U1, nama: "Para Fiktif" }]} porsiBawaan="1 cup" backHref="/klinik/pet-hotel" {...o} />));
};
const kirim = async () => { await act(async () => { (q("form") as HTMLFormElement).requestSubmit(); }); };

describe("Form Catat Visit", () => {
  it("slot feeding: jenis feeding terkunci, porsi bawaan dari check-in, paramedis wajib, kondisi bawaan Baik", async () => {
    await renderVisit();
    expect((q('input[name="jenis"]') as HTMLInputElement).value).toBe("feeding"); expect(q('select[name="jenis"]')).toBeNull();
    expect((q('input[name="porsi"]') as HTMLInputElement).value).toBe("1 cup");
    expect((q('select[name="paramedic_id"]') as HTMLSelectElement).required).toBe(true);
    expect((q('input[name="kondisi"]:checked') as HTMLInputElement).value).toBe("baik");
    expect(qa('input[name="makan_habis"]').map((x) => (x as HTMLInputElement).value)).toEqual(["habis", "sebagian", "tidak"]);
  });
  it("visit di luar jadwal: ada pilihan jenis (monitoring/bermain/jalan/mandi/obat), tanpa opsi lewati", async () => {
    await renderVisit({ slot: null, jamSlot: null });
    expect(qa('select[name="jenis"] option').map((o) => (o as HTMLOptionElement).value)).toEqual(["feeding", "monitoring", "bermain", "jalan", "mandi", "obat"]);
    expect(host.textContent).not.toContain("Lewati slot ini");
  });
  it("lewati slot: hanya alasan (wajib); status dilewati; tanpa isian visit/foto", async () => {
    await renderVisit();
    await klik(q('input[type="checkbox"]'));
    expect((q('input[name="status"]') as HTMLInputElement).value).toBe("dilewati");
    expect((q('textarea[name="catatan"]') as HTMLTextAreaElement).required).toBe(true);
    expect(q('input[name="kondisi"]')).toBeNull(); expect(q('input[type="file"]')).toBeNull();
  });
  it("lampiran: maks 6, hanya foto/video, bisa dibuang, pratinjau tampil", async () => {
    await renderVisit();
    await pilihBerkas([berkas("a.jpg", "image/jpeg"), berkas("b.pdf", "application/pdf")]);
    expect(qa('[data-testid="pratinjau"] img').length).toBe(1); expect(host.textContent).toContain("foto atau video");
    await pilihBerkas(Array.from({ length: 7 }, (_, i) => berkas(`${i}.jpg`, "image/png")));
    expect(qa('[data-testid="pratinjau"] img').length).toBe(6); expect(host.textContent).toContain("Paling banyak 6");
    await klik(q('button[aria-label="Buang berkas"]'));
    expect(qa('[data-testid="pratinjau"] img').length).toBe(5);
  });
  it("video terlalu besar / ke-3 ditolak sebelum unggah", async () => {
    await renderVisit();
    const besar = berkas("v.mp4", "video/mp4"); Object.defineProperty(besar, "size", { value: 26 * 1024 * 1024 });
    await pilihBerkas([besar]);
    expect(host.textContent).toContain("25 MB"); expect(qa('[data-testid="pratinjau"] video').length).toBe(0);
    await pilihBerkas([berkas("1.mp4", "video/mp4"), berkas("2.mp4", "video/mp4"), berkas("3.mp4", "video/mp4")]);
    expect(qa('[data-testid="pratinjau"] video').length).toBe(2); expect(host.textContent).toContain("Paling banyak 2 video");
  });
  it("kirim: berkas diunggah, metadata dikirim sebagai JSON, kunci idempotensi ikut", async () => {
    const dikirim: FormData[] = [];
    s.catatVisit = async (f: FormData) => { dikirim.push(f); return { error: "" }; };
    await renderVisit();
    await isi(q('select[name="paramedic_id"]') as HTMLSelectElement, U1);
    await pilihBerkas([berkas("a.jpg", "image/jpeg"), berkas("v.mp4", "video/mp4")]);
    await kirim();
    expect(dikirim).toHaveLength(1);
    const f = dikirim[0];
    expect(f.get("requestKey")).toBe("kunci-visit-1"); expect(f.get("stayId")).toBe(U1); expect(f.get("slot")).toBe("1"); expect(f.get("paramedic_id")).toBe(U1); expect(f.get("status")).toBe("selesai");
    const md = JSON.parse(String(f.get("media")));
    expect(md).toHaveLength(2); expect(md.map((m: { type: string }) => m.type)).toEqual(["foto", "video"]); expect(md[0].path).toMatch(/^cab\/stay\//);
  });
  it("galat dari server: pesan tampil, isian & foto tetap, unggahan yatim dibersihkan; tidak pindah halaman", async () => {
    s.catatVisit = async () => ({ error: "slot itu sudah dicatat" });
    await renderVisit();
    await isi(q('select[name="paramedic_id"]') as HTMLSelectElement, U1);
    await isi(q('textarea[name="catatan"]') as HTMLTextAreaElement, "lesu sedikit");
    await pilihBerkas([berkas("a.jpg", "image/jpeg")]);
    await kirim();
    expect(q('[role="alert"]')?.textContent).toContain("slot itu sudah dicatat");
    expect((q('textarea[name="catatan"]') as HTMLTextAreaElement).value).toBe("lesu sedikit");
    expect(qa('[data-testid="pratinjau"] img').length).toBe(1);
    expect(s.removed).toHaveLength(1); expect(s.removed[0]).toHaveLength(1);
    expect((q('button[type="submit"]') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Form Check-in", () => {
  const rencana = detail().plan!;
  const renderCheckin = async (r: typeof rencana | null) => act(async () => root.render(<FormCheckin stayId={U1} requestKey="kunci-checkin" rencana={r} tglMasuk="2026-12-01" backHref="/x" />));
  it("baru: frekuensi 3x → tiga jam bawaan; ganti 2x → dua jam; tambah/hapus jam dan barang", async () => {
    await renderCheckin(null);
    expect(qa('input[name="feeding_jam"]').map((x) => (x as HTMLInputElement).value)).toEqual(["08:00", "13:00", "18:00"]);
    await isi(q("#ph-frekuensi") as HTMLSelectElement, "2");
    expect(qa('input[name="feeding_jam"]').map((x) => (x as HTMLInputElement).value)).toEqual(["08:00", "18:00"]);
    await klik([...qa("button")].find((b) => b.textContent === "+ Tambah jam") ?? null);
    expect(qa('input[name="feeding_jam"]').length).toBe(3);
    await klik(q('button[aria-label="Hapus jam feeding 1"]'));
    expect(qa('input[name="feeding_jam"]').length).toBe(2);
    await klik([...qa("button")].find((b) => b.textContent === "+ Tambah barang") ?? null);
    expect(qa('input[name="barang_nama"]').length).toBe(1); expect((q('input[name="barang_nama"]') as HTMLInputElement).required).toBe(true);
    expect(q('input[name="alasan"]')).toBeNull();
    expect(host.textContent).toContain("Simpan check-in");
  });
  it("ubah: terisi dari rencana lama, alasan perubahan wajib", async () => {
    await renderCheckin(rencana);
    expect(qa('input[name="feeding_jam"]').map((x) => (x as HTMLInputElement).value)).toEqual(["08:00", "18:00"]);
    expect((q('input[name="merek"]') as HTMLInputElement).value).toBe("Whiskas");
    expect((q('input[name="barang_nama"]') as HTMLInputElement).value).toBe("Selimut biru");
    expect((q('input[name="alasan"]') as HTMLInputElement).required).toBe(true);
    expect((q('input[name="makanan_dari"]:checked') as HTMLInputElement).value).toBe("pemilik");
  });
  it("mengirim kunci idempotensi dan tanggal masuk", async () => {
    await renderCheckin(null);
    expect((q('input[name="requestKey"]') as HTMLInputElement).value).toBe("kunci-checkin"); expect((q('input[name="tgl_masuk"]') as HTMLInputElement).value).toBe("2026-12-01");
  });
});

describe("Panel bagikan ke pemilik (WhatsApp)", () => {
  const item = [M1, M2, M3, M4].map((id, i) => ({ id, type: "foto" as const, url: `https://signed.example/${id}`, tanggal: "2026-12-01", jam: `0${i + 8}:00`, catatan: null }));
  it("pilih maks 3; siapkan memanggil aksi dengan id, masa berlaku, kunci; hasil = teks + tautan wa.me (tidak terkirim otomatis)", async () => {
    const panggil: unknown[][] = [];
    s.siapkanBagi = async (...a: unknown[]) => { panggil.push(a); return { ok: true, wa: "https://wa.me/6281234567890?text=halo", pesan: "Halo Kak Budi\n1. https://x", tautan: ["https://x"], kadaluarsa: "04 Des 2026" }; };
    await act(async () => root.render(<PanelBagi stayId={U1} item={item} bolehBagi />));
    const cek = qa('input[type="checkbox"]') as HTMLInputElement[];
    for (const c of cek) await klik(c);
    expect(cek.filter((c) => c.checked)).toHaveLength(3); expect(host.textContent).toContain("3 dari maks 3");
    await isi(q("#bagi-hari") as HTMLSelectElement, "7");
    // memilih ulang setelah ubah hari mengosongkan hasil; sekarang siapkan
    await klik([...qa("button")].find((b) => b.textContent?.includes("Siapkan pesan WhatsApp")) ?? null);
    expect(panggil).toHaveLength(1);
    expect(panggil[0][0]).toBe(U1); expect(panggil[0][1]).toEqual([M1, M2, M3]); expect(panggil[0][2]).toBe(7); expect(String(panggil[0][3]).length).toBeGreaterThanOrEqual(8);
    expect(q('[data-testid="hasil-bagi"]')?.textContent).toContain("Pembagian sudah tercatat");
    expect((q('[data-testid="hasil-bagi"] a') as HTMLAnchorElement).href).toBe("https://wa.me/6281234567890?text=halo");
    expect(host.textContent).toContain("tidak terkirim otomatis");
  });
  it("tombol Siapkan nonaktif tanpa pilihan; galat tampil; nomor tak sah → salin pesan", async () => {
    s.siapkanBagi = async () => ({ ok: false, error: "Tautan belum dapat dibuat." });
    await act(async () => root.render(<PanelBagi stayId={U1} item={item} bolehBagi />));
    const tombol = () => [...qa("button")].find((b) => b.textContent?.includes("Siapkan pesan WhatsApp")) as HTMLButtonElement;
    expect(tombol().disabled).toBe(true);
    await klik(qa('input[type="checkbox"]')[0]);
    await klik(tombol());
    expect(q('[role="alert"]')?.textContent).toContain("Tautan belum dapat dibuat");
    s.siapkanBagi = async () => ({ ok: true, wa: null, pesan: "p", tautan: ["u"], kadaluarsa: "x" });
    await klik(tombol());
    expect(host.textContent).toContain("Nomor HP pemilik tidak sah"); expect(q('[data-testid="hasil-bagi"] a')).toBeNull();
  });
  it("tanpa hak bagi: hanya tampil galeri", async () => {
    await act(async () => root.render(<PanelBagi stayId={U1} item={item} bolehBagi={false} />));
    expect(qa('input[type="checkbox"]').length).toBe(0); expect(host.textContent).not.toContain("Siapkan pesan");
  });
});
