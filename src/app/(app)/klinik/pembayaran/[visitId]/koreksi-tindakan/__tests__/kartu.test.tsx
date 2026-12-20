import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KoreksiBayarKartu, type KeadaanKoreksiBayar } from "../KoreksiBayarKartu";

const html = (state: KeadaanKoreksiBayar | null, mode: "banner" | "tombol") => renderToStaticMarkup(<KoreksiBayarKartu visitId="v1" invoiceId="i1" state={state} mode={mode} />);

describe("KoreksiBayarKartu", () => {
  it("penerimaan dibatalkan dan peran boleh: banner dengan kalimat tetap + tautan koreksi; tombol terpisah disembunyikan", () => {
    const st = { state: "B", cancelled_unpaid: true, cancelled_amount: 220000, can_correct: true, refuse: null };
    const b = html(st, "banner");
    expect(b).toContain("Penerimaan dibatalkan: jangan tagih ulang, pakai Koreksi tindakan");
    expect(b).toContain("Rp");
    expect(b).toContain("/klinik/pembayaran/v1/koreksi-tindakan?invoice_id=i1");
    expect(html(st, "tombol")).toBe("");
  });
  it("penerimaan dibatalkan tetapi peran tidak boleh: banner tanpa tautan, minta Owner", () => {
    const b = html({ state: "B", cancelled_unpaid: true, cancelled_amount: 50000, can_correct: false, refuse: null }, "banner");
    expect(b).toContain("jangan tagih ulang");
    expect(b).toContain("Minta Owner");
    expect(b).not.toContain("koreksi-tindakan?invoice_id");
  });
  it("penerimaan dibatalkan tetapi database menolak koreksi otomatis (mis. uang muka ikut batal): banner TIDAK menjanjikan pencatatan ulang, alasan tampil, tanpa tautan", () => {
    const b = html({ state: "B", cancelled_unpaid: true, cancelled_amount: 250000, can_correct: true,
      refuse: { code: "UANG_MUKA_BATAL", message: "Uang muka itu tidak dicatat ulang otomatis; periksa dengan Finance." } }, "banner");
    expect(b).toContain("jangan tagih ulang");
    expect(b).toContain("TIDAK bisa dicatat ulang otomatis");
    expect(b).toContain("periksa dengan Finance");
    expect(b).not.toContain("dicatat ulang lewat Koreksi");
    expect(b).not.toContain("koreksi-tindakan?invoice_id");
  });
  it("tagihan Lunas yang boleh dikoreksi: hanya tombol, tanpa banner", () => {
    const st = { state: "A", cancelled_unpaid: false, can_correct: true, refuse: null };
    expect(html(st, "banner")).toBe("");
    expect(html(st, "tombol")).toContain("Koreksi tindakan setelah bayar");
  });
  it("tagihan ditolak (diskon dll.), tanpa keadaan, atau gagal baca: tidak ada tombol/banner", () => {
    expect(html({ state: "A", cancelled_unpaid: false, can_correct: true, refuse: { code: "DISKON" } }, "tombol")).toBe("");
    expect(html({ state: null, cancelled_unpaid: false, can_correct: true, refuse: null }, "tombol")).toBe("");
    expect(html(null, "banner")).toBe("");
    expect(html(null, "tombol")).toBe("");
  });
});
