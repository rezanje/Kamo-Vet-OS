// Aksi server "Koreksi tindakan setelah bayar": hanya memanggil RPC atomik dengan isian tervalidasi; galat diterjemahkan ke Indonesia.
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: [] as { name: string; params: Record<string, unknown> }[],
  reply: { data: null as unknown, error: null as { message: string } | null },
  revalidated: [] as string[],
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async (name: string, params: Record<string, unknown>) => { state.rpc.push({ name, params }); return state.reply; } }) }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { state.revalidated.push(p); } }));
import { pratinjauKoreksiTindakan, simpanKoreksiTindakan } from "../actions";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function form(over: Record<string, string> = {}) {
  const f = new FormData();
  const base: Record<string, string> = { invoice_id: U(2), reason: "Salah tindakan, seharusnya Pentacat", request_key: "kunci-1",
    remove: JSON.stringify([{ invoice_item_id: U(3) }, { prescription_item_id: U(4) }]), add: JSON.stringify([{ item_id: U(5), qty: 1, price: 150000, unit: "kali" }]) };
  for (const [k, v] of Object.entries({ ...base, ...over })) f.set(k, v);
  return f;
}
const OK = { status: "OK", state: "A", invoice_id: U(2), invoice_no: "INV-9", total_before: 220000, total_after: 180000, received: 220000, paid_to_invoice: 180000, selisih: -40000, still_due: 0, paid_status: "Lunas", advance: { id: U(8), no_uang_muka: "UMK-1", amount: 40000 } };
beforeEach(() => { state.rpc = []; state.reply = { data: null, error: null }; state.revalidated = []; });

it("simpan: satu RPC atomik dengan baris dibuang + pengganti + kunci; sukses me-revalidate", async () => {
  state.reply = { data: OK, error: null };
  const r = await simpanKoreksiTindakan(form());
  expect(r.ok && r.hasil.invoice_no).toBe("INV-9");
  expect(state.rpc).toEqual([{ name: "clinic_correct_paid_invoice", params: {
    p_invoice_id: U(2), p_remove: [{ invoice_item_id: U(3) }, { prescription_item_id: U(4) }], p_add: [{ item_id: U(5), qty: 1, price: 150000, unit: "kali" }],
    p_reason: "Salah tindakan, seharusnya Pentacat", p_request_key: "kunci-1" } }]);
  expect(state.revalidated.length).toBe(1);
});
it("pratinjau: RPC quote tanpa alasan/kunci; tidak me-revalidate", async () => {
  state.reply = { data: { ...OK, dry: true }, error: null };
  const r = await pratinjauKoreksiTindakan(form({ reason: "", request_key: "" }));
  expect(r.ok).toBe(true);
  expect(state.rpc.map((c) => c.name)).toEqual(["clinic_correct_paid_invoice_quote"]);
  expect(Object.keys(state.rpc[0].params).sort()).toEqual(["p_add", "p_invoice_id", "p_remove"]);
  expect(state.revalidated).toEqual([]);
});
it("paket: asal paket dibawa ke RPC", async () => {
  state.reply = { data: OK, error: null };
  await simpanKoreksiTindakan(form({ add: JSON.stringify([{ item_id: U(5), qty: 2, price: 5000, unit: "pcs", package_item_id: U(6), package_qty: 1 }]) }));
  expect((state.rpc[0].params.p_add as { package_item_id: string }[])[0].package_item_id).toBe(U(6));
});
it("isian tidak valid ditolak di server tanpa memanggil database", async () => {
  const buruk = [
    form({ invoice_id: "x" }), form({ reason: "  ab " }), form({ reason: "x".repeat(501) }), form({ request_key: "" }), form({ request_key: "k".repeat(81) }),
    form({ remove: "[]", add: "[]" }), form({ remove: "bukan json" }), form({ remove: JSON.stringify([{ invoice_item_id: U(3), prescription_item_id: U(4) }]) }),
    form({ remove: JSON.stringify([{ invoice_item_id: "x" }]) }), form({ add: JSON.stringify([{ item_id: U(5), qty: 0, price: 1 }]) }), form({ add: JSON.stringify([{ item_id: U(5), qty: 1, price: -1 }]) }),
    form({ add: JSON.stringify([{ item_id: U(5), qty: 1.5, price: 1 }]) }), form({ add: JSON.stringify([{ item_id: U(5), qty: 1, price: 1, package_item_id: U(6) }]) }),
  ];
  for (const f of buruk) expect((await simpanKoreksiTindakan(f)).ok).toBe(false);
  expect(state.rpc).toEqual([]);
});
it("penolakan database diterjemahkan ke Indonesia dan tidak ada revalidate", async () => {
  state.reply = { data: null, error: { message: "KOREKSI_DISKON: Tagihan memakai diskon, promo, voucher atau pajak." } };
  const r = await simpanKoreksiTindakan(form());
  expect(!r.ok && r.pesan).toBe("Tagihan memakai diskon, promo, voucher atau pajak.");
  state.reply = { data: null, error: { message: "SHIFT_BELUM_DIBUKA: buka shift klinik Anda dulu" } };
  expect((await simpanKoreksiTindakan(form()) as { pesan: string }).pesan).toMatch(/Buka shift klinik/);
  expect(state.revalidated).toEqual([]);
});
it("jawaban yang tidak sesuai (status lain / tagihan lain / kosong) tidak dianggap sukses", async () => {
  state.reply = { data: { ...OK, status: "X" }, error: null }; expect((await simpanKoreksiTindakan(form())).ok).toBe(false);
  state.reply = { data: { ...OK, invoice_id: U(9) }, error: null }; expect((await simpanKoreksiTindakan(form())).ok).toBe(false);
  state.reply = { data: null, error: null }; expect((await simpanKoreksiTindakan(form())).ok).toBe(false);
  expect(state.revalidated).toEqual([]);
});
