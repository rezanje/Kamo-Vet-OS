import { describe, expect, it } from "vitest";
import { bacaSaringanTransfer, saringTransfer } from "../transfer-filter";

const A = "11111111-1111-4111-8111-111111111111";
class Rekam {
  log: string[] = [];
  eq(k: string, v: string) { this.log.push(`eq ${k} ${v}`); return this; }
  gte(k: string, v: string) { this.log.push(`gte ${k} ${v}`); return this; }
  lte(k: string, v: string) { this.log.push(`lte ${k} ${v}`); return this; }
  or(v: string) { this.log.push(`or ${v}`); return this; }
}
const jalan = (sp: Record<string, string>) => saringTransfer(new Rekam(), bacaSaringanTransfer(sp)).log;

describe("saringan transfer kas", () => {
  it("tanpa isian tidak menyaring apa pun", () => expect(jalan({ cari: "  " })).toEqual([]));

  it("tanggal, sumber kas (rekening asal), dan cabang asal/tujuan digabung", () => {
    expect(jalan({ dari: "2026-12-01", sampai: "2026-12-31", kas: A, cabang: A })).toEqual([
      "gte tanggal 2026-12-01", "lte tanggal 2026-12-31", `eq from_account_id ${A}`,
      `or branch_id.eq.${A},to_branch_id.eq.${A}`,
    ]);
  });

  it("nilai tidak sah dibuang, tidak diteruskan ke database", () => {
    expect(jalan({ dari: "2026-02-31", sampai: "kemarin", kas: "x", cabang: "id.eq.1),or(" })).toEqual([]);
  });

  it("teks cari dikutip sehingga koma, kurung, persen, dan kutip tetap teks biasa", () => {
    expect(jalan({ cari: 'a,b) 50% "x"' })).toEqual([
      String.raw`or no_transfer.ilike."%a,b) 50\\% \"x\"%",keterangan.ilike."%a,b) 50\\% \"x\"%"`,
    ]);
  });
});
