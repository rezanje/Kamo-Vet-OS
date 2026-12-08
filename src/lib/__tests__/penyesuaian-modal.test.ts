import { describe, expect, it } from "vitest";
import {
  MODAL_MAX, MODAL_MIN, PESAN_MODAL_BELUM_ADA_PERAN, barisUntukSimpan, bolehIsiModal, bolehSimpan, bulatModal, modalValid, parseModal, pesanDariGalat, statusModal,
} from "@/lib/penyesuaian-modal";

describe("penyesuaian modal: angka", () => {
  it("batas Rp 0,01 s.d. Rp 1 miliar setelah pembulatan 4 desimal (sama dengan database)", () => {
    expect(MODAL_MIN).toBe(0.01); expect(MODAL_MAX).toBe(1_000_000_000);
    for (const n of [0.01, 0.00999999, 1, 333.33333, 1_000_000_000]) expect(modalValid(n)).toBe(true);
    for (const n of [0, -1, 0.004, 0.00004, 1_000_000_000.5, NaN, Infinity, null, undefined]) expect(modalValid(n as number)).toBe(false);
  });
  it("pembulatan 4 desimal dan pembacaan isian", () => {
    expect(bulatModal(333.33333)).toBe(333.3333); expect(bulatModal(77.12345)).toBe(77.1235); expect(bulatModal(120)).toBe(120);
    expect(parseModal("")).toBeNull(); expect(parseModal("  ")).toBeNull(); expect(parseModal("abc")).toBeNull(); expect(parseModal(undefined)).toBeNull();
    expect(parseModal("150.5")).toBe(150.5); expect(parseModal("0")).toBe(0);
  });
  it("peran yang boleh mengisi modal: Owner, Admin, Admin Umum, Finance saja", () => {
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"]) expect(bolehIsiModal(r)).toBe(true);
    for (const r of ["STAFF", "DOCTOR", "ADMIN_ONLINE", "", null, undefined]) expect(bolehIsiModal(r as string)).toBe(false);
  });
});

describe("penyesuaian modal: status baris", () => {
  const ada = { unit_cost: 120, sumber: "lapisan stok terakhir gudang" };
  const kosong = { unit_cost: null, sumber: null };
  it("baris kurang atau sama tidak butuh modal", () => {
    expect(statusModal({ selisih: -2, teks: undefined, hint: undefined, boleh: true }).kind).toBe("tidak-perlu");
    expect(statusModal({ selisih: 0, teks: "5", hint: ada, boleh: true }).kind).toBe("tidak-perlu");
  });
  it("tambah + modal diketahui: terisi otomatis (sumber ditampilkan), boleh diubah", () => {
    expect(statusModal({ selisih: 3, teks: undefined, hint: ada, boleh: true })).toEqual({ kind: "otomatis", modal: 120, pesan: "Otomatis dari lapisan stok terakhir gudang" });
    expect(statusModal({ selisih: 3, teks: "150.5", hint: ada, boleh: true })).toEqual({ kind: "diisi", modal: 150.5, pesan: null });
  });
  it("modal sedang dimuat: belum boleh simpan", () => {
    expect(statusModal({ selisih: 3, teks: undefined, hint: "memuat", boleh: true }).kind).toBe("memuat");
    expect(statusModal({ selisih: 3, teks: undefined, hint: undefined, boleh: true }).kind).toBe("memuat");
  });
  it("tanpa modal di mana pun: WAJIB diisi (peran yang boleh) atau pesan 'Minta Finance/Admin mengisi.' (peran lain)", () => {
    expect(statusModal({ selisih: 3, teks: undefined, hint: kosong, boleh: true }).kind).toBe("wajib");
    expect(statusModal({ selisih: 3, teks: undefined, hint: "gagal", boleh: true }).kind).toBe("wajib");
    const lain = statusModal({ selisih: 3, teks: undefined, hint: kosong, boleh: false });
    expect(lain).toEqual({ kind: "minta-finance", modal: null, pesan: "Modal barang ini belum ada. Minta Finance/Admin mengisi." });
    expect(PESAN_MODAL_BELUM_ADA_PERAN).toBe("Modal barang ini belum ada. Minta Finance/Admin mengisi.");
    expect(statusModal({ selisih: 3, teks: "100", hint: kosong, boleh: false }).kind).toBe("minta-finance");
  });
  it("isian dikosongkan atau di luar batas tidak diam-diam kembali ke angka otomatis", () => {
    expect(statusModal({ selisih: 3, teks: "", hint: ada, boleh: true }).kind).toBe("wajib");
    for (const t of ["0", "-5", "0.004", "2000000000"]) expect(statusModal({ selisih: 3, teks: t, hint: ada, boleh: true }).kind).toBe("salah");
    expect(statusModal({ selisih: 3, teks: "0.004", hint: ada, boleh: true, satuan: "PCS" }).pesan).toContain("per PCS");
    // modal otomatis yang tidak layak (0 / di bawah batas) diperlakukan sebagai belum ada
    expect(statusModal({ selisih: 3, teks: undefined, hint: { unit_cost: 0, sumber: "x" }, boleh: true }).kind).toBe("wajib");
  });
  it("bolehSimpan: menunggu / salah / minta finance / wajib menahan simpan; selain itu boleh", () => {
    const s = (kind: string) => statusModal(kind === "otomatis" ? { selisih: 1, teks: undefined, hint: ada, boleh: true }
      : kind === "diisi" ? { selisih: 1, teks: "5", hint: ada, boleh: true } : kind === "memuat" ? { selisih: 1, teks: undefined, hint: "memuat", boleh: true }
      : kind === "salah" ? { selisih: 1, teks: "0", hint: ada, boleh: true } : kind === "wajib" ? { selisih: 1, teks: undefined, hint: kosong, boleh: true }
      : kind === "minta" ? { selisih: 1, teks: undefined, hint: kosong, boleh: false } : { selisih: -1, teks: undefined, hint: undefined, boleh: true });
    expect(bolehSimpan([s("otomatis"), s("diisi"), s("kurang")]).boleh).toBe(true);
    for (const k of ["memuat", "salah", "wajib", "minta"]) expect(bolehSimpan([s("otomatis"), s(k)]).boleh).toBe(false);
    expect(bolehSimpan([s("minta")]).alasan).toContain("Minta Finance/Admin mengisi");
    expect(bolehSimpan([s("wajib"), s("wajib")]).alasan).toContain("2 barang");
    expect(bolehSimpan([]).boleh).toBe(true);
  });
  it("yang dilihat = yang diposting: baris tambah membawa modal tampil, baris kurang tanpa unit_cost", () => {
    const a = statusModal({ selisih: 3, teks: undefined, hint: ada, boleh: true });
    const k = statusModal({ selisih: -2, teks: undefined, hint: undefined, boleh: true });
    expect(barisUntukSimpan([{ item_id: "a", qty_baru: 8, status: a }, { item_id: "b", qty_baru: 1, status: k }])).toEqual([{ item_id: "a", qty_baru: 8, unit_cost: 120 }, { item_id: "b", qty_baru: 1 }]);
  });
});

describe("penyesuaian modal: pesan galat", () => {
  it("galat modal dikenali (bukan pesan umum)", () => {
    const kosong = 'Modal barang "RC hypoallergenic 400gr" belum ada (belum ada lapisan stok, pembelian, atau harga beli yang berharga). Isi kolom "Modal per unit" (harga beli per PCS) lalu simpan lagi. Tidak ada yang disimpan.';
    expect(pesanDariGalat(kosong)).toEqual({ jenis: "modal", pesan: kosong });
    expect(pesanDariGalat('Modal per unit untuk "X" harus lebih dari Rp 0 (isi harga beli per PCS). Tidak ada yang disimpan.').jenis).toBe("modal");
    expect(pesanDariGalat('Modal per unit untuk "X" harus antara Rp 0,01 dan Rp 1.000.000.000 per PCS. Tidak ada yang disimpan.').jenis).toBe("modal");
    expect(pesanDariGalat("Modal per unit tidak valid: isi angka lebih dari 0 (Rupiah per satuan barang).").jenis).toBe("modal");
    expect(pesanDariGalat('Nilai penyesuaian untuk "X" terlalu besar. Periksa jumlah dan modal per unit.').jenis).toBe("modal");
  });
  it("galat lain diteruskan apa adanya; kosong menjadi pesan 'belum terkonfirmasi'", () => {
    expect(pesanDariGalat("Gudang penyesuaian tidak dapat diakses")).toEqual({ jenis: "lain", pesan: "Gudang penyesuaian tidak dapat diakses" });
    expect(pesanDariGalat(null).pesan).toContain("belum terkonfirmasi"); expect(pesanDariGalat("  ").pesan).toContain("belum terkonfirmasi");
  });
});
