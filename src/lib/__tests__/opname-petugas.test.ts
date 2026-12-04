import { describe, expect, it } from "vitest";
import { bacaPetugas, calonPetugas, dikerjakanOleh, dikunciOleh, fungsiBelumAda, pesanPetugas, ringkasNama, ringkasPetugas, urai } from "@/lib/opname-petugas";

const U1 = "10000000-0000-4000-8000-000000000001";
const U2 = "10000000-0000-4000-8000-000000000002";
const C1 = "20000000-0000-4000-8000-000000000001";
const dbOf = (fn: (name: string, params: unknown) => unknown) => ({ rpc: async (name: string, params: unknown) => fn(name, params) }) as never;

describe("tampilan nama", () => {
  it("ringkasNama menyingkat setelah dua nama", () => {
    expect(ringkasNama([])).toBe("");
    expect(ringkasNama(["Santhi"])).toBe("Santhi");
    expect(ringkasNama(["Santhi", "Dimas"])).toBe("Santhi, Dimas");
    expect(ringkasNama(["Santhi", "Dimas", "Darul", "Owner"])).toBe("Santhi, Dimas +2");
    expect(ringkasNama([" A ", "", "B"])).toBe("A, B");
  });
  it("dikerjakanOleh: nama akun lebih dulu, teks bebas lama tetap tampil, kosong = tanda hubung", () => {
    expect(dikerjakanOleh(["Santhi", "Dimas"], null)).toBe("Santhi, Dimas");
    expect(dikerjakanOleh([], "Santhi dan Amanda")).toBe("Santhi dan Amanda");
    expect(dikerjakanOleh(["Santhi"], "Amanda")).toBe("Santhi · catatan: Amanda");
    expect(dikerjakanOleh([], null)).toBe("—");
    expect(dikerjakanOleh([], "   ")).toBe("—");
    expect(dikerjakanOleh(["A", "B", "C"], null, true)).toBe("A, B +1");
  });
});

describe("penguraian formulir petugas", () => {
  it("menerima akun saja dan akun|kategori, membuang salah bentuk dan duplikat", () => {
    expect(urai([U1, `${U2}|${C1}`, U1, "bukan-uuid", `${U1}|rusak`, ""])).toEqual([{ userId: U1, categoryId: null }, { userId: U2, categoryId: C1 }]);
  });
  it("akun yang sama dengan kategori berbeda dipertahankan, dibatasi 40 entri", () => {
    expect(urai([U1, `${U1}|${C1}`])).toHaveLength(2);
    const banyak = Array.from({ length: 60 }, (_, i) => `30000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(urai(banyak)).toHaveLength(40);
  });
});

describe("pesan database", () => {
  it("membuang kode di depan, pesan lain tidak disentuh", () => {
    expect(pesanPetugas("OPNAME_PETUGAS_WAJIB: SO ini mewajibkan petugas.")).toBe("SO ini mewajibkan petugas.");
    expect(pesanPetugas("OPNAME_BUKA_ALASAN: alasan wajib")).toBe("alasan wajib");
    expect(pesanPetugas("OPNAME_PETUGAS_CELAH: ada celah")).toBe("ada celah");
    expect(pesanPetugas("permission denied")).toBeNull();
    expect(pesanPetugas(null)).toBeNull();
    expect(pesanPetugas("OPNAME_PARTIAL_LAPORAN: x")).toBeNull();
  });
  it("fungsiBelumAda mengenali fungsi yang belum terpasang", () => {
    expect(fungsiBelumAda({ code: "PGRST202" })).toBe(true);
    expect(fungsiBelumAda({ code: "42883" })).toBe(true);
    expect(fungsiBelumAda({ message: "Could not find the function public.x in the schema cache" })).toBe(true);
    expect(fungsiBelumAda({ code: "42501", message: "denied" })).toBe(false);
    expect(fungsiBelumAda(null)).toBe(false);
  });
});

describe("pembacaan aman gagal (database lama, jaringan putus, tanpa hak)", () => {
  const rusak = [dbOf(() => ({ data: null, error: { code: "PGRST202", message: "missing" } })), dbOf(() => { throw new Error("network"); }), dbOf(() => ({ data: "bukan data", error: null }))];
  it.each(rusak.map((db, i) => [i, db] as const))("variasi %i: hasil kosong, tidak melempar", async (_i, db) => {
    expect(await bacaPetugas(db, "o")).toBeNull();
    expect(await calonPetugas(db, "w")).toEqual([]);
    expect(await ringkasPetugas(db, ["o"])).toEqual({});
    expect(await dikunciOleh(db, "o")).toEqual({});
  });
  it("bacaPetugas membentuk ulang jawaban dan menyaring nilai wajib/boleh_atur yang bukan boolean", async () => {
    const info = await bacaPetugas(dbOf(() => ({ data: { wajib: "ya", boleh_atur: true, petugas: [{ id: "p", nama: "Santhi", status: "aktif" }] }, error: null })), "o");
    expect(info).toMatchObject({ wajib: false, boleh_atur: true });
    expect(info?.petugas).toHaveLength(1);
  });
  it("ringkasPetugas: satu panggilan, id unik, hasil per SO; dikunciOleh: peta barang -> nama", async () => {
    const calls: unknown[] = [];
    const r = await ringkasPetugas(dbOf((n, p) => { calls.push([n, p]); return { data: [{ order_id: "a", nama: ["Santhi", "Dimas"] }, { order_id: "b", nama: [] }], error: null }; }), ["a", "b", "a"]);
    expect(calls).toEqual([["opname_petugas_ringkas", { p_orders: ["a", "b"] }]]);
    expect(r).toEqual({ a: ["Santhi", "Dimas"], b: [] });
    expect(await ringkasPetugas(dbOf(() => { throw new Error("tidak dipanggil"); }), [])).toEqual({});
    expect(await dikunciOleh(dbOf(() => ({ data: [{ item_id: "i1", nama: "Santhi" }, { item_id: "i2", nama: "" }], error: null })), "o")).toEqual({ i1: "Santhi" });
  });
});

// Putaran review 1: kode galat baru dan bidang baru pada pembacaan petugas.
describe("putaran review 1: kode galat dan bidang baru", () => {
  it("kode SAKELAR, DILINDUNGI, dan PEMBUAT_BEKU diterjemahkan menjadi kalimat (kode di depan dibuang)", () => {
    expect(pesanPetugas("OPNAME_PETUGAS_SAKELAR: hanya Owner, Admin, atau Admin Umum.")).toBe("hanya Owner, Admin, atau Admin Umum.");
    expect(pesanPetugas("OPNAME_PETUGAS_DILINDUNGI: petugas ini ditugaskan oleh Owner/Admin.")).toBe("petugas ini ditugaskan oleh Owner/Admin.");
    expect(pesanPetugas("OPNAME_PEMBUAT_BEKU: pembuat perintah opname tidak boleh diubah.")).toBe("pembuat perintah opname tidak boleh diubah.");
  });
  it("bacaPetugas meneruskan boleh_sakelar dan riwayat_sakelar; data tanpa bidang itu = sakelar tidak boleh dan riwayat kosong (gagal aman)", async () => {
    const baru = { wajib: true, boleh_atur: true, boleh_sakelar: true, petugas: [], riwayat_sakelar: [{ lama: false, baru: true, oleh_nama: "Owner", at: "2026-12-04T03:00:00Z" }] };
    expect(await bacaPetugas(dbOf(() => ({ data: baru, error: null })), U1)).toEqual(baru);
    const lama = { wajib: false, boleh_atur: true, petugas: [] };
    expect(await bacaPetugas(dbOf(() => ({ data: lama, error: null })), U1)).toEqual({ wajib: false, boleh_atur: true, boleh_sakelar: false, petugas: [], riwayat_sakelar: [] });
  });
});
