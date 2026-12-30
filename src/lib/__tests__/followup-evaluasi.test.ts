import { describe, expect, it } from "vitest";
import { nilaiSegmen, nilaiSemua } from "../followup-evaluasi";

const h = (o: Partial<Parameters<typeof nilaiSegmen>[0]> = {}) => ({ segmen: "V1", terkirim: 100, dibalas: 30, booking: 10, datang: 5, stop: 1, ...o });

describe("nilaiSegmen (aturan stop 2 persen, minimal 30 pesan)", () => {
  it("di bawah 30 terkirim = Data kurang, walau STOP tinggi", () => {
    expect(nilaiSegmen(h({ terkirim: 29, stop: 10 })).penilaian).toBe("Data kurang");
    expect(nilaiSegmen(h({ terkirim: 0, stop: 0 })).penilaian).toBe("Data kurang");
  });
  it("tepat 30 terkirim dinilai", () => { expect(nilaiSegmen(h({ terkirim: 30, stop: 0 })).penilaian).toBe("Aman"); });
  it("STOP tepat 2 persen = Aman; lebih dari 2 persen = EVALUASI", () => {
    expect(nilaiSegmen(h({ terkirim: 100, stop: 2 })).penilaian).toBe("Aman");
    expect(nilaiSegmen(h({ terkirim: 100, stop: 3 })).penilaian).toBe("EVALUASI");
    expect(nilaiSegmen(h({ terkirim: 50, stop: 2 })).penilaian).toBe("EVALUASI"); // 4 persen
    expect(nilaiSegmen(h({ terkirim: 30, stop: 1 })).penilaian).toBe("EVALUASI"); // 3,3 persen
  });
  it("batas dan minimal bisa diubah", () => {
    expect(nilaiSegmen(h({ terkirim: 100, stop: 3 }), 5).penilaian).toBe("Aman");
    expect(nilaiSegmen(h({ terkirim: 20, stop: 0 }), 2, 10).penilaian).toBe("Aman");
  });
  it("tingkat = hitungan / terkirim, 0 bila belum ada terkirim", () => {
    const r = nilaiSegmen(h());
    expect([r.tingkatBalas, r.tingkatBooking, r.tingkatDatang, r.tingkatStop]).toEqual([0.3, 0.1, 0.05, 0.01]);
    expect(nilaiSegmen(h({ terkirim: 0, dibalas: 0, booking: 0, datang: 0, stop: 0 })).tingkatStop).toBe(0);
  });
});

describe("nilaiSemua", () => {
  it("total dijumlah dan segmen EVALUASI disebut", () => {
    const r = nilaiSemua([h({ segmen: "V1" }), h({ segmen: "G1", terkirim: 40, stop: 4 }), h({ segmen: "V3", terkirim: 5, stop: 5 })]);
    expect(r.total.terkirim).toBe(145);
    expect(r.total.stop).toBe(10);
    expect(r.segmenDihentikan).toEqual(["G1"]);
    expect(r.per.map((p) => p.penilaian)).toEqual(["Aman", "EVALUASI", "Data kurang"]);
  });
});
