import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { durasiLembur, jamWib, lemburLupaPulang, pathFotoLembur, pesanSuksesLembur, type LemburSaya } from "../absen-lembur";

vi.mock("@/app/me/actions", () => ({ absenLembur: vi.fn() }));
import { LemburCard } from "@/app/me/LemburCard";

const MULAI = "2026-12-28T10:01:00Z";   // 17.01 WIB
const ms = (t: string) => new Date(t).getTime();
const baris = (x: Partial<LemburSaya> = {}): LemburSaya => ({
  id: "l1", tanggal: "2026-12-28", jam: null, status: "Berjalan", alasan: null, waktu_mulai: MULAI, waktu_selesai: null, catatan_penyetuju: null, ...x,
});

describe("aturan absen lembur", () => {
  it("lupa pulang: lewat 16 jam atau sudah absen masuk biasa lagi", () => {
    expect(lemburLupaPulang(MULAI, ms("2026-12-29T02:01:00Z"))).toBe(false);
    expect(lemburLupaPulang(MULAI, ms("2026-12-29T02:01:01Z"))).toBe(true);
    expect(lemburLupaPulang(MULAI, ms("2026-12-29T01:30:00Z"), "2026-12-29T01:00:00Z")).toBe(true);
    expect(lemburLupaPulang(MULAI, ms("2026-12-28T12:00:00Z"), "2026-12-28T01:00:00Z")).toBe(false);
  });
  it("durasi, jam WIB, nama foto, dan pesan", () => {
    expect([durasiLembur(2.98), durasiLembur(0.5), durasiLembur(3), durasiLembur(null)]).toEqual(["2 jam 59 menit", "30 menit", "3 jam", "—"]);
    expect(jamWib(MULAI)).toBe("17:01");
    expect(pathFotoLembur("e", "2026-12-28", "pulang", "x")).toBe("e/2026-12-28/lout-x.jpg");
    expect(pesanSuksesLembur({ jenis: "pulang", jam: "20:00", menit: 179, cabang: "Surken" }))
      .toBe("Absen pulang lembur jam 20:00 tercatat di Surken. Lembur 2 jam 59 menit, menunggu persetujuan.");
  });
});

describe("kartu lembur di /me", () => {
  const html = (p: Partial<Parameters<typeof LemburCard>[0]>) => renderToStaticMarkup(
    <LemburCard riwayat={[]} masihMasukBiasa={false} masukBiasaTerakhir={null} sekarangMs={ms("2026-12-28T12:00:00Z")} {...p} />);
  it("belum lembur: tombol masuk; masih masuk kerja: diminta absen pulang dulu", () => {
    expect(html({})).toContain("Absen Masuk Lembur");
    expect(html({ masihMasukBiasa: true })).not.toContain("Absen Masuk Lembur");
    expect(html({ masihMasukBiasa: true })).toContain("Absen pulang dulu");
  });
  it("sedang lembur: tombol pulang + catatan", () => {
    const h = html({ riwayat: [baris()] });
    expect(h).toContain("Absen Pulang Lembur");
    expect(h).toContain("Catatan lembur");
    expect(h).toContain("17:01");
  });
  it("lupa pulang: ditandai, dan lembur baru tetap bisa", () => {
    const h = html({ riwayat: [baris()], sekarangMs: ms("2026-12-29T08:00:00Z") });
    expect(h).toContain("Lupa absen pulang");
    expect(h).toContain("Absen Masuk Lembur");
  });
});
