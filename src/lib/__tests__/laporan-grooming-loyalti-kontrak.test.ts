// Kontrak RPC loyalti_grooming_laporan <-> halaman Laporan Grooming Loyalti.
// Akar masalah 11 Des 2026: halaman membaca kunci (gratis, nilai_gratis, gratis_rinci) yang tidak pernah dikembalikan RPC, sehingga voucher yang
// ditebus tampil 0. Tes ini membaca TEKS migrasi (definisi terakhir fungsi) dan membandingkan kunci JSON-nya dengan kunci yang dibaca halaman
// (src/lib/laporan-grooming-loyalti.ts): ganti nama / tambah / hapus kunci di SQL tanpa menyesuaikan halaman = CI merah.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KUNCI_RPC_LAPORAN, bacaLaporan } from "@/lib/laporan-grooming-loyalti";

const MIG = join(process.cwd(), "supabase/migrations");

/** Definisi TERAKHIR (urutan nama berkas = urutan terpasang) dari fungsi laporan; berhenti di `end $$;` pertama. */
function ambilFungsi(): { berkas: string; badan: string } {
  let hasil: { berkas: string; badan: string } | null = null;
  for (const f of readdirSync(MIG).filter((n) => n.endsWith(".sql")).sort()) {
    const t = readFileSync(join(MIG, f), "utf8");
    const re = /create\s+(?:or\s+replace\s+)?function\s+public\.loyalti_grooming_laporan\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const dari = m.index; const akhir = t.indexOf("end $$;", dari);
      expect(akhir, `${f}: akhir fungsi`).toBeGreaterThan(dari);
      hasil = { berkas: f, badan: t.slice(dari, akhir) };
    }
  }
  expect(hasil, "definisi fungsi loyalti_grooming_laporan ada di migrasi").not.toBeNull();
  return hasil!;
}

/** Pisahkan daftar menurut koma tingkat-atas (abaikan koma di dalam kurung dan tanda kutip). */
function pisahAtas(s: string): string[] {
  const out: string[] = []; let d = 0, q = false, cur = "";
  for (const c of s) {
    if (c === "'") q = !q;
    if (!q && c === "(") d++;
    if (!q && c === ")") d--;
    if (!q && d === 0 && c === ",") { out.push(cur.trim()); cur = ""; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** Nama kolom hasil satu butir select: `... as alias` (terakhir) atau nama kolom di ujung `x.kolom`. */
function namaButir(b: string): string {
  const a = b.match(/\bas\s+([a-z_][a-z0-9_]*)\s*$/i); if (a) return a[1];
  const k = b.match(/(?:^|\.)([a-z_][a-z0-9_]*)\s*$/i); if (k) return k[1];
  throw new Error("tidak bisa menamai butir select: " + b.slice(0, 80));
}
/** Isi kurung pembuka yang cocok untuk `jsonb_build_object(` mulai dari posisi i. */
function isiKurung(t: string, i: number): string {
  const mulai = t.indexOf("(", i); let d = 0, q = false;
  for (let j = mulai; j < t.length; j++) {
    const c = t[j];
    if (c === "'") q = !q;
    if (q) continue;
    if (c === "(") d++;
    if (c === ")") { d--; if (d === 0) return t.slice(mulai + 1, j); }
  }
  throw new Error("kurung tidak seimbang");
}
const kunciObjek = (isi: string) => pisahAtas(isi).filter((_, i) => i % 2 === 0).map((k) => k.replace(/^'|'$/g, ""));

function kunciSql() {
  const { badan } = ambilFungsi();
  const ret = badan.indexOf("return jsonb_build_object(");
  expect(ret, "return jsonb_build_object").toBeGreaterThan(0);
  const atas = kunciObjek(isiKurung(badan, ret));
  // per_bulan: select-list dari `select to_char(e.tanggal ...` sampai `from public.loyalti_grooming_event e left join`
  const pb0 = badan.indexOf("select to_char(e.tanggal"); const pb1 = badan.indexOf("from public.loyalti_grooming_event e left join", pb0);
  expect(pb0).toBeGreaterThan(0); expect(pb1).toBeGreaterThan(pb0);
  const perBulan = pisahAtas(badan.slice(pb0 + "select".length, pb1)).map(namaButir);
  // voucher_rinci: select-list dari `select lv.kode,` sampai `from public.loyalti_grooming_voucher lv left join`
  const vr0 = badan.indexOf("select lv.kode,"); const vr1 = badan.indexOf("from public.loyalti_grooming_voucher lv left join", vr0);
  expect(vr0).toBeGreaterThan(0); expect(vr1).toBeGreaterThan(vr0);
  const voucherRinci = pisahAtas(badan.slice(vr0 + "select".length, vr1)).map(namaButir);
  // anomali: jsonb_build_object kedua (`select jsonb_build_object(` ... `) into v_anom`)
  const an = badan.indexOf("select jsonb_build_object("); expect(an).toBeGreaterThan(0);
  const anomali = kunciObjek(isiKurung(badan, an));
  return { atas, perBulan, voucherRinci, anomali };
}
const urut = (a: readonly string[]) => [...a].sort();

describe("kontrak RPC loyalti_grooming_laporan <-> halaman", () => {
  it("penguraian teks migrasi menemukan bentuk yang diharapkan (pengaman agar tes ini tidak kosong)", () => {
    const k = kunciSql();
    expect(k.atas.length).toBeGreaterThanOrEqual(5); expect(k.perBulan.length).toBeGreaterThanOrEqual(8); expect(k.voucherRinci.length).toBeGreaterThanOrEqual(11); expect(k.anomali.length).toBeGreaterThanOrEqual(2);
    expect(k.perBulan).toContain("voucher_ditebus"); expect(k.perBulan).toContain("nilai_ditebus");
  });
  it("kunci tingkat atas jawaban RPC = kunci yang dibaca halaman", () => { expect(urut(KUNCI_RPC_LAPORAN.atas)).toEqual(urut(kunciSql().atas)); });
  it("kunci tiap baris per_bulan = kunci yang dibaca halaman", () => { expect(urut(KUNCI_RPC_LAPORAN.perBulan)).toEqual(urut(kunciSql().perBulan)); });
  it("kunci tiap baris voucher_rinci = kunci yang dibaca halaman", () => { expect(urut(KUNCI_RPC_LAPORAN.voucherRinci)).toEqual(urut(kunciSql().voucherRinci)); });
  it("kunci anomali = kunci yang dibaca halaman", () => { expect(urut(KUNCI_RPC_LAPORAN.anomali)).toEqual(urut(kunciSql().anomali)); });

  it("bacaLaporan benar-benar memakai kunci itu: jawaban yang dibangun HANYA dari kunci SQL terbaca utuh (bukan 0)", () => {
    const k = kunciSql();
    const isi = (kunci: string[], angka: Record<string, unknown>) => Object.fromEntries(kunci.map((x) => [x, x in angka ? angka[x] : x === "status" ? "ditebus" : "x"]));
    const data = {
      ...isi(k.atas.filter((x) => x === "aktif" || x === "belum_tercatat"), { aktif: true, belum_tercatat: 4 }),
      per_bulan: [isi(k.perBulan, { hitungan: 7, voucher_ditebus: 2, nilai_ditebus: 180000, promo_dikecualikan: 1, periode_tidak_dihitung: 3, voucher_terbit: 9, bulan: "2026-12", cabang: "C" })],
      voucher_rinci: [isi(k.voucherRinci, { nilai: 300000, nilai_ditebus: 90000, ditebus_tanggal: "2026-12-10", anomali_stempel_batal: false })],
      anomali: isi(k.anomali, { kode_tanpa_tebus: 5, stempel_pendukung_batal: 6 }),
    };
    const l = bacaLaporan(data)!;
    expect(l.perBulan).toHaveLength(1);
    expect(l.perBulan[0]).toMatchObject({ hitungan: 7, gratis: 2, nilaiGratis: 180000, promoDikecualikan: 1, periodeTidakDihitung: 3, voucherTerbit: 9 });
    expect(l.voucher[0]).toMatchObject({ nilai: 300000, nilaiDitebus: 90000, status: "ditebus", ditebusTanggal: "2026-12-10" });
    expect(l.anomali).toEqual({ kodeTanpaTebus: 5, stempelPendukungBatal: 6 });
    expect(l.belumTercatat).toBe(4); expect(l.aktif).toBe(true);
  });

  it("kunci lama yang salah tidak lagi dibaca halaman", () => {
    const src = readFileSync(join(process.cwd(), "src/app/(app)/crm/grooming-loyalti/laporan/page.tsx"), "utf8") + readFileSync(join(process.cwd(), "src/lib/laporan-grooming-loyalti.ts"), "utf8");
    for (const lama of ["gratis_rinci", "nilai_gratis", "tidak_sah"]) expect(src, lama).not.toContain(lama);
  });
});
