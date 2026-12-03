import { describe, expect, it } from "vitest";
import { LOYALTI_NONAKTIF, barisUntukRencana, chipLoyalti, gratisPerBaris, parseRencana, terhitungDiRentang, totalGratis, urutkanRombongan } from "./grooming-loyalti";

const aktif = (over: Record<string, unknown> = {}) => ({
  aktif: true, ambang: 6, stempel: 5, ke: 6, berhak: true, kartu_mulai: "2026-11-01", kartu_berakhir: "2027-04-30",
  terhitung_di_pembayaran: 1, jatah_gratis: 1, dipesan_tertunda: 0, dalam_periode_tidak_dihitung: false,
  gratis: [{ ref: "1", ord: 1, item_id: "i1", nilai: 60000 }], baris_terhitung: [{ ref: "1", qty: 1 }], ...over,
});

describe("parseRencana (gagal aman)", () => {
  it.each([null, undefined, 5, "x", [], {}, { aktif: false }, { aktif: "true" }])("jawaban %j = tidak ada gratis", (raw) => {
    expect(parseRencana(raw)).toEqual(LOYALTI_NONAKTIF);
  });
  it("membaca rencana sah", () => {
    const r = parseRencana(aktif());
    expect(r.aktif).toBe(true); expect(r.gratis).toEqual([{ ref: "1", ord: 1, itemId: "i1", nilai: 60000 }]); expect(r.barisTerhitung).toEqual([{ ref: "1", qty: 1 }]);
  });
  it("membuang baris gratis bernilai 0, negatif, NaN, atau tanpa referensi", () => {
    const r = parseRencana(aktif({ gratis: [{ ref: "0", nilai: 0 }, { ref: "1", nilai: -5 }, { ref: "2", nilai: "abc" }, { nilai: 5000 }, null, { ref: "3", nilai: 1000.555 }] }));
    expect(r.gratis.map((g) => g.ref)).toEqual(["3"]); expect(r.gratis[0].nilai).toBe(1000.56);
  });
});

describe("barisUntukRencana", () => {
  it("membuang baris tanpa item, qty < 1, atau harga 0; diskon = persen manual + promo", () => {
    const out = barisUntukRencana([
      { item_id: "a", qty: 2, harga: 50000, diskon_persen: 10, promo: 5000 },
      { item_id: null, qty: 1, harga: 1000 }, { item_id: "b", qty: 0, harga: 1000 }, { item_id: "c", qty: 1, harga: 0 }, { item_id: "d", qty: 1, harga: 7000 },
    ]);
    expect(out.map((o) => o.ref)).toEqual(["0", "4"]); expect(out[0].diskon).toBe(15000); expect(out[1].diskon).toBe(0);
  });
  it("persen di luar 0..100 dijepit; awalan ref dipakai", () => {
    const out = barisUntukRencana([{ item_id: "a", qty: 1, harga: 1000, diskon_persen: 250 }], "p2-");
    expect(out[0].ref).toBe("p2-0"); expect(out[0].diskon).toBe(1000);
  });
  it("dibatasi 200 baris", () => {
    expect(barisUntukRencana(Array.from({ length: 300 }, () => ({ item_id: "a", qty: 1, harga: 1 }))).length).toBe(200);
  });
});

describe("gratisPerBaris", () => {
  const rows = [{ item_id: "a", qty: 1, harga: 70000 }, { item_id: "b", qty: 1, harga: 60000 }];
  it("menaruh nilai pada baris yang ditunjuk dan tidak pernah melebihi nilai baris", () => {
    const r = parseRencana(aktif({ gratis: [{ ref: "1", nilai: 60000 }, { ref: "1", nilai: 999999 }] }));
    expect(gratisPerBaris(r, rows)).toEqual([0, 60000]);
  });
  it("flag mati / nonaktif = semua 0; ref di luar jangkauan atau bukan angka diabaikan", () => {
    expect(gratisPerBaris(LOYALTI_NONAKTIF, rows)).toEqual([0, 0]);
    expect(gratisPerBaris(parseRencana(aktif({ gratis: [{ ref: "9", nilai: 1000 }, { ref: "x", nilai: 1000 }, { ref: "-1", nilai: 1000 }] })), rows)).toEqual([0, 0]);
  });
  it("awalan memisahkan keranjang", () => {
    const r = parseRencana(aktif({ gratis: [{ ref: "p2-0", nilai: 70000 }] }));
    expect(gratisPerBaris(r, rows, "p2-")).toEqual([70000, 0]); expect(gratisPerBaris(r, rows, "p1-")).toEqual([0, 0]);
  });
  it("rencana tidak aktif yang berisi baris gratis tetap tidak memberi apa pun", () => {
    const r = { ...parseRencana(aktif()), aktif: false };
    expect(r.gratis.length).toBe(1);
    expect(gratisPerBaris(r, rows)).toEqual([0, 0]);
  });
  it("totalGratis menjumlah dengan pembulatan sen", () => { expect(totalGratis([0.1, 0.2, 60000])).toBe(60000.3); });
});

describe("terhitungDiRentang", () => {
  it("menghitung hewan terhitung per irisan baris", () => {
    const r = parseRencana(aktif({ baris_terhitung: [{ ref: "0", qty: 1 }, { ref: "1", qty: 2 }, { ref: "3", qty: 1 }, { ref: "x", qty: 5 }] }));
    expect(terhitungDiRentang(r, 0, 2)).toBe(3); expect(terhitungDiRentang(r, 2, 2)).toBe(1); expect(terhitungDiRentang(r, 4, 3)).toBe(0);
    // batas atas eksklusif: ref 3 bukan bagian dari irisan [1, 3)
    expect(terhitungDiRentang(r, 1, 2)).toBe(2);
  });
});

describe("chipLoyalti", () => {
  it("mati = tidak tampil", () => { expect(chipLoyalti(LOYALTI_NONAKTIF).tampil).toBe(false); });
  it("belum berhak: Grooming ke-X dari N", () => {
    const c = chipLoyalti(parseRencana(aktif({ stempel: 2, ke: 3, berhak: false, gratis: [], jatah_gratis: 0 })));
    expect(c.judul).toBe("Grooming ke-3 dari 6"); expect(c.gratis).toBe(false); expect(c.rincian).toContain("3 grooming lagi");
  });
  it("berhak tetapi belum ada gratis: pemberitahuan berikutnya GRATIS", () => {
    const c = chipLoyalti(parseRencana(aktif({ gratis: [], jatah_gratis: 0 })));
    expect(c.judul).toBe("Grooming ke-6 dari 6"); expect(c.rincian).toContain("berikutnya GRATIS");
  });
  it("ada gratis: GRATIS (loyalti) dengan nilai", () => {
    const c = chipLoyalti(parseRencana(aktif()));
    expect(c.gratis).toBe(true); expect(c.judul).toBe("GRATIS (loyalti)"); expect(c.rincian).toContain("60.000");
  });
  it("periode tidak dihitung dan pesanan tertunda", () => {
    expect(chipLoyalti(parseRencana(aktif({ dalam_periode_tidak_dihitung: true, gratis: [] }))).judul).toContain("tidak dihitung");
    expect(chipLoyalti(parseRencana(aktif({ dipesan_tertunda: 1, gratis: [] }))).judul).toContain("sedang dipakai");
  });
});

describe("urutkanRombongan", () => {
  it("S=4, 3 hewan, 1 gratis: nota gratis terbit setelah satu nota biasa", () => {
    const o = urutkanRombongan([{ id: "a", terhitung: 1, gratis: 1 }, { id: "b", terhitung: 1, gratis: 0 }, { id: "c", terhitung: 1, gratis: 0 }], 4, 6);
    expect(o).toEqual(["b", "a", "c"]);
  });
  it("S=5: nota gratis boleh terbit langsung", () => {
    expect(urutkanRombongan([{ id: "a", terhitung: 1, gratis: 1 }, { id: "b", terhitung: 1, gratis: 0 }], 5, 6)).toEqual(["a", "b"]);
  });
  it("dua siklus dalam satu kunjungan (S=0, 12 hewan, 2 gratis) selesai tanpa macet", () => {
    const pets = Array.from({ length: 12 }, (_, i) => ({ id: String(i), terhitung: 1, gratis: i < 2 ? 1 : 0 }));
    const o = urutkanRombongan(pets, 0, 6);
    expect(o).not.toBeNull(); expect([...(o ?? [])].sort()).toEqual(pets.map((p) => p.id).sort());
    // setiap nota gratis terbit saat kartu cukup
    let kartu = 0;
    for (const id of o ?? []) { const p = pets[Number(id)]; if (p.gratis) expect(kartu + p.terhitung).toBeGreaterThanOrEqual(6 * p.gratis); kartu += p.terhitung - p.gratis * 6; }
  });
  it("tidak ada urutan yang cocok = null (pemanggil memakai urutan asli)", () => {
    expect(urutkanRombongan([{ id: "a", terhitung: 1, gratis: 1 }], 0, 6)).toBeNull();
  });
  it("ambang tidak sah = null", () => { expect(urutkanRombongan([], 0, 1)).toBeNull(); });
  it("tanpa gratis: nota dengan terhitung terbanyak lebih dulu, semua terbit", () => {
    expect(urutkanRombongan([{ id: "a", terhitung: 1, gratis: 0 }, { id: "b", terhitung: 2, gratis: 0 }], 0, 6)).toEqual(["b", "a"]);
  });
});
