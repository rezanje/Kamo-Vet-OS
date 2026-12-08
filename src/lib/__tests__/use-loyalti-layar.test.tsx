// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adalahKodeLoyalti, useKodeLoyaltiPemilik, usePotonganKodeLoyalti, usePraLoyalti, type AmbilKodePemilik, type AmbilPotonganLoyalti, type BarisLayarLoyalti } from "../use-loyalti-layar";

let host: HTMLDivElement; let root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const tunda = <T,>() => { let selesai!: (v: T) => void; const p = new Promise<T>((r) => { selesai = r; }); return { p, selesai }; };
const baris = (qty: number): BarisLayarLoyalti[] => [{ item_id: "g1", qty, harga: 100000, promo: 0 }];

function Potongan(p: { kode: string | null; cust: string | null; lines: BarisLayarLoyalti[]; ambil: AmbilPotonganLoyalti }) {
  const v = usePotonganKodeLoyalti({ kode: p.kode, customerId: p.cust, lines: p.lines, ambil: p.ambil });
  return <span data-v>{String(v)}</span>;
}
const nilai = () => host.querySelector("[data-v]")!.textContent;

describe("usePotonganKodeLoyalti", () => {
  it("bukan kode loyalti / tanpa pelanggan: null dan nol panggilan", async () => {
    const ambil = vi.fn();
    await act(async () => root.render(<Potongan kode="HEMAT10" cust="c" lines={baris(1)} ambil={ambil} />));
    expect(nilai()).toBe("null");
    await act(async () => root.render(<Potongan kode="LYLV-AAAAAAAAAAAA" cust={null} lines={baris(1)} ambil={ambil} />));
    expect(nilai()).toBe("null");
    expect(ambil).not.toHaveBeenCalled();
  });
  it("kode loyalti: 0 sebelum dijawab, lalu jawaban database", async () => {
    const t = tunda<{ potongan: number }>(); const ambil = vi.fn(() => t.p);
    await act(async () => root.render(<Potongan kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(1)} ambil={ambil} />));
    expect(nilai()).toBe("0");
    await act(async () => { t.selesai({ potongan: 60000 }); await t.p; });
    expect(nilai()).toBe("60000");
  });
  it("isi keranjang berubah: jawaban LAMA tidak dipakai (0 sampai jawaban baru datang)", async () => {
    const t1 = tunda<{ potongan: number }>(); const t2 = tunda<{ potongan: number }>();
    const ambil = vi.fn().mockReturnValueOnce(t1.p).mockReturnValueOnce(t2.p);
    await act(async () => root.render(<Potongan kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(1)} ambil={ambil} />));
    await act(async () => { t1.selesai({ potongan: 60000 }); await t1.p; });
    expect(nilai()).toBe("60000");
    await act(async () => root.render(<Potongan kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(2)} ambil={ambil} />));
    expect(ambil).toHaveBeenCalledTimes(2);
    expect(nilai()).toBe("0");
    await act(async () => { t2.selesai({ potongan: 50000 }); await t2.p; });
    expect(nilai()).toBe("50000");
  });
  it("jawaban terlambat dari keranjang lama diabaikan", async () => {
    const t1 = tunda<{ potongan: number }>(); const t2 = tunda<{ potongan: number }>();
    const ambil = vi.fn().mockReturnValueOnce(t1.p).mockReturnValueOnce(t2.p);
    await act(async () => root.render(<Potongan kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(1)} ambil={ambil} />));
    await act(async () => root.render(<Potongan kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(2)} ambil={ambil} />));
    await act(async () => { t2.selesai({ potongan: 50000 }); await t2.p; });
    await act(async () => { t1.selesai({ potongan: 60000 }); await t1.p; });
    expect(nilai()).toBe("50000");
  });
  it("galat / null dari database: 0 (bukan null: tidak pernah memberi potongan lebih besar)", async () => {
    await act(async () => root.render(<Potongan kode="LYL-AAAA-AAAA" cust="c" lines={baris(1)} ambil={async () => null} />));
    expect(nilai()).toBe("0");
    await act(async () => root.render(<Potongan kode="LYL-AAAA-BBBB" cust="c" lines={baris(1)} ambil={async () => { throw new Error("x"); }} />));
    expect(nilai()).toBe("0");
  });
  it("adalahKodeLoyalti", () => {
    expect(["LYL-AAAA-BBBB", "lylv-abc", " LYL-X "].every(adalahKodeLoyalti)).toBe(true);
    expect(["HEMAT", "", null, undefined, "LYLX-1"].some(adalahKodeLoyalti)).toBe(false);
  });
});

function Pemilik(p: { cust: string | null; ambil: AmbilKodePemilik }) {
  const k = useKodeLoyaltiPemilik(p.cust, p.ambil);
  return <span data-k>{k.kodeKampanye.map((x) => x.code).join(",")}</span>;
}
const kode = (code: string) => ({ code, voucher_code: "V" + code, promo_id: null, is_active: true, max_uses: 1 });
describe("useKodeLoyaltiPemilik", () => {
  it("kode pelanggan A tidak terlihat setelah pindah ke pelanggan B (sampai jawaban B)", async () => {
    const tb = tunda<{ vouchers: never[]; kodeKampanye: ReturnType<typeof kode>[] }>();
    const ambil = vi.fn((id: string) => (id === "A" ? Promise.resolve({ vouchers: [], kodeKampanye: [kode("LYL-AAAA-AAAA")] }) : tb.p)) as unknown as AmbilKodePemilik;
    await act(async () => root.render(<Pemilik cust="A" ambil={ambil} />));
    expect(host.querySelector("[data-k]")!.textContent).toBe("LYL-AAAA-AAAA");
    await act(async () => root.render(<Pemilik cust="B" ambil={ambil} />));
    expect(host.querySelector("[data-k]")!.textContent).toBe("");
    await act(async () => { tb.selesai({ vouchers: [], kodeKampanye: [kode("LYL-BBBB-BBBB")] }); await tb.p; });
    expect(host.querySelector("[data-k]")!.textContent).toBe("LYL-BBBB-BBBB");
    await act(async () => root.render(<Pemilik cust={null} ambil={ambil} />));
    expect(host.querySelector("[data-k]")!.textContent).toBe("");
  });
  it("galat: kosong", async () => {
    await act(async () => root.render(<Pemilik cust="A" ambil={async () => { throw new Error("x"); }} />));
    expect(host.querySelector("[data-k]")!.textContent).toBe("");
  });
});

function Pra(p: { kode: string | null; cust: string | null; lines: BarisLayarLoyalti[]; ambil: AmbilPotonganLoyalti }) {
  const v = usePraLoyalti({ kode: p.kode, customerId: p.cust, lines: p.lines, ambil: p.ambil });
  return <span data-v>{v === null ? "null" : `${v.potongan}/${v.baris}`}</span>;
}
describe("usePraLoyalti (voucher berdiri sendiri: baris yang ditebus)", () => {
  it("bukan kode loyalti: null; kode loyalti: 0/null sebelum dijawab (tidak ada baris dikeluarkan), lalu potongan dan indeks baris dari database", async () => {
    const ambil = vi.fn();
    await act(async () => root.render(<Pra kode="HEMAT10" cust="c" lines={baris(1)} ambil={ambil} />));
    expect(nilai()).toBe("null"); expect(ambil).not.toHaveBeenCalled();
    const t = tunda<{ potongan: number; baris: number | null }>(); const ambil2 = vi.fn(() => t.p);
    await act(async () => root.render(<Pra kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(1)} ambil={ambil2} />));
    expect(nilai()).toBe("0/null");
    await act(async () => { t.selesai({ potongan: 60000, baris: 0 }); await t.p; });
    expect(nilai()).toBe("60000/0");
  });
  it("jawaban tanpa baris atau gagal: 0/null (total layar lebih tinggi, tidak ada baris dikeluarkan dari promo)", async () => {
    await act(async () => root.render(<Pra kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(1)} ambil={vi.fn(async () => ({ potongan: 0 }))} />));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(nilai()).toBe("0/null");
    await act(async () => root.render(<Pra kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(2)} ambil={vi.fn(async () => { throw new Error("x"); })} />));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(nilai()).toBe("0/null");
  });
  it("isi keranjang berubah (termasuk diskon persen baris): jawaban LAMA tidak dipakai", async () => {
    const t1 = tunda<{ potongan: number; baris: number | null }>(); const t2 = tunda<{ potongan: number; baris: number | null }>();
    const ambil = vi.fn().mockReturnValueOnce(t1.p).mockReturnValueOnce(t2.p);
    await act(async () => root.render(<Pra kode="LYLV-AAAAAAAAAAAA" cust="c" lines={baris(1)} ambil={ambil} />));
    await act(async () => { t1.selesai({ potongan: 60000, baris: 0 }); await t1.p; });
    expect(nilai()).toBe("60000/0");
    await act(async () => root.render(<Pra kode="LYLV-AAAAAAAAAAAA" cust="c" lines={[{ ...baris(1)[0], diskon_persen: 10 }]} ambil={ambil} />));
    expect(nilai()).toBe("0/null");
    await act(async () => { t2.selesai({ potongan: 0, baris: null }); await t2.p; });
    expect(nilai()).toBe("0/null");
  });
});

