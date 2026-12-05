// SO-KURANG-TANPA-HPP: pembacaan ketat jawaban read_opname_tanpa_harga (bentuk salah = null, banner tidak tampil, halaman tidak jatuh) dan banner amber.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bacaTanpaHarga, JUDUL_BANNER_KURANG } from "../opname-tanpa-harga";
import { BannerTanpaHarga } from "@/app/(app)/pos/opname/[id]/BannerTanpaHarga";

const baris = (o: Record<string, unknown> = {}) => ({ item_id: "i1", name: "Happy Cat Minkas Can Drink Chicken 135ml", unit: "PCS", qty: 5, gudang: "WH PDRY", ...o });
const jawaban = (o: Record<string, unknown> = {}) => ({ versi: 1, order_id: "o1", no_hasil: "OPR.00001", gudang: "WH PDRY", kurang: [baris()], lebih: [], ...o });

describe("bacaTanpaHarga", () => {
  it("membaca daftar kurang dan lebih; qty angka atau teks desimal; gudang baris jatuh ke gudang SO bila kosong", () => {
    const h = bacaTanpaHarga(jawaban({ kurang: [baris({ qty: "2.5", gudang: "" }), baris({ item_id: "i2", name: "B" })], lebih: [baris({ item_id: "i3", name: "L", qty: 1 })] }))!;
    expect(h.no_hasil).toBe("OPR.00001");
    expect(h.kurang.map((b) => [b.name.slice(0, 3), b.qty, b.gudang])).toEqual([["Hap", 2.5, "WH PDRY"], ["B", 5, "WH PDRY"]]);
    expect(h.lebih).toHaveLength(1);
  });
  it.each([
    ["null (SO belum diposting)", null], ["teks", "x"], ["versi lain", jawaban({ versi: 2 })], ["tanpa gudang", { ...jawaban(), gudang: undefined }],
    ["kurang bukan daftar", jawaban({ kurang: "x" })], ["lebih bukan daftar", jawaban({ lebih: {} })], ["baris tanpa nama", jawaban({ kurang: [baris({ name: "" })] })],
    ["qty nol", jawaban({ kurang: [baris({ qty: 0 })] })], ["qty negatif", jawaban({ kurang: [baris({ qty: -1 })] })], ["qty bukan angka", jawaban({ kurang: [baris({ qty: "abc" })] })], ["baris null", jawaban({ kurang: [null] })],
  ])("tidak sah: %s -> null", (_n, raw) => { expect(bacaTanpaHarga(raw)).toBeNull(); });
});

describe("BannerTanpaHarga", () => {
  it("amber, judul tetap, tiap barang dengan jumlah, satuan dan gudang; tanpa nilai uang", () => {
    const html = renderToStaticMarkup(<BannerTanpaHarga data={bacaTanpaHarga(jawaban({ kurang: [baris(), baris({ item_id: "i2", name: "Woo Tasty Gourmet Salmon", qty: 2.5 })] }))} />);
    expect(html).toContain(JUDUL_BANNER_KURANG); expect(html).toContain("Barang kurang tanpa harga modal (nilai Rp 0)"); expect(html).toContain("#fffbeb"); expect(html).toContain('role="status"');
    expect(html).toContain("2 barang diposting dengan HPP 0");
    expect(html).toContain("Happy Cat Minkas Can Drink Chicken 135ml · kurang 5 PCS · gudang WH PDRY");
    expect(html).toContain("Woo Tasty Gourmet Salmon · kurang 2,5 PCS · gudang WH PDRY");
    expect(html).not.toMatch(/Rp\s?[1-9]/);
  });
  it("tanpa data, atau hanya selisih lebih tanpa harga: tidak menampilkan apa pun", () => {
    expect(renderToStaticMarkup(<BannerTanpaHarga data={null} />)).toBe("");
    expect(renderToStaticMarkup(<BannerTanpaHarga data={bacaTanpaHarga(jawaban({ kurang: [], lebih: [baris()] }))} />)).toBe("");
  });
});
