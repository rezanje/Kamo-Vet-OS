import { describe, expect, it } from "vitest";
import { daftarSiapDijalankan, jalankanTerpilih, susunItem, ubahPilihan } from "../recurring-jalankan";

const A = "f7000000-0000-4000-8000-00000000000a", B = "f7000000-0000-4000-8000-00000000000b";
const now = new Date("2027-01-02T05:00:00Z"); // 2 Jan 12.00 WIB
const jadwal = (x: Record<string, unknown> = {}) => ({
  id: A, nama: "Sewa fiktif", day_of_month: 1, max_occurrences: null, last_posted: "2026-11",
  is_source_schedule: false, lines: [{ debit: 100 }, { debit: 0 }], branches: { name: "Cabang A" }, ...x,
}) as Parameters<typeof susunItem>[0];
const ringkas = (i: ReturnType<typeof susunItem>) => i.map((x) => [x.tanggal, x.kendala]);

describe("daftar yang bisa dijalankan", () => {
  it("menawarkan semua bulan tertinggal sampai yang sudah jatuh tempo", () => {
    expect(ringkas(susunItem(jadwal(), undefined, 0, null, now))).toEqual([["2026-12-01", null], ["2027-01-01", null]]);
  });
  it("bulan berikutnya tampil tapi tidak bisa dipilih", () => {
    expect(ringkas(susunItem(jadwal({ day_of_month: 25, last_posted: "2026-12" }), undefined, 1, null, now)))
      .toEqual([["2027-01-25", "Belum tanggalnya"]]);
    expect(ringkas(susunItem(jadwal({ day_of_month: 25, last_posted: null }), undefined, 0, null, now)))
      .toEqual([["2027-01-25", "Belum tanggalnya"]]);
  });
  it("berhenti di batas pengulangan", () => {
    expect(ringkas(susunItem(jadwal({ max_occurrences: 3 }), undefined, 2, null, now))).toEqual([["2026-12-01", null]]);
    expect(susunItem(jadwal({ max_occurrences: 2 }), undefined, 2, null, now)).toEqual([]);
  });
  it("menahan periode terkunci, bulan sesudahnya, dan riwayat yang tak terbaca", () => {
    expect(ringkas(susunItem(jadwal(), undefined, 0, "2026-12-31", now)))
      .toEqual([["2026-12-01", "Periode dikunci"], ["2027-01-01", "Menunggu bulan sebelumnya"]]);
    expect(susunItem(jadwal({ max_occurrences: 9 }), undefined, null, null, now).every((i) => i.kendala)).toBe(true);
  });
  it("jadwal dari jurnal sumber memakai nama dan nilai buktinya; tanpa bukti tidak ditawarkan", () => {
    const sumber = jadwal({ is_source_schedule: true, nama: "Jurnal dari sumber", last_posted: "2026-12", lines: [] });
    const bukti = { id: A, source_snapshot: { lines: [{ debit: 70 }] }, config: { name: "Amortisasi", first_period: "2026-12", count: 2 } };
    expect(susunItem(sumber, bukti, 0, null, now)).toMatchObject([{ nama: "Amortisasi", nilai: 70, periode: "2027-01", kendala: null }]);
    expect(susunItem(sumber, undefined, 0, null, now)).toEqual([]);
  });
});

it("centang bulan belakangan ikut mencentang yang lebih awal, dan sebaliknya", () => {
  const items = [...susunItem(jadwal(), undefined, 0, null, now), ...susunItem(jadwal({ id: B }), undefined, 0, null, now)];
  const dua = ubahPilihan(items, new Set(), `${A}|2027-01`);
  expect([...dua].sort()).toEqual([`${A}|2026-12`, `${A}|2027-01`]);
  expect(ubahPilihan(items, dua, `${A}|2026-12`).size).toBe(0);
});

function db(balas: (nama: string, args: Record<string, string>) => unknown, jadwalRows: unknown[], kunci: string | null = null) {
  const panggilan: string[] = [];
  return { panggilan, klien: {
    from: (t: string) => {
      const data = t === "recurring_journals" ? jadwalRows : [];
      const q: Record<string, unknown> = {
        maybeSingle: async () => ({ data: { closed_until: kunci }, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data, count: data.length, error: null }).then(ok),
      };
      for (const k of ["select", "eq", "in", "order", "range"]) q[k] = () => q;
      return q;
    },
    rpc: async (nama: string, args: Record<string, string>) => {
      panggilan.push(`${nama}:${args.p_recurring_id ?? args.p_schedule_id}:${args.p_periode ?? args.p_period}`);
      return balas(nama, args);
    },
  } };
}

describe("menjalankan pilihan", () => {
  it("urut per bulan, pilihan ganda sekali saja, dan yang sudah ada tidak dihitung baru", async () => {
    const { klien, panggilan } = db((_n, a) => ({ data: [{ entry_id: "e", posted: a.p_periode === "2027-01" }], error: null }), [jadwal()]);
    const hasil = await jalankanTerpilih(klien, [`${A}|2027-01`, `${A}|2026-12`, `${A}|2027-01`]);
    expect(panggilan).toEqual([`post_recurring_journal_period:${A}:2026-12`, `post_recurring_journal_period:${A}:2027-01`]);
    expect(hasil.map((h) => h.status)).toEqual(["sudah", "baru"]);
  });
  it("satu jadwal gagal menghentikan bulan berikutnya di jadwal itu, bukan jadwal lain", async () => {
    const { klien, panggilan } = db((n) => n === "post_recurring_journal_period"
      ? { data: null, error: { code: "P0001", message: "RECURRING_HISTORY: minta keuangan meninjau." } }
      : { data: { entry_id: "e", posted: true }, error: null }, [jadwal(), jadwal({ id: B, is_source_schedule: true })]);
    const hasil = await jalankanTerpilih(klien, [`${A}|2026-12`, `${A}|2027-01`, `${B}|2027-01`]);
    expect(hasil.map((h) => h.status)).toEqual(["gagal", "gagal", "baru"]);
    expect(hasil[0].pesan).toBe("minta keuangan meninjau.");
    expect(panggilan).toHaveLength(2);
  });
  it("koneksi putus ditanyakan sekali lagi", async () => {
    let n = 0;
    const { klien } = db(() => { if (++n === 1) throw new Error("putus"); return { data: [{ entry_id: "e", posted: false }], error: null }; }, [jadwal()]);
    expect((await jalankanTerpilih(klien, [`${A}|2026-12`]))[0].status).toBe("sudah");
  });
  it("menolak pilihan kosong atau rusak", async () => {
    const { klien, panggilan } = db(() => ({}), []);
    await expect(jalankanTerpilih(klien, [])).rejects.toThrow("Pilih minimal satu");
    await expect(jalankanTerpilih(klien, ["x|2026-12"])).rejects.toThrow("tidak valid");
    expect(panggilan).toEqual([]);
  });
});

it("memuat daftar tanpa memposting apa pun", async () => {
  const { klien, panggilan } = db(() => ({ data: 1, error: null }), [jadwal({ max_occurrences: 6 })], "2026-12-31");
  expect((await daftarSiapDijalankan(klien, now)).map((i) => i.kendala)).toEqual(["Periode dikunci", "Menunggu bulan sebelumnya"]);
  expect(panggilan).toEqual([`recurring_completed_occurrences:${A}:undefined`]);
});
