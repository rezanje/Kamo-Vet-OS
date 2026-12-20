import { describe, expect, it } from "vitest";
import { kalimatSelisih, kalimatUangMukaIkut, nilaiBaru, pesanKoreksi, ringkasanHasil, susunTambahan, type BarisTagihanKonteks, type HasilKoreksi, type PilihanPengganti } from "../koreksi-tindakan";
import type { ResepPaket } from "../paket-klinik";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const baris = (id: number, harga: number, over: Partial<BarisTagihanKonteks> = {}): BarisTagihanKonteks => ({
  id: U(id), deskripsi: `Baris ${id}`, qty: 1, harga, jenis: "jasa", item_id: null, prescription_item_id: U(100 + id), package_item_id: null, package_name: null, locked: false, ...over,
});

describe("kalimatSelisih: akibat uang dalam satu kalimat", () => {
  it("lebih murah -> kelebihan jadi Uang Muka (bukan 'refund' otomatis)", () => {
    const t = kalimatSelisih(180000, 220000);
    expect(t).toContain("Rp 40.000"); expect(t).toMatch(/Uang Muka/); expect(t).toMatch(/Refund Uang Muka/);
  });
  it("lebih mahal -> pelanggan masih harus membayar selisih", () => {
    const t = kalimatSelisih(300000, 220000);
    expect(t).toContain("masih harus membayar Rp 80.000"); expect(t).not.toMatch(/Uang Muka/);
  });
  it("sama -> uang tidak berubah", () => expect(kalimatSelisih(220000, 220000)).toMatch(/tidak berubah/));
  it("lebih murah tetapi tanpa data pemilik -> peringatan, bukan janji uang muka", () => {
    const t = kalimatSelisih(100000, 220000, false);
    expect(t).toMatch(/tidak punya data pemilik/); expect(t).not.toMatch(/disimpan sebagai Uang Muka/);
  });
});

describe("pesanKoreksi: galat database menjadi kalimat Indonesia", () => {
  it("penolakan KOREKSI_* membawa kalimatnya sendiri", () => expect(pesanKoreksi("KOREKSI_DISKON: Tagihan memakai diskon.")).toBe("Tagihan memakai diskon."));
  it("kode umum diterjemahkan", () => {
    expect(pesanKoreksi("SHIFT_BELUM_DIBUKA: buka shift klinik Anda dulu")).toMatch(/Buka shift klinik/);
    expect(pesanKoreksi("PERIOD_LOCKED: periode ditutup")).toMatch(/Periode akuntansi sudah ditutup/);
    expect(pesanKoreksi("ACCESS_DENIED: x")).toMatch(/Hanya Owner/);
    expect(pesanKoreksi("PACKAGE_INCOMPLETE: isi paket tidak sesuai resep")).toMatch(/resep paket/);
    expect(pesanKoreksi("ERROR: lock timeout 55P03")).toMatch(/dipakai kasir lain/);
  });
  it("galat tak dikenal tidak dianggap berhasil dan tidak membocorkan teks teknis", () => {
    const t = pesanKoreksi("boom: relation clinic_private.x does not exist");
    expect(t).toMatch(/belum terkonfirmasi/); expect(t).not.toMatch(/relation/);
  });
});

describe("susunTambahan: item biasa dan paket (Grup)", () => {
  const resep: ResepPaket = { id: U(900), name: "Paket Pentacat", komponen: [
    { item_id: U(901), name: "Jasa vaksin", item_type: "Jasa", base_unit: "kali", qty: 1, unit: "kali", factor: 1 },
    { item_id: U(902), name: "Vaksin", item_type: "Persediaan", base_unit: "pcs", qty: 2, unit: "pcs", factor: 1 },
  ] };
  const hargaSatuan = (id: string) => (id === U(901) ? 100000 : 25000);
  it("item biasa: qty/harga/satuan dibawa apa adanya", () => {
    const r = susunTambahan([{ jenis: "item", item_id: U(1), nama: "Jasa", qty: 2, harga: 80000, satuan: "kali" }], new Map(), hargaSatuan);
    expect(r).toEqual({ ok: true, add: [{ item_id: U(1), qty: 2, price: 80000, unit: "kali" }] });
  });
  it("paket: dipecah seperti kasir; semua isi membawa asal paket; jumlah harga = harga paket x jumlah paket", () => {
    const pilihan: PilihanPengganti[] = [{ jenis: "paket", paket_id: U(900), nama: "Paket Pentacat", jumlah: 2, harga: 200000 }];
    const r = susunTambahan(pilihan, new Map([[U(900), resep]]), hargaSatuan);
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.add.length).toBe(2);
    expect(r.add.every((a) => a.package_item_id === U(900) && a.package_qty === 2)).toBe(true);
    expect(r.add.reduce((a, b) => a + b.qty * b.price, 0)).toBe(400000);
    expect(r.add.find((a) => a.item_id === U(902))!.qty).toBe(4);          // 2 per paket x 2 paket
  });
  it("jumlah/harga tidak valid ditolak dengan kalimat jelas; resep paket tak terbaca ditolak", () => {
    expect(susunTambahan([{ jenis: "item", item_id: U(1), nama: "X", qty: 0, harga: 1, satuan: "pcs" }], new Map(), hargaSatuan)).toMatchObject({ ok: false });
    expect(susunTambahan([{ jenis: "item", item_id: U(1), nama: "X", qty: 1, harga: -1, satuan: "pcs" }], new Map(), hargaSatuan)).toMatchObject({ ok: false });
    expect(susunTambahan([{ jenis: "paket", paket_id: U(999), nama: "Hilang", jumlah: 1, harga: 1 }], new Map(), hargaSatuan)).toMatchObject({ ok: false });
  });
});

describe("nilaiBaru dan ringkasan", () => {
  it("total baru = baris yang tetap + pengganti", () => {
    const lines = [baris(1, 100000), baris(2, 120000)];
    expect(nilaiBaru(lines, new Set([U(2)]), [{ item_id: U(9), qty: 1, price: 80000 }])).toBe(180000);
    expect(nilaiBaru(lines, new Set(), [])).toBe(220000);
  });
  const H: HasilKoreksi = { status: "OK", state: "A", invoice_id: U(1), invoice_no: "INV-9", total_before: 220000, total_after: 180000, received: 220000, paid_to_invoice: 180000, selisih: -40000, still_due: 0, paid_status: "Lunas", advance: { id: U(5), no_uang_muka: "UMK-1", amount: 40000 } };
  it("ringkasan hasil menyebut nomor yang sama, uang muka, dan cara mengembalikannya", () => {
    const t = ringkasanHasil(H).join(" ");
    expect(t).toContain("INV-9"); expect(t).toContain("UMK-1"); expect(t).toMatch(/Refund Uang Muka/); expect(t).toMatch(/nomor tagihan tetap sama/);
  });
  it("sisa piutang menunjuk ke terima selisih; replay dinyatakan", () => {
    const t = ringkasanHasil({ ...H, advance: null, still_due: 80000, paid_status: "DP", replayed: true }).join(" ");
    expect(t).toContain("Rp 80.000"); expect(t).toMatch(/terima selisihnya/); expect(t).toMatch(/sudah pernah tersimpan/);
  });
});

describe("uang muka kwitansi yang ikut dicatat ulang (temuan review B1)", () => {
  it("dijelaskan sebelum simpan dengan nomor dan jumlahnya; tidak tampil bila tidak ada", () => {
    const t = kalimatUangMukaIkut(40000, ["UMK-202612-0001"])!;
    expect(t).toContain("UMK-202612-0001"); expect(t).toContain("Rp 40.000"); expect(t).toMatch(/tidak hilang/);
    expect(kalimatUangMukaIkut(0, ["UMK-1"])).toBeNull(); expect(kalimatUangMukaIkut(undefined, undefined)).toBeNull();
  });
  it("ringkasan hasil menyebut uang muka lama yang dibawa dan uang muka baru", () => {
    const H: HasilKoreksi = { status: "OK", state: "A", invoice_id: U(1), invoice_no: "INV-9", total_before: 180000, total_after: 200000, received: 220000, paid_to_invoice: 200000, selisih: -20000,
      still_due: 0, paid_status: "Lunas", advance: { id: U(6), no_uang_muka: "UMK-2", amount: 20000 }, advance_carried: { amount: 40000, ids: [U(5)], nos: ["UMK-1"] } };
    const t = ringkasanHasil(H).join(" ");
    expect(t).toContain("UMK-1"); expect(t).toContain("Rp 40.000"); expect(t).toMatch(/tidak ada uang yang hilang/); expect(t).toContain("UMK-2");
  });
});
