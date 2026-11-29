import { describe, expect, it } from "vitest";
import { hitungPromoKeranjang, hitungPromoKeranjangRinci, type BarisKeranjang, type PromoHitung } from "../promo-hitung";
import { hitungPromoKeranjang as hitungLama } from "./promo-hitung-lama.fixture";
import { alokasiPromoPerBaris } from "../promo-baris-klinik";
import { alokasiPromoPerBaris as alokasiLama } from "./promo-baris-klinik-lama.fixture";
import { rincianPromoPerBarang, hitungPotonganKlinik, nilaiBaris } from "../tagihan-klinik";
import { pecahPaket, type ResepPaket } from "../paket-klinik";

// Kasus nyata 29 Nov 2026 (Hpy Pets Clinic Pejuang): paket "Promo Vaccine Rabies 10ds DF" Rp105.000 = Vaccine Rabies 10Ds DF + Syringe Onemed 3 ML.
// Promo GO PELAJAR PEJUANG = 100% untuk vaksin (dan obat cacing, suntik vitamin). Dulu layar: promo -Rp104.305, total Rp695.
const VAKSIN = "9b6b940d-0f52-4c41-a080-01ca05043105";
const SYRINGE = "0652fd14-c004-4231-90f5-b6e435152d73";
const PAKET = "9c01ca20-1377-440c-b6eb-a6cae45d7aa1";
const ANTHEL = "8709b6a5-b4ab-4013-bd7a-1fb2af1d63e8";
const JASA = "jasa-konsultasi";

const GRATIS: PromoHitung = {
  id: "e8a93a90-7999-4ac9-9697-bd56016b2cfd", name: "GO PELAJAR PEJUANG", itemIds: [VAKSIN, PAKET, ANTHEL], minQty: null, maxQty: null,
  kelipatan: false, autoApply: true, discountType: "percent", discountValue: 100,
};

const resep: ResepPaket = { id: PAKET, name: "Promo Vaccine Rabies 10ds DF", komponen: [
  { item_id: VAKSIN, name: "Vaccine Rabies 10Ds DF", item_type: "Persediaan", base_unit: "Dosis", qty: 1, unit: "Dosis", factor: 1 },
  { item_id: SYRINGE, name: "Syringe Onemed 3 ML", item_type: "Persediaan", base_unit: "PCS", qty: 1, unit: "PCS", factor: 1 },
] };
const harga = (id: string) => (id === VAKSIN ? 150000 : 1000);
const pecah = pecahPaket(resep, 105000, 1, harga);
const barisPaket = (jumlah = 1): BarisKeranjang[] => {
  const hasil = pecahPaket(resep, 105000, jumlah, harga);
  if (hasil.error !== null) throw new Error(hasil.error);
  return hasil.baris.map((b) => ({ item_id: b.item_id, qty: b.qty, harga: b.harga, satuan: b.satuan, item_type: "Persediaan", package_item_id: PAKET }));
};
const jumlah = (hasil: { potongan: number }[]) => hasil.reduce((a, h) => a + h.potongan, 0);

describe("kasus nyata Rabies: promo 100% pada paket menggratiskan seluruh isi paket", () => {
  it("harga paket terbagi 104.305 / 695 (data nyata)", () => {
    expect(pecah.error).toBeNull();
    expect(pecah.baris.map((b) => [b.item_id, b.harga])).toEqual([[VAKSIN, 104305], [SYRINGE, 695]]);
  });

  it("SEBELUM (mesin lama): potongan hanya vaksin Rp104.305, sisa tagihan Rp695", () => {
    const lama = hitungLama([GRATIS], barisPaket());
    expect(lama.map((h) => [h.item_id, h.potongan])).toEqual([[VAKSIN, 104305]]);
    expect(105000 - jumlah(lama)).toBe(695);
  });

  it("SESUDAH: kedua isi digratiskan (vaksin 104.305 + syringe 695 = 105.000), sisa Rp0, promo yang sama", () => {
    const { hasil, paketGratis } = hitungPromoKeranjangRinci([GRATIS], barisPaket());
    expect(hasil.map((h) => [h.item_id, h.potongan, h.promoId])).toEqual([[VAKSIN, 104305, GRATIS.id], [SYRINGE, 695, GRATIS.id]]);
    expect(paketGratis).toEqual([PAKET]);
    expect(105000 - jumlah(hasil)).toBe(0);
    expect(hitungPromoKeranjang([GRATIS], barisPaket())).toEqual(hasil);
  });

  it("2 paket: tiap isi digratiskan penuh (qty 2, harga per satuan sama)", () => {
    const { hasil } = hitungPromoKeranjangRinci([GRATIS], barisPaket(2));
    expect(jumlah(hasil)).toBe(210000);
    expect(hasil.map((h) => h.qtyKena)).toEqual([2, 2]);
  });

  it("alokasi per baris untuk database: tiap baris isi paket = nilai barisnya persis, jumlah = diskon invoice", () => {
    const cart = barisPaket();
    const { hasil, paketGratis } = hitungPromoKeranjangRinci([GRATIS], cart);
    const rows = cart.map((b) => ({ ...b }));
    const per = alokasiPromoPerBaris(rows, rincianPromoPerBarang(hasil), jumlah(hasil), paketGratis);
    expect(per).toEqual([104305, 695]);
    // tanpa paketGratis (mis. server lama) jumlahnya tetap benar; paket gratis hanya mengunci baris persis
    expect(alokasiPromoPerBaris(rows, rincianPromoPerBarang(hasil), jumlah(hasil))).toEqual([104305, 695]);
  });

  it("barang yang sama juga dijual di luar paket: baris paket tetap gratis penuh, baris luar paket hanya kena promonya sendiri", () => {
    // Syringe di luar paket TIDAK ada di promo (tidak kena), tapi Anthel ada di promo dan juga di luar paket.
    const cart: BarisKeranjang[] = [...barisPaket(), { item_id: SYRINGE, qty: 3, harga: 1000, satuan: "PCS", item_type: "Persediaan" }];
    const { hasil, paketGratis } = hitungPromoKeranjangRinci([GRATIS], cart);
    expect(jumlah(hasil)).toBe(105000);
    const rows = cart.map((b) => ({ ...b }));
    const per = alokasiPromoPerBaris(rows, rincianPromoPerBarang(hasil), 105000, paketGratis);
    expect(per).toEqual([104305, 695, 0]);
  });
});

describe("batas aturan (keputusan di DESIGN.md)", () => {
  const dengan = (p: Partial<PromoHitung>): PromoHitung => ({ ...GRATIS, ...p });

  it("promo parsial 50% tidak berubah: hanya vaksin kena 50%, syringe tetap penuh", () => {
    const hasil = hitungPromoKeranjang([dengan({ discountValue: 50 })], barisPaket());
    expect(hasil.map((h) => [h.item_id, h.potongan])).toEqual([[VAKSIN, 52153]]);
    expect(hasil).toEqual(hitungLama([dengan({ discountValue: 50 })], barisPaket()));
  });

  it("promo nominal (sebesar harga isi) tidak berubah", () => {
    const p = dengan({ discountType: "nominal", discountValue: 104305 });
    expect(hitungPromoKeranjang([p], barisPaket())).toEqual(hitungLama([p], barisPaket()));
  });

  it("paket yang berisi jasa tidak ikut: promo gratis hanya mengenai barangnya", () => {
    const cart: BarisKeranjang[] = [...barisPaket(), { item_id: JASA, qty: 1, harga: 50000, item_type: "Jasa", package_item_id: PAKET }];
    const baru = hitungPromoKeranjangRinci([GRATIS], cart);
    expect(baru.paketGratis).toEqual([]);
    expect(baru.hasil).toEqual(hitungLama([GRATIS], cart));
  });

  it("promo yang tidak mengenai isi paket mana pun tidak menggratiskan paket", () => {
    const p = dengan({ itemIds: [ANTHEL] });
    const baru = hitungPromoKeranjangRinci([p], barisPaket());
    expect(baru.hasil).toEqual([]);
    expect(baru.paketGratis).toEqual([]);
  });

  it("promo gratis yang syaratnya belum terpenuhi (min qty 2, beli 1 paket) tidak menggratiskan apa pun", () => {
    const p = dengan({ minQty: 2 });
    expect(hitungPromoKeranjangRinci([p], barisPaket()).hasil).toEqual([]);
  });

  it("promo gratis dengan batas qty yang hanya menutup sebagian unit tidak menggratiskan paket (maks 1 dari 2 paket)", () => {
    const p = dengan({ maxQty: 1 });
    const baru = hitungPromoKeranjangRinci([p], barisPaket(2));
    expect(baru.paketGratis).toEqual([]);
    expect(baru.hasil).toEqual(hitungLama([p], barisPaket(2)));
  });

  it("baris di luar paket tidak berubah ketika ada paket gratis di keranjang", () => {
    const cart: BarisKeranjang[] = [...barisPaket(), { item_id: ANTHEL, qty: 1, harga: 18000, satuan: "pcs", item_type: "Persediaan" }];
    const baru = hitungPromoKeranjang([GRATIS], cart);
    const lama = hitungLama([GRATIS], cart);
    expect(baru.find((h) => h.item_id === ANTHEL)).toEqual(lama.find((h) => h.item_id === ANTHEL));
    expect(jumlah(baru)).toBe(105000 + 18000);
  });

  it("harga isi paket berpecahan sen: paket tetap tepat nol (potongan = nilai baris sampai sen)", () => {
    const resepSen: ResepPaket = { ...resep, komponen: [...resep.komponen, { item_id: "x3", name: "Isi 3", item_type: "Persediaan", base_unit: "pcs", qty: 1, unit: "pcs", factor: 1 }] };
    const hasil = pecahPaket(resepSen, 100, 1, (id) => (id === VAKSIN ? 3 : id === SYRINGE ? 7 : 11));
    if (hasil.error !== null) throw new Error(hasil.error);
    const cart: BarisKeranjang[] = hasil.baris.map((b) => ({ item_id: b.item_id, qty: b.qty, harga: b.harga, item_type: "Persediaan", package_item_id: PAKET }));
    const { hasil: potongan } = hitungPromoKeranjangRinci([{ ...GRATIS, itemIds: [VAKSIN] }], cart);
    const jmlSen = Math.round(jumlah(potongan) * 100);
    expect(jmlSen).toBe(10000);
  });
});

// ---------------------------------------------------------------- diferensial: semua yang BUKAN paket gratis sama persis dengan mesin lama
function acak(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }
const ITEMS = ["i1", "i2", "i3", "i4", "i5", "i6"];
const PAKETS = ["pk1", "pk2"];

function promoAcak(r: () => number, n: number, gratis: boolean): PromoHitung {
  const tipe = r() < 0.7 ? "percent" : "nominal";
  const nilai = tipe === "percent" ? (gratis ? 100 : [10, 25, 50, 99.5][Math.floor(r() * 4)]) : [500, 1000, 5000, 20000][Math.floor(r() * 4)];
  const itemIds = r() < 0.15 ? [] : ITEMS.filter(() => r() < 0.5);
  const mode = tipe === "nominal" && r() < 0.15 ? "package_total" : undefined;
  const minQty = r() < 0.3 ? 1 + Math.floor(r() * 3) : null;
  const target = mode ? [ITEMS[Math.floor(r() * ITEMS.length)]] : itemIds;
  return { id: `p${n}`, name: `P${n}`, itemIds: target, minQty: mode ? (minQty ?? 1) : minQty, maxQty: r() < 0.2 ? 1 + Math.floor(r() * 4) : null, kelipatan: r() < 0.3, autoApply: r() < 0.9,
    discountType: tipe, discountValue: nilai, ...(mode ? { discountMode: mode } : {}), minSubtotal: r() < 0.1 ? 10000 : null };
}

function keranjangAcak(r: () => number, denganPaket: boolean, denganJasa: boolean): BarisKeranjang[] {
  const n = 1 + Math.floor(r() * 6);
  return Array.from({ length: n }, () => {
    const jenisJasa = denganJasa && r() < 0.3;
    const pk = denganPaket && r() < 0.5 ? PAKETS[Math.floor(r() * PAKETS.length)] : null;
    return { item_id: ITEMS[Math.floor(r() * ITEMS.length)], qty: 1 + Math.floor(r() * 4), harga: [500, 695, 1000, 18000, 104305][Math.floor(r() * 5)],
      satuan: "pcs", item_type: jenisJasa ? "Jasa" : "Persediaan", ...(pk ? { package_item_id: pk } : {}) };
  });
}

describe("diferensial vs mesin lama (acak)", () => {
  it("keranjang tanpa penanda paket: hasil IDENTIK dengan mesin lama (3000 keranjang, semua jenis promo)", () => {
    const r = acak(20261129);
    for (let k = 0; k < 3000; k++) {
      const promos = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => promoAcak(r, i, r() < 0.3));
      const cart = keranjangAcak(r, false, true);
      const baru = hitungPromoKeranjangRinci(promos, cart);
      expect(baru.hasil).toEqual(hitungLama(promos, cart));
      expect(baru.paketGratis).toEqual([]);
    }
  });

  it("keranjang berpaket tetapi TANPA promo gratis: IDENTIK dengan mesin lama (3000 keranjang)", () => {
    const r = acak(7);
    for (let k = 0; k < 3000; k++) {
      const promos = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => promoAcak(r, i, false));
      const cart = keranjangAcak(r, true, true);
      const baru = hitungPromoKeranjangRinci(promos, cart);
      expect(baru.hasil).toEqual(hitungLama(promos, cart));
      expect(baru.paketGratis).toEqual([]);
    }
  });

  it("keranjang berpaket dengan promo gratis: baris di luar paket gratis identik; paket gratis = hanya barang, seluruh isi nol; paket lain identik", () => {
    const r = acak(99);
    let ada = 0;
    for (let k = 0; k < 4000; k++) {
      const promos = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => promoAcak(r, i, r() < 0.5));
      const cart = keranjangAcak(r, true, true);
      const baru = hitungPromoKeranjangRinci(promos, cart);
      const lama = hitungLama(promos, cart);
      // paket yang digratiskan: tidak ada jasa di dalamnya dan nilainya > 0
      for (const id of baru.paketGratis) {
        ada++;
        const isi = cart.filter((b) => b.package_item_id === id);
        expect(isi.some((b) => b.item_type === "Jasa")).toBe(false);
        expect(isi.reduce((a, b) => a + b.qty * b.harga, 0)).toBeGreaterThan(0);
      }
      if (baru.paketGratis.length === 0) expect(baru.hasil).toEqual(lama);
      else {
        // total potongan baru >= lama (paket gratis hanya menambah potongan, tidak pernah mengurangi)
        expect(jumlah(baru.hasil)).toBeGreaterThanOrEqual(jumlah(lama));
        // tidak ada potongan di atas nilai barisnya
        const nilaiTotal = cart.reduce((a, b) => a + b.qty * b.harga, 0);
        expect(jumlah(baru.hasil)).toBeLessThanOrEqual(nilaiTotal + 1e-6);
      }
    }
    expect(ada).toBeGreaterThan(100);
  });

  it("alokasi per baris tanpa paket gratis IDENTIK dengan alokasi lama (3000 keranjang)", () => {
    const r = acak(31337);
    for (let k = 0; k < 3000; k++) {
      const promos = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => promoAcak(r, i, r() < 0.3));
      const cart = keranjangAcak(r, false, true);
      const hasil = hitungLama(promos, cart);
      const rincian = rincianPromoPerBarang(hasil);
      const diskon = Math.round(jumlah(hasil) + r() * 5000);
      const rows = cart.map((b) => ({ item_id: b.item_id, qty: b.qty, harga: b.harga, diskon_persen: r() < 0.2 ? 10 : 0 }));
      expect(alokasiPromoPerBaris(rows, rincian, diskon)).toEqual(alokasiLama(rows, rincian, diskon));
      expect(alokasiPromoPerBaris(rows, rincian, diskon, [])).toEqual(alokasiLama(rows, rincian, diskon));
    }
  });
});

describe("paket gratis: aljabar uang (acak)", () => {
  it("tiap baris paket gratis: promo baris = nilai baris, paket neto 0, jumlah promo baris <= diskon invoice (1500 paket acak)", () => {
    const r = acak(555);
    let digratiskan = 0;
    for (let k = 0; k < 1500; k++) {
      const jml = 1 + Math.floor(r() * 3);
      const total = [105000, 99999, 1234.5, 150, 3].map((x) => x)[Math.floor(r() * 5)];
      const n = 2 + Math.floor(r() * 3);
      const kom = Array.from({ length: n }, (_, i) => ({ item_id: `c${i}`, name: `C${i}`, item_type: "Persediaan", base_unit: "pcs", qty: 1 + Math.floor(r() * 2), unit: "pcs", factor: 1 }));
      const res = pecahPaket({ id: "pkx", name: "X", komponen: kom }, total, jml, (id) => 100 + (id.charCodeAt(1) % 7) * 900);
      if (res.error !== null) continue;
      const cart: BarisKeranjang[] = res.baris.map((b) => ({ item_id: b.item_id, qty: b.qty, harga: b.harga, item_type: "Persediaan", package_item_id: "pkx" }));
      const berharga = cart.filter((b) => b.harga > 0 && b.qty > 0);
      if (berharga.length === 0) continue;
      const picu = berharga[Math.floor(r() * berharga.length)].item_id;
      const promo: PromoHitung = { ...GRATIS, itemIds: [picu] };
      const { hasil, paketGratis } = hitungPromoKeranjangRinci([promo], cart);
      expect(paketGratis).toEqual(["pkx"]);
      digratiskan++;
      const rows = cart.map((b) => ({ item_id: b.item_id, qty: b.qty, harga: b.harga, package_item_id: b.package_item_id }));
      const diskon = jumlah(hasil);
      const per = alokasiPromoPerBaris(rows, rincianPromoPerBarang(hasil), diskon, paketGratis);
      const nilai = rows.map((b) => nilaiBaris(b));
      per.forEach((p, i) => expect(Math.round(p * 100)).toBe(Math.round(nilai[i] * 100)));
      expect(Math.round(per.reduce((a, b) => a + b, 0) * 100)).toBeLessThanOrEqual(Math.round(diskon * 100) + 0);
      expect(Math.round(nilai.reduce((a, b) => a + b, 0) * 100)).toBe(Math.round(per.reduce((a, b) => a + b, 0) * 100));
    }
    expect(digratiskan).toBeGreaterThan(1000);
  });
});

describe("server: hitungPotonganKlinik membawa paketGratis dan menyamai layar", () => {
  type Row = Record<string, unknown>;
  function fakeSupabase(promos: Row[], promoItems: Row[]) {
    const tabel: Record<string, Row[]> = { promos, promo_items: promoItems, customers: [], campaign_codes: [], vouchers: [] };
    const builder = (name: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      for (const m of ["select", "eq", "in", "order", "range", "is", "not", "limit", "gte", "lte", "or"]) q[m] = chain;
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (res: (v: unknown) => unknown) => res({ data: tabel[name] ?? [], error: null, count: (tabel[name] ?? []).length });
      return q;
    };
    return { from: (name: string) => builder(name) };
  }

  const hariIni = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const promoRow = { id: GRATIS.id, name: GRATIS.name, rule: { suggest: "FREE RABIES" }, branch_ids: ["b1"], valid_from: hariIni, valid_until: hariIni, min_qty: null, max_qty: null,
    kelipatan: false, auto_apply: true, discount_type: "percent", discount_value: 100, is_active: true };
  const itemRows = [VAKSIN, PAKET, ANTHEL].map((item_id) => ({ promo_id: GRATIS.id, item_id }));

  it("kasus nyata: potongan Rp105.000, paketGratis=[paket], rincian per barang, dan alokasi baris tepat", async () => {
    const rows = [
      { item_id: VAKSIN, qty: 1, harga: 104305, jenis: "obat", satuan: "Dosis", package_item_id: PAKET },
      { item_id: SYRINGE, qty: 1, harga: 695, jenis: "obat", satuan: "PCS", package_item_id: PAKET },
    ];
    const hasil = await hitungPotonganKlinik(fakeSupabase([promoRow], itemRows), { branchId: "b1", customerId: null, rows });
    expect(hasil.promo).toBe(105000);
    expect(hasil.total).toBe(105000);
    expect(hasil.paketGratis).toEqual([PAKET]);
    expect(hasil.rincianPromo?.map((x) => [x.item_id, x.potongan]).sort()).toEqual([[SYRINGE, 695], [VAKSIN, 104305]].sort());
    expect(alokasiPromoPerBaris(rows, hasil.rincianPromo, 105000, hasil.paketGratis)).toEqual([104305, 695]);
  });

  it("tanpa penanda paket (rombongan / baris biasa): perilaku lama persis (syringe tidak kena)", async () => {
    const rows = [
      { item_id: VAKSIN, qty: 1, harga: 104305, jenis: "obat", satuan: "Dosis" },
      { item_id: SYRINGE, qty: 1, harga: 695, jenis: "obat", satuan: "PCS" },
    ];
    const hasil = await hitungPotonganKlinik(fakeSupabase([promoRow], itemRows), { branchId: "b1", customerId: null, rows });
    expect(hasil.promo).toBe(104305);
    expect(hasil.paketGratis).toBeUndefined();
  });
});
