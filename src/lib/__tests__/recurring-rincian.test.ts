import { expect, it } from "vitest";
import { susunRincian, type JurnalRincian } from "../recurring-rincian";

const A = "f7000000-0000-4000-8000-00000000000a", B = "f8000000-0000-4000-8000-00000000000b";
const now = new Date("2027-01-02T05:00:00Z");
const j = (ref: string, x: Partial<JurnalRincian> = {}): JurnalRincian => ({ id: ref, no_jurnal: "JRN-1", tanggal: `${ref.slice(-7)}-01`,
  deskripsi: "Sewa", source_ref: ref, voided_at: null, journal_lines: [{ debit: 100 }, { debit: 0 }], ...x });
const jadwal = { id: A, day_of_month: 1, max_occurrences: 5, last_posted: "2026-11", is_active: true, nilai: 100 };

it("menggabung bulan yang sudah jadi jurnal dan sisa pengulangannya", () => {
  const r = susunRincian(jadwal, [j(`${A}:2026-11`), j(`${A}:2026-10`, { voided_at: "2026-11-02" }), j(`${B}:2026-11`)], [A, B], now);
  expect(r.sudah.map((b) => [b.periode, b.status, b.nilai])).toEqual([["2026-10", "Dibatalkan", 100], ["2026-11", "Tereksekusi", 100]]);
  expect(r.menunggu.map((b) => [b.tanggal, b.status])).toEqual([["2026-12-01", "Siap dijalankan"], ["2027-01-01", "Siap dijalankan"], ["2027-02-01", "Belum Eksekusi"]]);
});
it("tanpa batas hanya menampilkan satu bulan ke depan, selesai tidak menampilkan apa pun", () => {
  expect(susunRincian({ ...jadwal, max_occurrences: null, last_posted: "2027-01" }, [], [A], now).menunggu.map((b) => b.periode)).toEqual(["2027-02"]);
  expect(susunRincian({ ...jadwal, max_occurrences: 1 }, [j(`${A}:2026-11`)], [A], now).menunggu).toEqual([]);
  expect(susunRincian({ ...jadwal, is_active: false }, [], [A], now).menunggu.every((b) => b.status === "Nonaktif")).toBe(true);
});
