// Inti hitung-simpan slip bulanan. Dipakai layar rekap (redirect) dan edit slip (pesan di layar).
import { insentifDokterUntukGaji } from "@/app/(app)/laporan/gaji/insentif-dokter/data";
import { SERVICE_ATTRIBUTION_PENDING } from "@/lib/commission-readiness";
import { insentifTanpaSlip } from "@/lib/insentif-dokter-gaji";
import { ATURAN_GAJI_BELUM_DISIMPAN } from "@/lib/payroll-aturan";
import { akhirBulan, kumpulkanDataGaji, type BarisGaji } from "@/lib/payroll-data";
import type { PayrollConfigTersimpan } from "@/lib/penggajian/config";
import { SUMBER, type BarisRincian, type RincianHitung } from "@/lib/penggajian/susun-slip";

type Klien = Parameters<typeof kumpulkanDataGaji>[0];
/** Kesalahan yang aman ditampilkan ke pengguna. */
export class PesanGaji extends Error {}

// Hitung, Koreksi, edit slip, dan Sahkan memakai sumber yang sama, termasuk insentif dokter periode itu.
export async function kumpulkanGaji(supabase: Klien, periode: string, penyesuaian: Map<string, number>, hanya?: ReadonlySet<string>) {
  let insentif: Awaited<ReturnType<typeof insentifDokterUntukGaji>>;
  try { insentif = await insentifDokterUntukGaji(`${periode}-01`, akhirBulan(periode)); }
  catch (error) {
    console.error("Insentif dokter penggajian gagal dihitung:", error);
    throw new PesanGaji("Insentif dokter belum dapat dihitung. Muat ulang lalu coba lagi.");
  }
  try {
    const baris = hanya ? await kumpulkanDataGaji(supabase, periode, penyesuaian, insentif, hanya) : await kumpulkanDataGaji(supabase, periode, penyesuaian, insentif);
    return { baris, insentifTanpaSlip: insentifTanpaSlip(insentif, new Set(baris.map((b) => b.employeeId))) };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(SERVICE_ATTRIBUTION_PENDING)) throw new PesanGaji(error.message.slice(SERVICE_ATTRIBUTION_PENDING.length).trim());
    if (error instanceof Error && error.message === ATURAN_GAJI_BELUM_DISIMPAN) throw new PesanGaji(error.message);
    throw error;
  }
}

export const jumlahSumber = (baris: readonly BarisRincian[] | undefined, sumber: string) =>
  (baris ?? []).reduce((s, b) => s + (b.source === sumber ? Number(b.amount) : 0), 0);

export function kolomPayroll(periode: string, epoch: number, b: BarisGaji) {
  const r = b.rincian, bpjs = b.rincianHitung?.bpjs;
  return {
    periode, wholesale_source_epoch: epoch, employee_id: b.employeeId,
    gaji_pokok: r.gajiPokok, tunjangan: r.tunjangan,
    potongan: r.potonganTetap + r.potonganTelat + r.potonganBolos + r.cicilanKasbon,
    total: r.total, hari_kerja: r.hariKerja, hari_hadir: r.hariHadir, hari_bolos: r.hariBolos, menit_telat: r.menitTelat,
    jam_lembur: r.jamLembur, upah_lembur: r.upahLembur, potongan_telat: r.potonganTelat, potongan_bolos: r.potonganBolos,
    cicilan_kasbon: r.cicilanKasbon, reimburse: r.reimburse, komisi: r.komisi, component_breakdown: b.componentBreakdown, penyesuaian: r.penyesuaian,
    pph21: jumlahSumber(b.componentBreakdown, SUMBER.pph), bpjs_karyawan: jumlahSumber(b.componentBreakdown, SUMBER.bpjs),
    bpjs_kes_perusahaan: bpjs?.kesehatanPerusahaan ?? 0, bpjs_tk_perusahaan: bpjs?.ketenagakerjaanPerusahaan ?? 0,
    rincian_hitung: b.rincianHitung ?? {}, status: "draft",
  };
}

/** Hitung ulang slip yang SUDAH ada setelah isiannya diubah. `ids` kosong = semua slip periode itu. */
export async function hitungUlang(supabase: Klien, periode: string, ids?: readonly string[]) {
  const { data, error } = await supabase.from("payrolls").select("employee_id, penyesuaian, status").eq("periode", periode);
  if (error) throw new Error(error.message);
  const semua = (data ?? []) as { employee_id: string; penyesuaian: number; status: string }[];
  const rows = ids ? semua.filter((r) => ids.includes(r.employee_id)) : semua;
  if (!rows.length) throw new PesanGaji("Slip belum dibuat. Tekan Generate Payroll dulu");
  if (rows.some((r) => r.status === "final")) throw new PesanGaji("Slip periode ini sudah dibayar dan terkunci");
  const { data: epoch, error: epochError } = await supabase.rpc("get_wholesale_payroll_epoch", { p_periode: periode });
  if (epochError || epoch === null) throw new PesanGaji("Sumber komisi belum dapat diverifikasi. Coba lagi");
  const { baris } = await kumpulkanGaji(supabase, periode, new Map(rows.map((r) => [r.employee_id, Number(r.penyesuaian)])), new Set(rows.map((r) => r.employee_id)));
  if (baris.length !== rows.length) throw new PesanGaji("Ada karyawan di slip ini yang sudah tidak aktif, jadi slipnya tidak bisa dihitung ulang");
  const { error: simpan } = await supabase.from("payrolls").upsert(baris.map((b) => kolomPayroll(periode, Number(epoch), b)), { onConflict: "periode,employee_id" });
  if (simpan) throw new Error(simpan.message);
}

export type SlipSah = {
  employee_id: string; gaji_pokok: number; total: number; cicilan_kasbon: number; reimburse: number; penyesuaian: number; status: string; pph21: number; bpjs_karyawan: number;
  bpjs_kes_perusahaan: number; bpjs_tk_perusahaan: number; dibayar_tunai: number; rincian_hitung: RincianHitung | null; employees: { nama: string } | { nama: string }[] | null;
};
/** Pajak & BPJS yang ditahan = utang, bukan uang yang dibayar ke karyawan. Teks = alasan belum bisa dibukukan. */
export function iuranJurnal(slip: readonly SlipSah[], config: PayrollConfigTersimpan): { akunUtang: string; jumlah: number; beban?: string }[] | string {
  const jml = (f: (s: SlipSah) => number) => slip.reduce((a, s) => a + Number(f(s) ?? 0), 0);
  const pph = jml((s) => s.pph21), kar = jml((s) => s.bpjs_karyawan), kes = jml((s) => s.bpjs_kes_perusahaan), tk = jml((s) => s.bpjs_tk_perusahaan);
  if (pph > 0 && !config.pajak?.akunUtang) return "Akun utang PPh 21 belum dipilih di Atur Slip Gaji, tab Pajak";
  if (kar + kes + tk > 0 && !config.bpjs?.akunUtang) return "Akun utang BPJS belum dipilih di Atur Slip Gaji, tab BPJS";
  return [
    { akunUtang: config.pajak?.akunUtang ?? "", jumlah: pph },
    { akunUtang: config.bpjs?.akunUtang ?? "", jumlah: kar },
    { akunUtang: config.bpjs?.akunUtang ?? "", jumlah: kes, beban: config.bpjs?.akunBebanKesehatan },
    { akunUtang: config.bpjs?.akunUtang ?? "", jumlah: tk, beban: config.bpjs?.akunBebanKetenagakerjaan },
  ].filter((x) => x.jumlah > 0);
}

/** Dicek SEBELUM kasbon/reimburse ditandai terbayar, karena jurnal menolak akun yang tidak ada atau akun induk. */
export async function akunTidakBisaDipakai(supabase: Klien, kode: (string | undefined)[]): Promise<string | null> {
  const perlu = [...new Set(kode.filter((k): k is string => !!k))];
  if (!perlu.length) return null;
  const { data, error } = await supabase.from("coa_accounts").select("code, is_header").in("code", perlu);
  if (error) return "Bagan akun belum dapat diperiksa. Coba lagi";
  const ada = new Set(((data ?? []) as { code: string; is_header: boolean }[]).filter((a) => !a.is_header).map((a) => a.code));
  const hilang = perlu.filter((k) => !ada.has(k));
  return hilang.length ? `Akun ${hilang.join(", ")} tidak ada atau akun induk di bagan akun` : null;
}
