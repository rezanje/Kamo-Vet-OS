// Pemeriksaan sebelum slip dibayar. Membayar tidak menghitung ulang gaji: angkanya sudah tersimpan di slip.
// Yang dibaca ulang hanya sumber yang ikut ditandai lunas (kasbon, reimburse) dan yang bisa membuat PPh 21 salah.
// Karena itu pembayar (OWNER maupun FINANCE) tidak perlu hak baca penjualan/komisi semua cabang.
import { cicilanPerAkun, cicilanSemuaKasbon, cicilanTertutupGaji } from "@/lib/kasbon";
import { readCompleteList } from "@/lib/checked-list";
import { hitungPph, type StatusPtkp } from "./pajak";
import type { RincianHitung } from "./susun-slip";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Klien = any;
export type SlipSumber = { employee_id: string; total: number; cicilan_kasbon: number; reimburse: number; pph21: number; rincian_hitung: RincianHitung | null };
type Kasbon = { id: string; employee_id: string; jumlah: number; tenor_bulan: number; akun_piutang: string | null; cash_advance_installments: { jumlah: number }[] | null };
type Reimburse = { id: string; employee_id: string; jumlah: number };
type Profil = { id: string; ptkp: StatusPtkp | null; wp_luar_negeri: boolean; tgl_berhenti: string | null };
export type Sumber = { kasbon: Kasbon[]; reimburse: Reimburse[]; profil: Profil[]; slipLain: { employee_id: string; bruto_pajak: number }[] };

async function baca<T extends { id: string }>(ids: string[], label: string, query: (batch: string[]) => Klien): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 100)
    rows.push(...await readCompleteList<T>((a, b) => query(ids.slice(i, i + 100)).order("id").range(a, b), label, { maxRows: null }));
  return rows;
}

export async function bacaSumberBayar(s: Klien, periode: string, ids: string[], pajakAktif: boolean): Promise<Sumber> {
  const [kasbon, reimburse, profil, slipLain] = await Promise.all([
    baca<Kasbon>(ids, "Kasbon pembayaran gaji", (b) => s.from("cash_advances").select("id, employee_id, jumlah, tenor_bulan, akun_piutang, cash_advance_installments(jumlah)", { count: "exact" }).in("employee_id", b).eq("status", "Disetujui")),
    baca<Reimburse>(ids, "Reimburse pembayaran gaji", (b) => s.from("reimbursements").select("id, employee_id, jumlah", { count: "exact" }).in("employee_id", b).eq("status", "Disetujui").is("paid_periode", null)),
    pajakAktif ? baca<Profil & { employee_id: string }>(ids, "Data pajak karyawan", (b) => s.from("employee_payroll_profiles").select("id:employee_id, employee_id, ptkp, wp_luar_negeri, tgl_berhenti", { count: "exact" }).in("employee_id", b)) : [],
    pajakAktif ? baca<{ id: string; employee_id: string; bruto_pajak: number }>(ids, "Slip tidak tetap", (b) => s.from("payroll_run_slips").select("id, employee_id, bruto_pajak, payroll_runs!inner(periode)", { count: "exact" }).in("employee_id", b).eq("payroll_runs.periode", periode)) : [],
  ]);
  return { kasbon, reimburse, profil, slipLain };
}

const jumlah = (rows: readonly { jumlah: number }[]) => rows.reduce((a, r) => a + Number(r.jumlah), 0);

/** Cocokkan sumber terbaru dengan angka di slip. `*Berubah` berisi employee_id yang harus dihitung ulang dulu. */
export function cocokkanSumber(slip: readonly SlipSumber[], sumber: Sumber, periode: string, akhirPeriode: string, pajakAktif: boolean) {
  const kasbon: { id: string; jumlah: number }[] = [], reimburse: string[] = [], sumberBerubah: string[] = [], pajakBerubah: string[] = [];
  for (const s of slip) {
    const milik = <T extends { employee_id: string }>(rows: readonly T[]) => rows.filter((r) => r.employee_id === s.employee_id);
    const rencana = cicilanSemuaKasbon(milik(sumber.kasbon).map((k) => ({ id: k.id, jumlah: Number(k.jumlah), tenor: k.tenor_bulan, sudahDibayar: jumlah(k.cash_advance_installments ?? []) })));
    // Gaji bersih Rp 0 = cicilannya mentok di gaji; pembagiannya diulang persis seperti saat slip dihitung.
    const cicilan = Number(s.total) > 0 ? rencana : cicilanTertutupGaji(rencana, Number(s.cicilan_kasbon));
    const reim = milik(sumber.reimburse);
    if (jumlah(cicilan) !== Number(s.cicilan_kasbon) || jumlah(reim) !== Number(s.reimburse)) sumberBerubah.push(s.employee_id);
    kasbon.push(...cicilan.map((c) => ({ id: c.id!, jumlah: c.jumlah })));
    reimburse.push(...reim.map((r) => r.id));

    // PPh ikut status pajak karyawan dan THR/bonus bulan yang sama.
    const pph = s.rincian_hitung?.pph;
    if (!pajakAktif || !pph) { if (pajakAktif || Number(s.pph21) !== 0) pajakBerubah.push(s.employee_id); continue; }
    if (Number(s.pph21) !== pph.nilai) continue; // nominalnya diisi manual oleh HR
    const p = sumber.profil.find((x) => x.id === s.employee_id), lain = milik(sumber.slipLain).reduce((a, x) => a + Number(x.bruto_pajak), 0);
    const kini = hitungPph({ bruto: pph.bruto - pph.slipLain + lain, ptkp: p?.ptkp ?? null, luarNegeri: p?.wp_luar_negeri ?? false,
      masaTerakhir: periode.endsWith("-12") || (!!p?.tgl_berhenti && p.tgl_berhenti <= (s.rincian_hitung?.slip?.akhir ?? akhirPeriode)) });
    if (kini.nilai !== pph.nilai) pajakBerubah.push(s.employee_id);
  }
  // Tiap potongan mengurangi akun tempat utangnya dulu dicatat.
  const akunDari = new Map(sumber.kasbon.map((k) => [k.id, k.akun_piutang]));
  const piutang = cicilanPerAkun(kasbon.map((k) => ({ akun: akunDari.get(k.id), jumlah: k.jumlah })));
  return { kasbon, piutang, reimburse, sumberBerubah, pajakBerubah };
}
