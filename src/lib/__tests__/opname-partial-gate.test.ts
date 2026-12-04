import { expect, it } from "vitest";
import { KODE_PARTIAL_LAPORAN, PESAN_PARTIAL_SIMPAN, PESAN_PARTIAL_TOMBOL, pagarPartialAktif, pesanPagarPartial } from "@/lib/opname-partial-gate";

const db = (answer: () => unknown) => ({ rpc: async () => answer() }) as never;

it("keeps the official sentences exactly as the owner approved them", () => {
  expect(PESAN_PARTIAL_SIMPAN).toBe("SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.");
  expect(PESAN_PARTIAL_TOMBOL).toBe("SO partial hanya laporan, belum bisa disimpan sebagai penyesuaian. Fitur laporan sedang disiapkan.");
  expect(KODE_PARTIAL_LAPORAN).toBe("OPNAME_PARTIAL_LAPORAN");
});

it("strips the database code and returns the sentence; any other message is left alone", () => {
  expect(pesanPagarPartial(`OPNAME_PARTIAL_LAPORAN: ${PESAN_PARTIAL_SIMPAN}`)).toBe(PESAN_PARTIAL_SIMPAN);
  expect(pesanPagarPartial("OPNAME_PARTIAL_LAPORAN:")).toBe(PESAN_PARTIAL_SIMPAN);
  expect(pesanPagarPartial("Opname tidak terbuka. Periksa hasil asal atau pembatalan asal.")).toBeNull();
  expect(pesanPagarPartial("Pesan lain OPNAME_PARTIAL_LAPORAN: di tengah")).toBeNull();
  expect(pesanPagarPartial(null)).toBeNull();
  expect(pesanPagarPartial(undefined)).toBeNull();
});

it("treats the fence as ON unless the database explicitly answers false", async () => {
  expect(await pagarPartialAktif(db(() => ({ data: true, error: null })))).toBe(true);
  expect(await pagarPartialAktif(db(() => ({ data: false, error: null })))).toBe(false);
});

it("fails closed (fence assumed ON) when the read fails, the function is missing, the answer is not a boolean, or the call throws", async () => {
  expect(await pagarPartialAktif(db(() => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.opname_partial_gate_aktif" } })))).toBe(true);
  expect(await pagarPartialAktif(db(() => ({ data: false, error: { code: "42501", message: "denied" } })))).toBe(true);
  expect(await pagarPartialAktif(db(() => ({ data: null, error: null })))).toBe(true);
  expect(await pagarPartialAktif(db(() => ({ data: "false", error: null })))).toBe(true);
  expect(await pagarPartialAktif(db(() => ({ data: { result_id: "x" }, error: null })))).toBe(true);
  expect(await pagarPartialAktif(db(() => { throw new Error("network"); }))).toBe(true);
  expect(await pagarPartialAktif({} as never)).toBe(true);
});
