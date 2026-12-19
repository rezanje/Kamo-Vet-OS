import { describe, expect, it } from "vitest";
import { CABANG_SINGKATAN, dedupPerNomorWa, kunciNomorWa, sapaan } from "../followup-sapaan";

// 19 contoh dari sheet "Uji nama" (Template Pesan Pipeline per Segmen v3). Kolom kiri = nama di database, kanan = {sapaan} yang diharapkan.
const UJI_NAMA: [string | null, string][] = [
  ["PAK HERI CIAWI", "Pak Heri"], ["IBU SARI BTKM", "Bu Sari"], ["BUDI SANTOSO", "Kak Budi"], ["UMUM", "Kak"], ["CIAWI", "Kak"],
  ["ANI", "Kak Ani"], ["BU RINA BANTAR KEMANG", "Bu Rina"], ["HERI CMS", "Kak Heri"], ["Mbak Dewi Cimanggu", "Mbak Dewi"], ["CASH", "Kak"],
  ["SHOPEE", "Kak"], ["PT MAJU JAYA", "Kak"], [null, "Kak"], ["BAPAK AGUS PANDURAYA", "Pak Agus"], ["DRH. ANDI TKI", "Kak Andi"],
  ["PAK", "Pak"], ["Kak Rani", "Kak Rani"], ["TOKO SURYA", "Kak"], ["IBU WATI 2 CIOMAS", "Bu Wati"],
];

describe("sapaan: 19 contoh sheet Uji nama", () => {
  it("ada tepat 19 contoh", () => { expect(UJI_NAMA).toHaveLength(19); });
  it.each(UJI_NAMA)("%s -> %s", (nama, harapan) => { expect(sapaan(nama)).toBe(harapan); });
});

describe("sapaan: kasus tambahan", () => {
  it.each([
    ["  pak   heri  ", "Pak Heri"], ["BPK. JOKO", "Pak Joko"], ["Ibuk Tati", "Bu Tati"], ["MAS DIMAS", "Mas Dimas"], ["mbak  ayu", "Mbak Ayu"],
    ["MBAK", "Mbak"], ["IBU", "Bu"], ["BU CIAWI", "Bu"], ["PAK SURYA KENCANA", "Pak"], ["Surya Kencana Heri", "Kak Heri"],
    ["CUSTOMER", "Kak"], ["ONLINE", "Kak"], ["Shopee Buyer", "Kak"], ["CV BERKAH", "Kak"], ["UD. MAKMUR", "Kak"], ["PT. ABADI", "Kak"],
    ["", "Kak"], ["   ", "Kak"], ["12345", "Kak"], ["---", "Kak"], ["A", "Kak"], ["TES", "Kak"],
    ["DEWI-ANGGRAINI", "Kak Dewi"], ["O'BRIEN", "Kak O'brien"], ["ratna dewi", "Kak Ratna"], ["PAK  HERI 2", "Pak Heri"],
    ["Toko Surya Ciawi", "Kak"], ["DRH ANI", "Kak Ani"], ["dr. budi", "Kak Budi"], ["UMUM CIAWI", "Kak"],
    ["JOSÉ", "Kak Jose"], ["Ñandu", "Kak Nandu"], ["BU ÁNGELA", "Bu Angela"], ["pak müller", "Pak Muller"],
  ] as [string, string][])("%j -> %s", (nama, harapan) => { expect(sapaan(nama)).toBe(harapan); });
  it("nama tak terduga (angka, undefined) tidak melempar galat", () => {
    expect(sapaan(undefined)).toBe("Kak");
    expect(sapaan(123 as unknown as string)).toBe("Kak");
  });
  it("hasil selalu aman ditempel: satu baris, tanpa kurung kurawal/tanda aneh", () => {
    for (const n of ["{nama} BUDI", "BUDI\nSANTOSO", "<b>BUDI</b>", "BUDI}{"]) expect(sapaan(n)).toMatch(/^[A-Za-z' ]+$/);
  });
});

describe("daftar singkatan cabang (DRAF, menunggu persetujuan Andri)", () => {
  it("memuat 20 singkatan dari sheet Uji nama", () => {
    for (const s of ["BANTAR KEMANG", "BANTARKEMANG", "SURYA KENCANA", "SURYAKENCANA", "CIAWI", "BTKM", "CIMANGGU", "CMGG", "GRANADA", "GRND", "PANDURAYA", "PDRY", "CIOMAS", "SURKEN", "SRKN", "MUARA", "MUAR", "TKI", "GERLONG", "CMS"]) {
      expect(CABANG_SINGKATAN).toContain(s);
    }
    expect(CABANG_SINGKATAN).toHaveLength(20);
  });
});

describe("kunciNomorWa: 08 / 62 / +62 dianggap sama", () => {
  it("tiga penulisan satu nomor menghasilkan kunci yang sama", () => {
    const k = kunciNomorWa("0812-3456-7890");
    expect(k).toBe("6281234567890");
    expect(kunciNomorWa("+62 812 3456 7890")).toBe(k);
    expect(kunciNomorWa("6281234567890")).toBe(k);
    expect(kunciNomorWa("081234567890")).toBe(k);
    expect(kunciNomorWa("620812 3456 7890")).toBe(k);
  });
  it("nomor tidak sah = null", () => {
    for (const n of [null, undefined, "", "abc", "0211234567", "0812", "08123"]) expect(kunciNomorWa(n)).toBeNull();
  });
});

describe("dedupPerNomorWa: satu nomor = satu penerima", () => {
  const baris = [
    { id: "a", hp: "081234567890", prioritas: 30 },
    { id: "b", hp: "+6281234567890", prioritas: 20 },
    { id: "c", hp: "6281999999999", prioritas: 50 },
    { id: "d", hp: "bukan nomor", prioritas: 10 },
    { id: "e", hp: "081999999999", prioritas: 50 },
  ];
  it("menyisakan prioritas terkecil per nomor, urutan awal dijaga, nomor tak sah dipisah", () => {
    const r = dedupPerNomorWa(baris, (x) => x.hp, (x) => x.prioritas);
    expect(r.simpan.map((x) => x.id)).toEqual(["b", "c"]);
    expect(r.dobel.map((x) => x.id).sort()).toEqual(["a", "e"]);
    expect(r.tanpaNomor.map((x) => x.id)).toEqual(["d"]);
  });
  it("prioritas sama: baris pertama yang menang (stabil)", () => {
    const r = dedupPerNomorWa(baris.filter((x) => x.id === "c" || x.id === "e"), (x) => x.hp, (x) => x.prioritas);
    expect(r.simpan.map((x) => x.id)).toEqual(["c"]);
  });
});
