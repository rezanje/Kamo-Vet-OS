import { describe, expect, it } from "vitest";
import { susunKopFaktur } from "@/lib/kop-faktur";

const kosong = { alamat: null, telepon: null };

describe("susunKopFaktur (aturan kop faktur penjualan)", () => {
  it("nama perusahaan menjadi judul dan nama cabang turun ke baris cabang", () => {
    const k = susunKopFaktur("DC", kosong, { nama_perusahaan: " PT Kamo ", alamat: null, npwp: null });
    expect(k).toMatchObject({ nama: "PT Kamo", cabang: "DC" });
  });
  it("tanpa nama perusahaan, nama cabang menjadi judul dan tidak diulang", () => {
    expect(susunKopFaktur("DC", kosong, { nama_perusahaan: "  ", alamat: null, npwp: null })).toMatchObject({ nama: "DC", cabang: null });
    expect(susunKopFaktur("DC", kosong, null)).toMatchObject({ nama: "DC", cabang: null });
    expect(susunKopFaktur("DC", kosong, undefined)).toMatchObject({ nama: "DC", cabang: null });
  });
  it("alamat: cabang menang, kosong/spasi jatuh ke perusahaan, keduanya kosong = null", () => {
    const p = { nama_perusahaan: null, alamat: "Jl. PT 1", npwp: null };
    expect(susunKopFaktur("DC", { alamat: "Jl. Cabang 2", telepon: null }, p).alamat).toBe("Jl. Cabang 2");
    expect(susunKopFaktur("DC", { alamat: "   ", telepon: null }, p).alamat).toBe("Jl. PT 1");
    expect(susunKopFaktur("DC", { alamat: null, telepon: null }, p).alamat).toBe("Jl. PT 1");
    expect(susunKopFaktur("DC", kosong, { nama_perusahaan: null, alamat: " ", npwp: null }).alamat).toBeNull();
    expect(susunKopFaktur("DC", kosong, null).alamat).toBeNull();
  });
  it("telepon hanya dari cabang (alamat perusahaan tidak membawa telepon); NPWP dari perusahaan dan dirapikan", () => {
    const k = susunKopFaktur("DC", { alamat: null, telepon: "0251-1" }, { nama_perusahaan: null, alamat: "Jl. PT", npwp: " 01.2 " });
    expect(k.telepon).toBe("0251-1");
    expect(k.npwp).toBe("01.2");
    expect(susunKopFaktur("DC", kosong, { nama_perusahaan: null, alamat: null, npwp: "" }).npwp).toBeNull();
    expect(susunKopFaktur("DC", kosong, null).telepon).toBeNull();
  });
});
