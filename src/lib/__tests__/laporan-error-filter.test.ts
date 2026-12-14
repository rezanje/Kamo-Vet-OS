import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LAST_PAGE_URL_KEY, LAST_PATH_KEY, lastPageUrl, moduleHref, rememberPageUrl, rememberPath, tandaiLaporanGagal } from "../menu-last-path";
import { RUTE_RENTANG_DARI_SAMPAI, bangunHrefRentang, labelTanggal, rentangLaporanDariUrl, rentangPintas } from "../laporan-error-filter";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, data };
}
const RINCI = "/laporan/penjualan-rinci";
const GAGAL = "dari=2026-11-01&sampai=2026-12-12&tampil=1";

describe("rentang laporan dari URL", () => {
  it("membaca dari/sampai dan menyimpan pilihan cabang/jenis", () => {
    const r = rentangLaporanDariUrl(RINCI, new URLSearchParams(`${GAGAL}&cabang=Cimanggu&kanal=POS`))!;
    expect(r).toMatchObject({ kunciDari: "dari", kunciSampai: "sampai", dari: "2026-11-01", sampai: "2026-12-12" });
  });
  it("tanggal rusak/tidak ada diabaikan (null), bukan dikarang", () => {
    expect(rentangLaporanDariUrl(RINCI, new URLSearchParams("dari=bukan&sampai=2026-02-31&tampil=1"))).toMatchObject({ dari: null, sampai: null });
    expect(rentangLaporanDariUrl(RINCI, new URLSearchParams("tampil=1"))).toMatchObject({ dari: null, sampai: null });
  });
  it("laporan tanpa rentang tanggal (bulan/periode atau tanpa filter) tidak mendapat formulir tanggal", () => {
    expect(rentangLaporanDariUrl("/laporan/absensi", new URLSearchParams("periode=2026-11&tampil=1"))).toBeNull();
    expect(rentangLaporanDariUrl("/laporan/stok-slow-moving", new URLSearchParams("tampil=1"))).toBeNull();
  });
  it("Operasional & Penjualan memakai from/to (dan preset=custom)", () => {
    const r = rentangLaporanDariUrl("/laporan/operasional-penjualan", new URLSearchParams("from=2026-11-01&to=2026-12-12&preset=custom&branch=KMO&tampil=1"))!;
    expect(r).toMatchObject({ kunciDari: "from", kunciSampai: "to", dari: "2026-11-01", sampai: "2026-12-12" });
    const href = bangunHrefRentang("/laporan/operasional-penjualan", new URLSearchParams("from=2026-11-01&to=2026-12-12&branch=KMO&channel=POS"), r, "2026-12-14", "2026-12-14");
    const q = new URLSearchParams(href.split("?")[1]);
    expect(q.get("from")).toBe("2026-12-14"); expect(q.get("to")).toBe("2026-12-14"); expect(q.get("preset")).toBe("custom");
    expect(q.get("branch")).toBe("KMO"); expect(q.get("channel")).toBe("POS"); expect(q.get("tampil")).toBe("1");
  });
  it("daftar rute dari/sampai cocok dengan halaman laporan yang benar-benar punya name=\"dari\"", () => {
    const akar = join(process.cwd(), "src/app/(app)/laporan");
    const punya: string[] = [];
    for (const nama of readdirSync(akar)) {
      const f = join(akar, nama, "page.tsx");
      try { if (statSync(f).isFile() && /name="dari"/.test(readFileSync(f, "utf8"))) punya.push(`/laporan/${nama}`); } catch { /* tanpa page.tsx */ }
    }
    expect([...RUTE_RENTANG_DARI_SAMPAI].sort()).toEqual(punya.sort());
  });
});

describe("tautan rentang baru", () => {
  const sp = new URLSearchParams(`${GAGAL}&cabang=Cimanggu&cabang_id=11111111-2222-3333-4444-555555555555&kanal=POS&halaman=3&q=081234567890&telepon=0812&error=x`);
  const r = rentangLaporanDariUrl(RINCI, sp)!;
  it("path sama, dari/sampai baru, tampil=1, cabang/kanal ikut", () => {
    const href = bangunHrefRentang(RINCI, sp, r, "2026-12-08", "2026-12-14");
    expect(href.startsWith(`${RINCI}?`)).toBe(true);
    const q = new URLSearchParams(href.split("?")[1]);
    expect(q.get("dari")).toBe("2026-12-08"); expect(q.get("sampai")).toBe("2026-12-14"); expect(q.get("tampil")).toBe("1");
    expect(q.get("cabang")).toBe("Cimanggu"); expect(q.get("cabang_id")).toBe("11111111-2222-3333-4444-555555555555"); expect(q.get("kanal")).toBe("POS");
  });
  it("halaman tabel dibuang; pencarian/nomor telepon/pesan sekali pakai TIDAK dibawa", () => {
    const href = bangunHrefRentang(RINCI, sp, r, "2026-12-08", "2026-12-14");
    expect(href).not.toMatch(/halaman|081234567890|telepon|q=|error/);
  });
});

describe("pintasan rentang (WIB)", () => {
  it("Hari ini / 7 hari terakhir / Bulan ini dihitung dari tanggal WIB yang diberikan", () => {
    expect(rentangPintas("2026-12-14")).toEqual({
      hariIni: { dari: "2026-12-14", sampai: "2026-12-14" },
      tujuhHari: { dari: "2026-12-08", sampai: "2026-12-14" },
      bulanIni: { dari: "2026-12-01", sampai: "2026-12-14" },
    });
  });
  it("melewati batas bulan dan tahun dengan benar", () => {
    expect(rentangPintas("2027-01-03").tujuhHari).toEqual({ dari: "2026-12-28", sampai: "2027-01-03" });
    expect(rentangPintas("2027-03-01").tujuhHari.dari).toBe("2027-02-23");
  });
  it("label tanggal Indonesia", () => { expect(labelTanggal("2026-11-01")).toBe("1 Nov 2026"); expect(labelTanggal("2026-12-12")).toBe("12 Des 2026"); });
});

describe("laporan yang gagal tidak lagi diingat (tab / menu / Daftar Laporan tidak membuka URL yang rusak)", () => {
  it("tandaiLaporanGagal menghapus alamat tersimpan: tab & kotak laporan kembali polos", () => {
    const s = memory();
    rememberPageUrl(s, RINCI, GAGAL); rememberPath(s, RINCI, GAGAL);
    expect(lastPageUrl(s, RINCI)).toBe(`${RINCI}?${GAGAL}`);
    tandaiLaporanGagal(s, RINCI, GAGAL);
    expect(lastPageUrl(s, RINCI)).toBe(RINCI);
    expect(moduleHref(s, "laporan", "/laporan", "pos")).toBe("/laporan");
  });
  it("urutan terbalik (gagal ditandai dulu, perekam jalan sesudahnya) tetap tidak menyimpan", () => {
    const s = memory();
    tandaiLaporanGagal(s, RINCI, GAGAL);
    rememberPageUrl(s, RINCI, GAGAL); rememberPath(s, RINCI, GAGAL);
    expect(lastPageUrl(s, RINCI)).toBe(RINCI);
    expect(moduleHref(s, "laporan", "/laporan", "pos")).toBe("/laporan");
  });
  it("walau tersimpan dari versi lama (sudah ada di penyimpanan lalu ditandai gagal), pembaca mengabaikannya", () => {
    const s = memory();
    s.setItem(LAST_PAGE_URL_KEY, JSON.stringify({ [RINCI]: `${RINCI}?${GAGAL}` }));
    s.setItem(LAST_PATH_KEY, JSON.stringify({ laporan: `${RINCI}?${GAGAL}` }));
    tandaiLaporanGagal(s, RINCI, `?${GAGAL}&error=abc`);
    expect(lastPageUrl(s, RINCI)).toBe(RINCI);
    expect(moduleHref(s, "laporan", "/laporan", "pos")).toBe("/laporan");
  });
  it("filter lain di laporan yang sama (rentang kecil) tetap diingat", () => {
    const s = memory();
    tandaiLaporanGagal(s, RINCI, GAGAL);
    rememberPageUrl(s, RINCI, "dari=2026-12-08&sampai=2026-12-14&tampil=1");
    expect(lastPageUrl(s, RINCI)).toBe(`${RINCI}?dari=2026-12-08&sampai=2026-12-14&tampil=1`);
  });
  it("laporan lain tidak terpengaruh", () => {
    const s = memory();
    rememberPageUrl(s, "/laporan/pembelian", "dari=2026-12-01&tampil=1");
    tandaiLaporanGagal(s, RINCI, GAGAL);
    expect(lastPageUrl(s, "/laporan/pembelian")).toBe("/laporan/pembelian?dari=2026-12-01&tampil=1");
  });
  it("penyimpanan null/rusak tidak melempar", () => {
    expect(() => tandaiLaporanGagal(null, RINCI, GAGAL)).not.toThrow();
    const rusak = { getItem: () => "{bukan json", setItem: () => { throw new Error("penuh"); } };
    expect(() => tandaiLaporanGagal(rusak, RINCI, GAGAL)).not.toThrow();
  });
});
