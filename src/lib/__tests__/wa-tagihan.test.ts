// Aturan blast pengingat tagihan (29 Nov 2026) — fungsi murni, tanpa database.
import { describe, expect, it } from "vitest";
import { hariIso, isiTemplate, kekuranganAturan, susunBlastTagihan, type AturanBlast, type Tagihan } from "../wa-tagihan";

const KOSONG: AturanBlast = { is_enabled: false, template: null, min_days_overdue: null, repeat_every_days: null, max_reminders: null,
  send_weekdays: null, min_amount: null, include_clinic: true, include_inpatient: true, include_reseller: true };
const ATURAN: AturanBlast = { ...KOSONG, is_enabled: true, template: "Halo {nama_pelanggan} ({cabang})\n{daftar_tagihan}\nTotal {total_sisa}. Transfer {bank} {no_rekening} a.n. {atas_nama}",
  min_days_overdue: 7, repeat_every_days: 7, max_reminders: 3, send_weekdays: [1, 2, 3, 4, 5, 6, 7], min_amount: 0 };
const HARI_INI = "2026-11-30"; // Senin
const t = (over: Partial<Tagihan>): Tagihan => ({ source: "klinik", refId: "inv-1", refNo: "INV-1", tanggal: "2026-11-20", total: 200000, sisa: 150000,
  customerId: "c1", customerName: "Budi", phone: "0812345678901", branchId: "b1", branchName: "Klinik A", ...over });
const REK = [{ branch_id: "b1", bank: "BCA", account_no: "1234567890", account_name: "PT Kamo", note: null }];

describe("blast tagihan", () => {
  it("pengaturan bawaan (kosong) tidak mengirim apa pun dan menyebut semua yang kurang", () => {
    expect(kekuranganAturan(KOSONG)).toEqual(["Template pesan", "Umur tagihan minimal (hari)", "Ulangi pengingat tiap (hari)", "Maksimal pengingat per tagihan", "Hari kirim"]);
    const r = susunBlastTagihan({ tagihan: [t({})], aturan: KOSONG, rekening: REK, riwayat: [], hariIni: HARI_INI });
    expect(r.kelompok).toEqual([]); expect(r.kurang.length).toBeGreaterThan(0);
  });
  it("template wajib memuat daftar atau total tagihan", () => {
    expect(kekuranganAturan({ ...ATURAN, template: "Halo kak, ada tagihan ya" })).toContain("Template harus memuat {daftar_tagihan} atau {total_sisa}");
  });
  it("menyusun satu pesan per pelanggan per cabang dengan rekening cabangnya", () => {
    const r = susunBlastTagihan({ tagihan: [t({}), t({ refId: "inv-2", refNo: "INV-2", tanggal: "2026-11-01", sisa: 50000 })], aturan: ATURAN, rekening: REK, riwayat: [], hariIni: HARI_INI });
    expect(r.kelompok).toHaveLength(1);
    const k = r.kelompok[0];
    expect(k.phone).toBe("62812345678901");
    expect(k.totalSisa).toBe(200000);
    expect(k.message).toContain("Halo Budi (Klinik A)");
    expect(k.message).toContain("- INV-2 (01 Nov 2026): sisa Rp 50.000\n- INV-1 (20 Nov 2026): sisa Rp 150.000");
    expect(k.message).toContain("Total Rp 200.000. Transfer BCA 1234567890 a.n. PT Kamo");
  });
  it("umur minimal, nominal minimal, sumber, dan tagihan tanpa tanggal disaring", () => {
    const r = susunBlastTagihan({ tagihan: [
      t({ refId: "baru", tanggal: "2026-11-28" }), t({ refId: "kecil", sisa: 5000 }), t({ refId: "tanpa", tanggal: null }), t({ refId: "ranap", source: "ranap" }),
    ], aturan: { ...ATURAN, min_amount: 10000, include_inpatient: false }, rekening: REK, riwayat: [], hariIni: HARI_INI });
    expect(r.kelompok).toEqual([]);
  });
  it("ulang tiap N hari dan maksimal N kali per tagihan dihitung dari riwayat terkirim", () => {
    const base = { tagihan: [t({})], aturan: ATURAN, rekening: REK, hariIni: HARI_INI };
    expect(susunBlastTagihan({ ...base, riwayat: [{ source: "klinik", ref_id: "inv-1", reminded_on: "2026-11-25" }] }).kelompok).toHaveLength(0);
    expect(susunBlastTagihan({ ...base, riwayat: [{ source: "klinik", ref_id: "inv-1", reminded_on: "2026-11-23" }] }).kelompok).toHaveLength(1);
    const tiga = ["2026-11-01", "2026-11-08", "2026-11-15"].map(d => ({ source: "klinik" as const, ref_id: "inv-1", reminded_on: d }));
    expect(susunBlastTagihan({ ...base, riwayat: tiga }).kelompok).toHaveLength(0);
  });
  it("hari kirim yang tidak dipilih = tidak ada kiriman", () => {
    expect(hariIso(HARI_INI)).toBe(1);
    const r = susunBlastTagihan({ tagihan: [t({})], aturan: { ...ATURAN, send_weekdays: [2, 4] }, rekening: REK, riwayat: [], hariIni: HARI_INI });
    expect(r.bukanHariKirim).toBe(true); expect(r.kelompok).toEqual([]);
  });
  it("tanpa rekening cabang / nomor HP tidak valid / tanpa cabang → dilewati dengan alasan", () => {
    const r = susunBlastTagihan({ tagihan: [t({ customerId: "c2", branchId: "b2", branchName: "Klinik B" }), t({ customerId: "c3", phone: "021" }), t({ customerId: "c4", branchId: null })],
      aturan: ATURAN, rekening: REK, riwayat: [], hariIni: HARI_INI });
    expect(r.kelompok).toEqual([]);
    expect(r.lewati.map(l => l.alasan).sort()).toEqual(["Nomor HP pelanggan kosong/tidak valid", "Rekening cabang belum diisi", "Tagihan tanpa cabang"]);
  });
  it("kode tak dikenal di template dibiarkan apa adanya", () => {
    expect(isiTemplate("Halo {nama_pelanggan} {kode_aneh}", { "{nama_pelanggan}": "Ani" })).toBe("Halo Ani {kode_aneh}");
  });
});
