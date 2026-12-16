// Data SINTETIS. Kolom berkas Shopee asli belum terverifikasi.
import { describe, expect, it } from "vitest";
import type { BarisPencairan } from "../shopee-pencairan";
import { cocokkanPencairan, type SaleRef } from "../shopee-pencairan-cocok";

const b = (o: Partial<BarisPencairan> & { orderNo: string }): BarisPencairan => ({
  baris: 2, tanggalDana: "2026-12-10", dana: 9000, potonganFile: null, totalOrderFile: null, pembeli: "", galat: null, ...o,
});
const s = (o: Partial<SaleRef> & { external_ref: string }): SaleRef => ({
  id: `id-${o.external_ref}`, no_struk: `ON-${o.external_ref}`, total: 10000, branch_id: "br1", branch_name: "Toko A",
  marketplace_status: "piutang", voided_at: null, disbursed_at: null, created_at: "2026-12-01T00:00:00Z", ...o,
});
const HARI_INI = "2026-12-15";

describe("cocokkanPencairan", () => {
  it("mengelompokkan: cocok, sudah cair, tidak ada di sistem, anomali, ganda", () => {
    const r = cocokkanPencairan({
      baris: [
        b({ orderNo: "A1" }), b({ orderNo: "A2", dana: 5000 }),            // cocok
        b({ orderNo: "C1" }),                                              // sudah cair
        b({ orderNo: "X1" }),                                              // tidak ada
        b({ orderNo: "D1", dana: 12000 }), b({ orderNo: "D2", dana: 0 }), b({ orderNo: "D3", dana: -5 }), // anomali
        b({ orderNo: "V1" }),                                              // dibatalkan di sistem
        b({ orderNo: "G1" }), b({ orderNo: "G1" }),                        // ganda di berkas
        b({ orderNo: "E1", galat: "dana kosong" }),                        // galat baca
      ],
      sales: [s({ external_ref: "A1" }), s({ external_ref: "A2" }), s({ external_ref: "C1", marketplace_status: "cair", disbursed_at: "2026-12-05T01:00:00Z" }),
        s({ external_ref: "D1" }), s({ external_ref: "D2" }), s({ external_ref: "D3" }), s({ external_ref: "V1", voided_at: "2026-12-02T00:00:00Z" }), s({ external_ref: "G1" })],
      belumCair: [], hariIni: HARI_INI,
    });
    const g = (k: keyof typeof r.kelompok) => r.kelompok[k].map(x => x.orderNo).sort();
    expect(g("cocok")).toEqual(["A1", "A2"]);
    expect(g("sudahCair")).toEqual(["C1", "G1", "G1"]);
    expect(g("tidakAda")).toEqual(["X1"]);
    expect(g("anomali")).toEqual(["D1", "D2", "D3", "E1", "V1"]);
    expect(r.gandaDiBerkas).toEqual(["G1"]);
    expect(r.bolehKonfirmasi).toBe(false); // ada nomor ganda → perbaiki berkas dulu
    expect(r.kelompok.anomali.find(x => x.orderNo === "D1")!.alasan).toMatch(/melebihi total/i);
    expect(r.kelompok.anomali.find(x => x.orderNo === "D2")!.alasan).toMatch(/nol|negatif/i);
    expect(r.kelompok.anomali.find(x => x.orderNo === "V1")!.alasan).toMatch(/dibatalkan/i);
  });

  it("potongan = total order − dana (diturunkan), biaya berkas hanya tampilan", () => {
    const r = cocokkanPencairan({ baris: [b({ orderNo: "A1", dana: 8500, potonganFile: 1400 })], sales: [s({ external_ref: "A1", total: 10000 })], belumCair: [], hariIni: HARI_INI });
    const x = r.kelompok.cocok[0];
    expect(x.potongan).toBe(1500);
    expect(x.potonganFile).toBe(1400);
    expect(r.batch).toHaveLength(1);
    expect(r.batch[0].lines).toEqual([{ order_ref: "A1", dana: 8500, potongan: 1500 }]);
    expect(r.batch[0].danaBank).toBe(8500);
    expect(r.bolehKonfirmasi).toBe(true);
  });

  it("satu batch per toko + tanggal; baris anomali ikut dikirim (DB mengecualikan) dan masuk jumlah dana bank", () => {
    const r = cocokkanPencairan({
      baris: [b({ orderNo: "A1" }), b({ orderNo: "A2", tanggalDana: "2026-12-11" }), b({ orderNo: "B1" }), b({ orderNo: "D1", dana: 20000 })],
      sales: [s({ external_ref: "A1" }), s({ external_ref: "A2" }), s({ external_ref: "B1", branch_id: "br2", branch_name: "Toko B" }), s({ external_ref: "D1" })],
      belumCair: [], hariIni: HARI_INI,
    });
    expect(r.batch.map(x => `${x.branchName}|${x.tanggal}|${x.lines.length}`).sort()).toEqual(["Toko A|2026-12-10|2", "Toko A|2026-12-11|1", "Toko B|2026-12-10|1"]);
    const a = r.batch.find(x => x.branchName === "Toko A" && x.tanggal === "2026-12-10")!;
    expect(a.danaBank).toBe(29000);
    expect(a.danaDikecualikan).toBe(20000);
    expect(a.jumlahCocok).toBe(1);
  });

  it("baris tidak ada di sistem ikut batch bila berkas hanya mencakup satu toko; bila dua toko, tidak dikirim", () => {
    const satu = cocokkanPencairan({ baris: [b({ orderNo: "A1" }), b({ orderNo: "X1", dana: 700 })], sales: [s({ external_ref: "A1" })], belumCair: [], hariIni: HARI_INI });
    expect(satu.batch[0].lines.map(l => l.order_ref)).toEqual(["A1", "X1"]);
    expect(satu.batch[0].danaBank).toBe(9700);
    const dua = cocokkanPencairan({ baris: [b({ orderNo: "A1" }), b({ orderNo: "B1" }), b({ orderNo: "X1", dana: 700 })], sales: [s({ external_ref: "A1" }), s({ external_ref: "B1", branch_id: "br2", branch_name: "Toko B" })], belumCair: [], hariIni: HARI_INI });
    expect(dua.batch.flatMap(x => x.lines.map(l => l.order_ref))).not.toContain("X1");
  });

  it("tanggal masa depan tidak bisa dikonfirmasi; total per toko & per tanggal; order sistem tidak ada di berkas dihitung", () => {
    const r = cocokkanPencairan({
      baris: [b({ orderNo: "A1" }), b({ orderNo: "A2", tanggalDana: "2026-12-30" })],
      sales: [s({ external_ref: "A1" }), s({ external_ref: "A2" })],
      belumCair: [s({ external_ref: "A1" }), s({ external_ref: "A2" }), s({ external_ref: "Z9" }), s({ external_ref: "Z8", branch_id: "br2", branch_name: "Toko B" })], hariIni: HARI_INI,
    });
    expect(r.batch.find(x => x.tanggal === "2026-12-30")!.bolehKonfirmasi).toBe(false);
    expect(r.batch.find(x => x.tanggal === "2026-12-10")!.bolehKonfirmasi).toBe(true);
    expect(r.perToko).toEqual([{ toko: "Toko A", jumlah: 2, dana: 18000 }]);
    expect(r.perTanggal).toEqual([{ tanggal: "2026-12-10", jumlah: 1, dana: 9000 }, { tanggal: "2026-12-30", jumlah: 1, dana: 9000 }]);
    expect(r.orderSistemTidakDiBerkas).toBe(2);
  });

  it("order ganda di sistem (dua penjualan aktif satu nomor) → anomali", () => {
    const r = cocokkanPencairan({ baris: [b({ orderNo: "A1" })], sales: [s({ external_ref: "A1" }), s({ external_ref: "A1", id: "lain" })], belumCair: [], hariIni: HARI_INI });
    expect(r.kelompok.anomali[0].alasan).toMatch(/ganda di sistem/i);
  });
});
