import { describe, expect, it } from "vitest";
import { cocokkanSumber, type SlipSumber, type Sumber } from "../penggajian/sumber-bayar";

const slip = (x: Partial<SlipSumber> = {}): SlipSumber => ({ employee_id: "a", total: 4_000_000, cicilan_kasbon: 0, reimburse: 0, pph21: 0, rincian_hitung: null, ...x });
const sumber = (x: Partial<Sumber> = {}): Sumber => ({ kasbon: [], reimburse: [], profil: [], slipLain: [], ...x });
const kasbon = (id: string, jumlah: number, tenor = 1, dibayar = 0, akun_piutang: string | null = null) => ({ id, employee_id: "a", jumlah, tenor_bulan: tenor, akun_piutang, cash_advance_installments: dibayar ? [{ jumlah: dibayar }] : [] });
const cek = (s: SlipSumber, x: Sumber, pajak = false, periode = "2026-10") => cocokkanSumber([s], x, periode, `${periode}-31`, pajak);

describe("sumber pembayaran gaji", () => {
  it("menandai cicilan dan reimburse yang tercetak di slip, tanpa milik karyawan lain", () => {
    const h = cek(slip({ cicilan_kasbon: 500_000, reimburse: 75_000 }), sumber({
      kasbon: [kasbon("k", 1_000_000, 2), { ...kasbon("lain", 9), employee_id: "b" }],
      reimburse: [{ id: "r1", employee_id: "a", jumlah: 50_000 }, { id: "r2", employee_id: "a", jumlah: 25_000 }, { id: "x", employee_id: "b", jumlah: 9 }],
    }));
    expect(h).toEqual({ kasbon: [{ id: "k", jumlah: 500_000 }], piutang: [{ akun: "182001", jumlah: 500_000 }], reimburse: ["r1", "r2"], sumberBerubah: [], pajakBerubah: [] });
  });

  it("menolak kasbon atau reimburse yang disetujui setelah slip dihitung", () => {
    expect(cek(slip(), sumber({ kasbon: [kasbon("k", 100)] })).sumberBerubah).toEqual(["a"]);
    expect(cek(slip(), sumber({ reimburse: [{ id: "r", employee_id: "a", jumlah: 1 }] })).sumberBerubah).toEqual(["a"]);
    expect(cek(slip({ cicilan_kasbon: 100 }), sumber()).sumberBerubah).toEqual(["a"]);
  });

  it("cicilan yang mentok di gaji dibagi seperti saat slip dihitung", () => {
    const h = cek(slip({ total: 0, cicilan_kasbon: 300 }), sumber({ kasbon: [kasbon("k1", 400), kasbon("k2", 200)] }));
    expect(h.sumberBerubah).toEqual([]);
    expect(h.kasbon).toEqual([{ id: "k1", jumlah: 200 }, { id: "k2", jumlah: 100 }]);
  });

  it("kasbon asli dan selisih closing milik satu karyawan mengurangi akunnya masing-masing", () => {
    const dua = { kasbon: [kasbon("asli", 600_000, 2, 0, "182011"), kasbon("shift", 150_000), kasbon("shift2", 50_000, 1, 0, "182001")] };
    const h = cek(slip({ cicilan_kasbon: 500_000 }), sumber(dua));
    expect(h.sumberBerubah).toEqual([]);
    expect(h.piutang).toEqual([{ akun: "182001", jumlah: 200_000 }, { akun: "182011", jumlah: 300_000 }]);
    // Gaji hanya menutup sebagian: total per akun tetap sama dengan cicilan yang dicatat per kasbon.
    const s = cek(slip({ total: 0, cicilan_kasbon: 100_001 }), sumber(dua));
    const asli = s.kasbon.find((k) => k.id === "asli")!.jumlah;
    expect(s.piutang).toEqual([{ akun: "182001", jumlah: 100_001 - asli }, { akun: "182011", jumlah: asli }]);
    expect(asli).toBe(60_000);
  });
});

describe("PPh saat membayar", () => {
  const pph = { nilai: 200_000, bruto: 10_000_000, slipLain: 0, premi: 0, keterangan: "", perluManual: false };
  const s = slip({ pph21: 200_000, rincian_hitung: { pph } });
  const profil = [{ id: "a", ptkp: "TK/0" as const, wp_luar_negeri: false, tgl_berhenti: null }];
  it("lolos selama status pajak dan THR bulan itu tidak berubah", () => expect(cek(s, sumber({ profil }), true).pajakBerubah).toEqual([]));
  it("menolak saat THR ditambahkan, PTKP diganti, atau pajak dinyalakan/dimatikan setelah slip dihitung", () => {
    expect(cek(s, sumber({ profil, slipLain: [{ employee_id: "a", bruto_pajak: 10_000_000 }] }), true).pajakBerubah).toEqual(["a"]);
    expect(cek(s, sumber({ profil: [{ ...profil[0], ptkp: "K/3" }] }), true).pajakBerubah).toEqual(["a"]);
    expect(cek(slip(), sumber({ profil }), true).pajakBerubah).toEqual(["a"]);
    expect(cek(s, sumber(), false).pajakBerubah).toEqual(["a"]);
  });
  it("PPh yang diisi manual oleh HR dipakai apa adanya", () =>
    expect(cek(slip({ pph21: 123, rincian_hitung: { pph } }), sumber({ profil, slipLain: [{ employee_id: "a", bruto_pajak: 10_000_000 }] }), true).pajakBerubah).toEqual([]));
});
