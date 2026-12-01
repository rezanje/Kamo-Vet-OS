import { describe, expect, it } from "vitest";
import {
  BADGE_STATUS, BATAS, LABEL_STATUS, adaTerlewat, adalahStatusSlot, bacaFormCheckin, bacaFormVisit, datetimeLokalWIB, ekstensiMedia, hariMenginap, jalurMedia, jamDariFrekuensi, jamWIB,
  jenisMedia, kelompokPerHari, labelFrekuensi, labelKondisi, normalisasiHpWa, periksaBerkasPilihan, pesanBagiPemilik, pesanGalatPetHotel, ringkasMenginap, tanggalPendekWIB,
  tanggalSah, tanggalWIB, tautanWa, ukuranKompres, urutkanTamuPapan, validasiCheckin, validasiMedia, validasiVisit, waktuDariInput,
  type Detail, type MasukanCheckin, type MasukanVisit, type SesiDetail, type TamuPapan,
} from "@/lib/pet-hotel";
import { rentangLaporan } from "@/lib/pet-hotel-server";

const U1 = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b01";
const U2 = "1a6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b02";
const U3 = "2b6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b03";

const checkin = (o: Partial<MasukanCheckin> = {}): MasukanCheckin => ({
  makanan_dari: "klinik", merek: "RC", porsi: "1 cup", frekuensi: 3, feeding_jam: ["08:00", "13:00", "18:00"], obat_rutin: "", rencana_keluar: "2026-12-05",
  barang: [{ nama: "Selimut", jumlah: "1", catatan: "biru" }], barang_catatan: "", kontak_darurat_nama: "Budi", kontak_darurat_hp: "0812-3456-7890", perilaku: "", alergi: "", ...o,
});
const visit = (o: Partial<MasukanVisit> = {}): MasukanVisit => ({
  tanggal: "2026-12-01", slot: 1, status: "selesai", jenis: "feeding", waktu: "2026-12-01T08:10", porsi: "1 cup", makan_habis: "habis", minum: "normal", bab: "normal", bak: "normal",
  kondisi: "baik", catatan: "lahap", paramedic_id: U1, media: [], ...o,
});
const HARI = { hariIni: "2026-12-01" };

describe("pet-hotel: check-in", () => {
  it("rencana sah: jam diurut, barang dirapikan, kosong jadi null", () => {
    const r = validasiCheckin(checkin({ feeding_jam: ["18:00", "08:00"], barang: [{ nama: " Mainan ", jumlah: "", catatan: "" }, { nama: "", jumlah: "", catatan: "" }], merek: "", kontak_darurat_hp: "" }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.feeding_jam).toEqual(["08:00", "18:00"]);
      expect(r.data.barang_titipan).toEqual([{ nama: "Mainan", jumlah: null, catatan: null }]);
      expect(r.data.merek).toBeNull();
      expect(r.data.kontak_darurat_hp).toBeNull();
    }
  });
  it.each([
    [{ makanan_dari: "tetangga" }, /makanan/], [{ makanan_dari: "" }, /makanan/], [{ feeding_jam: ["8:00"] }, /JJ:MM/], [{ feeding_jam: ["24:00"] }, /JJ:MM/], [{ feeding_jam: ["08:00", "08:00"] }, /kembar/],
    [{ feeding_jam: ["01:00", "02:00", "03:00", "04:00", "05:00", "06:00", "07:00"] }, /paling banyak 6/], [{ rencana_keluar: "besok" }, /tanggal/], [{ kontak_darurat_hp: "abc" }, /kontak darurat/],
    [{ barang: [{ nama: "", jumlah: "2", catatan: "" }] }, /nama untuk setiap/], [{ barang: Array.from({ length: 31 }, (_, i) => ({ nama: `b${i}`, jumlah: "", catatan: "" })) }, /paling banyak 30/],
    [{ barang: [{ nama: "x".repeat(121), jumlah: "", catatan: "" }] }, /maks 120/], [{ obat_rutin: "x".repeat(1001) }, /terlalu panjang/], [{ alergi: "x".repeat(1001) }, /terlalu panjang/],
  ] as [Partial<MasukanCheckin>, RegExp][])("menolak %j", (ubah, pesan) => {
    const r = validasiCheckin(checkin(ubah));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(pesan);
  });
  it("jam feeding kosong sah (tanpa jadwal)", () => {
    const r = validasiCheckin(checkin({ feeding_jam: [] }));
    expect(r.ok && r.data.feeding_jam).toEqual([]);
  });
  it("formulir → masukan: baris barang sejajar, jam berulang", () => {
    const f = new FormData();
    f.set("makanan_dari", "pemilik"); f.set("merek", " X "); f.append("feeding_jam", "08:00"); f.append("feeding_jam", "18:00");
    f.append("barang_nama", "Bantal"); f.append("barang_jumlah", "2"); f.append("barang_baris_catatan", "kotak"); f.append("barang_nama", "Bola"); f.append("barang_jumlah", ""); f.append("barang_baris_catatan", "");
    const m = bacaFormCheckin(f);
    expect(m.makanan_dari).toBe("pemilik"); expect(m.merek).toBe("X"); expect(m.feeding_jam).toEqual(["08:00", "18:00"]);
    expect(m.barang).toEqual([{ nama: "Bantal", jumlah: "2", catatan: "kotak" }, { nama: "Bola", jumlah: "", catatan: "" }]);
  });
  it("frekuensi bawaan: 0 sampai 4, selain itu dibatasi", () => {
    expect(jamDariFrekuensi(0)).toEqual([]); expect(jamDariFrekuensi(1)).toEqual(["08:00"]); expect(jamDariFrekuensi(2)).toEqual(["08:00", "18:00"]);
    expect(jamDariFrekuensi(3)).toEqual(["08:00", "13:00", "18:00"]); expect(jamDariFrekuensi(4)).toHaveLength(4); expect(jamDariFrekuensi(9)).toHaveLength(4); expect(jamDariFrekuensi(-2)).toEqual([]);
    const a = jamDariFrekuensi(3); a.push("x"); expect(jamDariFrekuensi(3)).toHaveLength(3);
  });
  it("label frekuensi", () => {
    expect(labelFrekuensi([])).toBe("Tanpa jadwal feeding");
    expect(labelFrekuensi(["08:00", "18:00"])).toBe("2x sehari (08:00, 18:00)");
  });
});

describe("pet-hotel: catat visit", () => {
  it("visit selesai sah: hanya isian terisi dikirim, waktu berzona WIB", () => {
    const r = validasiVisit(visit({ porsi: "", minum: "", catatan: "" }), HARI);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.slot).toBe(1);
      expect(r.data.session).toMatchObject({ status: "selesai", jenis: "feeding", kondisi: "baik", paramedic_id: U1, porsi: null, minum: null, catatan: null, waktu: "2026-12-01T08:10:00+07:00" });
    }
  });
  it.each([
    [{ tanggal: "2026-13-40" }, /Tanggal/], [{ tanggal: "2026-12-02" }, /belum tiba/], [{ tanggal: "2026-11-28" }, /2 hari/], [{ slot: 7 }, /Slot/], [{ slot: 0 }, /Slot/], [{ slot: 1.5 }, /Slot/],
    [{ status: "mungkin" as never }, /Status/], [{ jenis: "tidur", slot: null }, /jenis/], [{ jenis: "mandi", slot: 1 }, /Feeding/], [{ kondisi: "" }, /kondisi/], [{ kondisi: "ceria" }, /kondisi/],
    [{ makan_habis: "banyak" }, /makan/], [{ minum: "banyak" }, /minum/], [{ bab: "keras" }, /BAB/], [{ bak: "keras" }, /BAK/], [{ paramedic_id: "" }, /paramedis/], [{ paramedic_id: "bukan-uuid" }, /paramedis/],
    [{ catatan: "x".repeat(1001) }, /1000/], [{ porsi: "x".repeat(121) }, /120/], [{ waktu: "kemarin" }, /Waktu/],
  ] as [Partial<MasukanVisit>, RegExp][])("menolak %j", (ubah, pesan) => {
    const r = validasiVisit(visit(ubah), HARI);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(pesan);
  });
  it("mundur tepat 2 hari boleh, 3 hari tidak; hari ini boleh", () => {
    expect(validasiVisit(visit({ tanggal: "2026-11-29" }), HARI).ok).toBe(true);
    expect(validasiVisit(visit({ tanggal: "2026-11-28" }), HARI).ok).toBe(false);
    expect(validasiVisit(visit({ tanggal: "2026-12-01" }), HARI).ok).toBe(true);
  });
  it("slot dilewati: alasan minimal 3 huruf, wajib slot, tanpa media", () => {
    const l = (o: Partial<MasukanVisit>) => validasiVisit(visit({ status: "dilewati", kondisi: "", paramedic_id: "", ...o }), HARI);
    expect(l({ catatan: "" }).ok).toBe(false);
    expect(l({ catatan: "ab" }).ok).toBe(false);
    const tanpaSlot = l({ slot: null, catatan: "tidur" });
    expect(!tanpaSlot.ok && tanpaSlot.error).toMatch(/slot jadwal/);
    const ok = l({ catatan: "kucing tidur pulas", media: [{ path: "x", type: "foto", mime: "image/jpeg", size: 1 }] });
    expect(ok.ok).toBe(true);
    if (ok.ok) { expect(ok.data.media).toEqual([]); expect(ok.data.session).toMatchObject({ status: "dilewati", jenis: "feeding", catatan: "kucing tidur pulas" }); }
  });
  it("visit di luar jadwal: jenis bebas, slot null", () => {
    const r = validasiVisit(visit({ slot: null, jenis: "mandi" }), HARI);
    expect(r.ok && r.data.slot).toBeNull();
  });
  it("formulir → masukan: media dari JSON, status, slot kosong = null", () => {
    const f = new FormData();
    f.set("tanggal", "2026-12-01"); f.set("slot", ""); f.set("status", "selesai"); f.set("jenis", "bermain"); f.set("kondisi", "baik"); f.set("paramedic_id", U1);
    f.set("media", JSON.stringify([{ path: "a/b/c.jpg", type: "foto", mime: "image/jpeg", size: 1000 }, null, { path: 5, type: "video", mime: "video/mp4", size: "12" }]));
    const m = bacaFormVisit(f);
    expect(m.slot).toBeNull(); expect(m.jenis).toBe("bermain");
    expect(m.media).toEqual([{ path: "a/b/c.jpg", type: "foto", mime: "image/jpeg", size: 1000 }, { path: "5", type: "video", mime: "video/mp4", size: 12 }]);
    f.set("media", "bukan json"); expect(bacaFormVisit(f).media).toEqual([]);
    f.set("slot", "2"); f.set("status", "dilewati"); expect(bacaFormVisit(f)).toMatchObject({ slot: 2, status: "dilewati" });
    f.set("status", "apa saja"); expect(bacaFormVisit(f).status).toBe("selesai");
  });
});

describe("pet-hotel: media", () => {
  const foto = (size = 1000) => ({ path: "p", type: "foto" as const, mime: "image/jpeg", size });
  const video = (size = 1000) => ({ path: "v", type: "video" as const, mime: "video/mp4", size });
  it("batas jumlah, video, ukuran, jenis", () => {
    expect(validasiMedia([]).ok).toBe(true);
    expect(validasiMedia(Array.from({ length: 6 }, () => foto())).ok).toBe(true);
    expect(validasiMedia(Array.from({ length: 7 }, () => foto())).ok).toBe(false);
    expect(validasiMedia([video(), video()]).ok).toBe(true);
    expect(validasiMedia([video(), video(), video()]).ok).toBe(false);
    expect(validasiMedia([foto(BATAS.fotoMaksByte)]).ok).toBe(true);
    expect(validasiMedia([foto(BATAS.fotoMaksByte + 1)]).ok).toBe(false);
    expect(validasiMedia([foto(5 * 1024 * 1024)]).ok).toBe(true); expect(validasiMedia([foto(5 * 1024 * 1024 + 1)]).ok).toBe(false);   // angka harus sama dengan SQL (5 MB)
    expect(validasiMedia([video(25 * 1024 * 1024)]).ok).toBe(true); expect(validasiMedia([video(25 * 1024 * 1024 + 1)]).ok).toBe(false);
    expect(validasiMedia([video(BATAS.videoMaksByte)]).ok).toBe(true);
    expect(validasiMedia([video(BATAS.videoMaksByte + 1)]).ok).toBe(false);
    expect(validasiMedia([{ ...foto(), mime: "image/gif" }]).ok).toBe(false);
    expect(validasiMedia([{ ...video(), mime: "video/avi" }]).ok).toBe(false);
    expect(validasiMedia([foto(0)]).ok).toBe(false);
    expect(validasiMedia([foto(Number.NaN)]).ok).toBe(false);
    expect(validasiMedia([{ ...foto(), type: "dokumen" as never }]).ok).toBe(false);
  });
  it("jalur objek = <cabang>/<rawat inap>/<uuid>.<ext> huruf kecil; mime tak dikenal null", () => {
    expect(jalurMedia(U1.toUpperCase(), U2, U3, "image/jpeg")).toBe(`${U1}/${U2}/${U3}.jpg`);
    expect(jalurMedia(U1, U2, U3, "video/quicktime")).toBe(`${U1}/${U2}/${U3}.mov`);
    expect(jalurMedia(U1, U2, U3, "application/pdf")).toBeNull();
    expect(jalurMedia("x", U2, U3, "image/png")).toBeNull();
    expect(jalurMedia(U1, "../etc", U3, "image/png")).toBeNull();
    expect(ekstensiMedia("video/webm")).toBe("webm");
    expect(jenisMedia("image/heic")).toBe("foto"); expect(jenisMedia("video/mp4")).toBe("video"); expect(jenisMedia("text/plain")).toBeNull();
  });
  it("kompres: sisi terpanjang 1600, proporsi tetap, tidak diperbesar", () => {
    expect(ukuranKompres(4000, 3000)).toEqual({ lebar: 1600, tinggi: 1200 });
    expect(ukuranKompres(3000, 4000)).toEqual({ lebar: 1200, tinggi: 1600 });
    expect(ukuranKompres(800, 600)).toEqual({ lebar: 800, tinggi: 600 });
    expect(ukuranKompres(0, 600)).toEqual({ lebar: 0, tinggi: 0 });
    expect(ukuranKompres(10000, 1)).toEqual({ lebar: 1600, tinggi: 1 });
  });
  it("pemeriksaan berkas pilihan: foto lolos (dikompres), video dibatasi, selain itu ditolak", () => {
    expect(periksaBerkasPilihan({ type: "image/heic", size: 30_000_000 }, 0)).toBeNull();
    expect(periksaBerkasPilihan({ type: "video/mp4", size: 1000 }, 0)).toBeNull();
    expect(periksaBerkasPilihan({ type: "video/mp4", size: BATAS.videoMaksByte + 1 }, 0)).toMatch(/25 MB/);
    expect(periksaBerkasPilihan({ type: "video/mp4", size: 1 }, 2)).toMatch(/video/);
    expect(periksaBerkasPilihan({ type: "video/x-msvideo", size: 1 }, 0)).toMatch(/Format video/);
    expect(periksaBerkasPilihan({ type: "application/pdf", size: 1 }, 0)).toMatch(/foto atau video/);
  });
});

describe("pet-hotel: pembagian WhatsApp", () => {
  it("nomor: 08.. / 628.. / +628.. sah; lainnya null", () => {
    expect(normalisasiHpWa("0812-3456-7890")).toBe("6281234567890");
    expect(normalisasiHpWa("+62 812 3456 7890")).toBe("6281234567890");
    expect(normalisasiHpWa("6281234567890")).toBe("6281234567890");
    expect(normalisasiHpWa("81234567890")).toBe("6281234567890");
    expect(normalisasiHpWa("12345")).toBeNull(); expect(normalisasiHpWa(null)).toBeNull(); expect(normalisasiHpWa("")).toBeNull(); expect(normalisasiHpWa("abc")).toBeNull();
  });
  it("pesan memuat tautan bernomor, masa berlaku, dan pesan privasi; tanpa nomor HP", () => {
    const p = pesanBagiPemilik({ namaHewan: "Mochi", namaPemilik: "Budi", cabang: "Kamo Ciawi", tautan: ["https://x/1", "https://x/2"], hari: 3, kadaluarsa: "04 Des 2026" });
    expect(p).toContain("Halo Kak Budi"); expect(p).toContain("1. https://x/1"); expect(p).toContain("2. https://x/2"); expect(p).toContain("berlaku 3 hari"); expect(p).toContain("tidak diteruskan");
    expect(pesanBagiPemilik({ namaHewan: "Mochi", cabang: "K", tautan: ["u"], hari: 1, kadaluarsa: "x" })).toContain("Halo Kak,");
  });
  it("tautan wa.me: pesan di-encode penuh; nomor tak sah = null", () => {
    const t = tautanWa("081234567890", "a b&c?d#e\nbaris")!;
    expect(t.startsWith("https://wa.me/6281234567890?text=")).toBe(true);
    expect(t).not.toMatch(/[ #]|&c/);
    expect(decodeURIComponent(t.split("text=")[1])).toBe("a b&c?d#e\nbaris");
    expect(tautanWa("123", "x")).toBeNull();
  });
});

describe("pet-hotel: waktu & hari (WIB)", () => {
  it("tanggal sah", () => {
    expect(tanggalSah("2026-12-01")).toBe(true); expect(tanggalSah("2026-02-30")).toBe(false); expect(tanggalSah("01-12-2026")).toBe(false); expect(tanggalSah(null)).toBe(false); expect(tanggalSah("")).toBe(false);
  });
  it("WIB bukan UTC: 23.30 UTC sudah hari berikutnya di WIB", () => {
    expect(tanggalWIB("2026-11-30T23:30:00Z")).toBe("2026-12-01"); expect(jamWIB("2026-11-30T23:30:00Z")).toBe("06:30"); expect(jamWIB(null)).toBe("—"); expect(jamWIB("rusak")).toBe("—");
    expect(datetimeLokalWIB("2026-11-30T23:30:00Z")).toBe("2026-12-01T06:30");
  });
  it("input datetime-local → ISO +07:00; salah/mustahil null", () => {
    expect(waktuDariInput("2026-12-01T08:10")).toBe("2026-12-01T08:10:00+07:00");
    expect(waktuDariInput("2026-02-30T08:10")).toBeNull(); expect(waktuDariInput("")).toBeNull(); expect(waktuDariInput("2026-12-01 08:10")).toBeNull(); expect(waktuDariInput(null)).toBeNull();
  });
  it("hari menginap: masuk dan pulang hari sama = 1; tiap hari kalender dihitung", () => {
    expect(hariMenginap("2026-12-01T01:00:00Z", "2026-12-01T09:00:00Z")).toBe(1);
    expect(hariMenginap("2026-12-01T01:00:00Z", "2026-12-04T03:00:00Z")).toBe(4);
    expect(hariMenginap("2026-11-30T20:00:00Z", "2026-12-01T03:00:00Z")).toBe(1);   // keduanya 1 Des WIB
    expect(hariMenginap("2026-12-01T01:00:00Z", null, new Date("2026-12-03T05:00:00Z"))).toBe(3);
    expect(hariMenginap("2026-12-05T01:00:00Z", "2026-12-01T01:00:00Z")).toBe(1);
  });
  it("tanggal pendek", () => {
    expect(tanggalPendekWIB("2026-12-01")).toMatch(/01 Des(ember)? 2026/); expect(tanggalPendekWIB("rusak")).toBe("rusak");
  });
  it("rentang laporan: bawaan 14 hari, ditukar bila terbalik, dipotong 93 hari", () => {
    expect(rentangLaporan(undefined, undefined, "2026-12-01")).toEqual({ dari: "2026-11-18", sampai: "2026-12-01" });
    expect(rentangLaporan("2026-12-01", "2026-11-20", "2026-12-01")).toEqual({ dari: "2026-11-20", sampai: "2026-12-01" });
    expect(rentangLaporan("2025-01-01", "2026-12-01", "2026-12-01")).toEqual({ dari: "2026-08-31", sampai: "2026-12-01" });
    expect(rentangLaporan("rusak", "2026-12-01", "2026-12-01").dari).toBe("2026-11-18");
  });
});

const tamu = (o: Partial<TamuPapan> = {}): TamuPapan => ({
  stay_id: U1, branch_id: U2, branch_name: "Cabang A", pet_name: "Mochi", species: "Kucing", owner_name: "Budi", admitted_at: "2026-11-30T00:00:00Z", discharged_at: null, condition_status: "stabil",
  stay_type: "pet_hotel", ada_rencana: true, rencana_keluar: null, makanan_dari: "klinik", merek: null, porsi: null, feeding_jam: ["08:00"], alergi_ada: false, sesi_tambahan: 0, foto: 0,
  slots: [{ slot: 1, jam: "08:00", planned_at: "2026-12-01T01:00:00Z", status: "belum", session_id: null, waktu: null }], ...o,
});
const sesi = (o: Partial<SesiDetail> = {}): SesiDetail => ({
  id: U1, tanggal: "2026-12-01", slot: 1, jam_rencana: "08:00", status: "selesai", jenis: "feeding", waktu: "2026-12-01T01:10:00Z", porsi: null, makan_habis: "habis", minum: null, bab: null, bak: null,
  kondisi: "baik", catatan: "lahap", paramedic_id: U2, paramedic_name: "Para", revision: 1, recorded_at: "2026-12-01T01:11:00Z", recorded_by_name: "Staf", media: [], ...o,
});
const detail = (o: Partial<Detail> = {}): Detail => ({
  stay: { id: U1, branch_id: U2, branch_name: "Cabang A", visit_id: U3, stay_type: "pet_hotel", condition_status: "stabil", admitted_at: "2026-11-29T01:00:00Z", discharged_at: null, pet_name: "Mochi", species: "Kucing", breed: null, owner_name: "Budi", doctor_name: null },
  plan: null, sesi: [], slots: [], eskalasi: null, perubahan: [], bagi: [], asof: "2026-12-01T10:00:00Z", terlewat_menit: 60, ...o,
});

describe("pet-hotel: papan & ringkasan", () => {
  it("status slot: empat nilai dikenal, label & badge lengkap", () => {
    for (const s of ["belum", "selesai", "dilewati", "terlewat"]) { expect(adalahStatusSlot(s)).toBe(true); expect(LABEL_STATUS[s as "belum"]).toBeTruthy(); expect(BADGE_STATUS[s as "belum"]).toBeTruthy(); }
    expect(adalahStatusSlot("lain")).toBe(false); expect(adalahStatusSlot(null)).toBe(false);
    expect(BADGE_STATUS.terlewat).toBe("r"); expect(BADGE_STATUS.selesai).toBe("g");
  });
  it("tamu dengan slot terlewat diurut paling atas lalu menurut cabang & nama", () => {
    const a = tamu({ stay_id: "a", pet_name: "Zeta" });
    const b = tamu({ stay_id: "b", pet_name: "Alfa", slots: [{ slot: 1, jam: "08:00", planned_at: "x", status: "terlewat", session_id: null, waktu: null }] });
    const c = tamu({ stay_id: "c", pet_name: "Beta", branch_name: "Cabang 0" });
    expect(adaTerlewat(a)).toBe(false); expect(adaTerlewat(b)).toBe(true);
    expect(urutkanTamuPapan([a, c, b]).map((t) => t.stay_id)).toEqual(["b", "c", "a"]);
    expect([a, c, b].map((t) => t.stay_id)).toEqual(["a", "c", "b"]);   // tidak mengubah masukan
  });
  it("kelompok per hari: urut tanggal & waktu", () => {
    const k = kelompokPerHari([sesi({ id: "1", tanggal: "2026-12-02", waktu: "2026-12-02T03:00:00Z" }), sesi({ id: "2", waktu: "2026-12-01T09:00:00Z" }), sesi({ id: "3", waktu: "2026-12-01T01:00:00Z" })]);
    expect(k.map((g) => g.tanggal)).toEqual(["2026-12-01", "2026-12-02"]); expect(k[0].sesi.map((s) => s.id)).toEqual(["3", "2"]);
    expect(kelompokPerHari([])).toEqual([]);
  });
  it("ringkasan menginap: hitungan, foto tersembunyi tidak dihitung, kepatuhan hanya dari slot jatuh tempo", () => {
    const m = (id: string, type: "foto" | "video", hidden = false) => ({ id, path: id, type, mime: "x", size: 1, hidden, hidden_reason: hidden ? "buram" : null, created_at: "x" });
    const d = detail({
      sesi: [sesi({ id: "1", media: [m("a", "foto"), m("b", "foto", true), m("c", "video")] }), sesi({ id: "2", slot: null, jenis: "mandi", catatan: "mandi bersih", waktu: "2026-12-01T05:00:00Z", kondisi: "lesu" }),
             sesi({ id: "3", status: "dilewati", catatan: "tidur", kondisi: null, waktu: "2026-12-01T06:00:00Z" })],
      slots: [{ tanggal: "2026-12-01", slot: 1, jam: "08:00", planned_at: "2026-12-01T01:00:00Z", session_id: "1", status: "selesai" },
              { tanggal: "2026-12-01", slot: 2, jam: "13:00", planned_at: "2026-12-01T06:00:00Z", session_id: null, status: "terlewat" },
              { tanggal: "2026-12-01", slot: 3, jam: "18:00", planned_at: "2026-12-01T11:00:00Z", session_id: null, status: "belum" }],
    });
    const r = ringkasMenginap(d, new Date("2026-12-01T10:00:00Z"));
    expect(r).toMatchObject({ hari: 3, sesiSelesai: 2, sesiDilewati: 1, slotTerlewat: 1, sesiTambahan: 1, foto: 1, video: 1, kondisiTerakhir: "lesu", kepatuhanPct: 50 });
    expect(r.catatanKondisi).toEqual(["lahap", "mandi bersih"]);
    expect(labelKondisi("lesu")).toBe("Lesu"); expect(labelKondisi(null)).toBe("—");
    expect(ringkasMenginap(detail(), new Date("2026-12-01T10:00:00Z"))).toMatchObject({ sesiSelesai: 0, kepatuhanPct: null, kondisiTerakhir: null, foto: 0 });
  });
});

describe("pet-hotel: galat ramah", () => {
  it("pesan penjaga kita tampil apa adanya (baris pertama); selain itu pesan umum", () => {
    expect(pesanGalatPetHotel({ message: "PET_HOTEL_SLOT: slot itu tidak ada\nCONTEXT: x" })).toBe("slot itu tidak ada");
    expect(pesanGalatPetHotel({ message: "ACCESS_DENIED: cabang tidak dapat diakses" })).toBe("cabang tidak dapat diakses");
    expect(pesanGalatPetHotel({ message: "IDEMPOTENCY_CONFLICT: kunci dipakai" })).toBe("kunci dipakai");
    expect(pesanGalatPetHotel({ message: "ADMIN_ONLINE_FUNCTION_DENIED: fungsi ini tidak tersedia" })).toMatch(/tidak tersedia/);
    expect(pesanGalatPetHotel({ message: "ERROR: ADMIN_ONLINE_FUNCTION_DENIED x" })).toMatch(/Admin Online/);
    expect(pesanGalatPetHotel({ code: "PGRST202", message: "x" })).toMatch(/belum aktif/);
    expect(pesanGalatPetHotel({ code: "42883", message: "x" })).toMatch(/belum aktif/);
    expect(pesanGalatPetHotel({ message: "permission denied for table pet_hotel_plan" })).toMatch(/Akses ditolak/);
    const bocor = pesanGalatPetHotel({ message: "duplicate key value violates unique constraint \"pet_hotel_plan_pkey\" secret" });
    expect(bocor).not.toMatch(/secret|pkey/); expect(bocor).toMatch(/Muat ulang/);
    expect(pesanGalatPetHotel(null)).toMatch(/Muat ulang/);
  });
});
