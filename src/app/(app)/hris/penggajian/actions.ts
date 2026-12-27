"use server";

import { transactionDraftAck, assertDraftJournal } from "@/lib/transaction-draft-ack";
import { redirect } from "next/navigation";
import { assertPayrollOwner } from "@/lib/master-guard";
import { postJournal } from "@/lib/posting";
import { kodeAkunBayar } from "@/lib/kas-akun";
import { AKUN_PIUTANG_KARYAWAN } from "@/lib/kasbon";
import { jurnalPenggajian, pecahKas } from "@/lib/payroll";
import { akhirBulan } from "@/lib/payroll-data";
import { cekPeriode, jurnalTersimpan } from "@/lib/jurnal-guard";
import { bacaPayrollConfig } from "@/lib/penggajian/config";
import { tanggalSah } from "@/lib/penggajian/tanggal";
import { gajiPokokKosong, SUMBER } from "@/lib/penggajian/susun-slip";
import { satu } from "./data";
import { akunTidakBisaDipakai, iuranJurnal, jumlahSumber, kolomPayroll, kumpulkanGaji, PesanGaji, type SlipSah } from "./hitung";

// Layar asal ditentukan form: dashboard slip atau rekap (layar lama Hitung/Koreksi/Sahkan).
const kembali = (periode: string, formData: FormData) =>
  `/hris/penggajian${formData.get("layar") === "dashboard" ? "" : "/rekap"}?periode=${periode}`;

async function kumpulkan(supabase: Parameters<typeof kumpulkanGaji>[0], periode: string, penyesuaian: Map<string, number>, gagal: (msg: string) => never, hanya?: ReadonlySet<string>) {
  try { return await kumpulkanGaji(supabase, periode, penyesuaian, hanya); }
  catch (error) { if (error instanceof PesanGaji) return gagal(error.message); throw error; }
}

function periodeDari(formData: FormData): string {
  const p = String(formData.get("periode") ?? "").trim();
  if (!/^\d{4}-\d{2}$/.test(p)) redirect(`/hris/penggajian?error=${encodeURIComponent("Periode tidak valid")}`);
  return p;
}

// Hitung ulang seluruh karyawan untuk satu periode. Koreksi manual yang sudah
// diketik dipertahankan supaya tidak hilang saat tombol Hitung ditekan lagi.
export async function hitungPenggajian(formData: FormData) {
  const periode = periodeDari(formData);
  const gagal: (msg: string) => never = (msg) => redirect(`${kembali(periode, formData)}&error=${encodeURIComponent(msg)}`);
  const supabase = await assertPayrollOwner(kembali(periode, formData));

  const { data: lama, error:readError } = await supabase
    .from("payrolls").select("employee_id, penyesuaian, status").eq("periode", periode);
  if(readError) throw new Error(readError.message);
  const rows = (lama ?? []) as { employee_id: string; penyesuaian: number; status: string }[];
  // Slip yang sudah dibayar tidak disentuh; sisanya tetap bisa dihitung ulang.
  const dibayar = new Set(rows.filter((r) => r.status === "final").map((r) => r.employee_id));

  const penyesuaian = new Map(rows.map((r) => [r.employee_id, Number(r.penyesuaian)]));
  // Fence reseller commission reads against a simultaneous B2B invoice correction.
  const { data: wholesaleEpoch, error: epochError } = await supabase.rpc("get_wholesale_payroll_epoch", { p_periode: periode });
  if (epochError || wholesaleEpoch === null) gagal(epochError?.message ?? "Sumber komisi belum dapat diverifikasi");
  const { baris: semua, insentifTanpaSlip: tanpaSlip } = await kumpulkan(supabase, periode, penyesuaian, gagal);
  const baris = semua.filter((b) => !dibayar.has(b.employeeId));
  if (baris.length === 0) gagal(dibayar.size ? "Semua slip periode ini sudah dibayar" : "Tidak ada karyawan aktif");

  const { error } = await supabase.from("payrolls").upsert(
    baris.map((b) => kolomPayroll(periode, Number(wholesaleEpoch), b)),
    { onConflict: "periode,employee_id" },
  );
  if (error) gagal(error.message);

  // Insentif dokter milik karyawan yang tidak Aktif tidak masuk slip mana pun: tampilkan supaya dibayar manual/diputuskan.
  const rpTeks = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
  const daftar = (rows: { nama: string; nilai: number }[]) => rows.map((r) => `${r.nama} (${rpTeks(r.nilai)})`).join(", ");
  const param = (key: string, teks: string) => (teks ? `&${key}=${encodeURIComponent(teks)}` : "");
  const peringatan = daftar(tanpaSlip.map((i) => ({ nama: i.nama, nilai: i.total })));
  const komisiDilewati = daftar(baris.filter((b) => b.komisiDilewati !== 0).map((b) => ({ nama: b.nama, nilai: b.komisiDilewati })));
  const insentifMinus = daftar(baris.filter((b) => b.insentifMinus !== 0).map((b) => ({ nama: b.nama, nilai: b.insentifMinus })));
  redirect(`${kembali(periode, formData)}&success=hitung${param("insentif_tanpa_slip", peringatan)}${param("komisi_dokter_dilewati", komisiDilewati)}${param("insentif_minus", insentifMinus)}`);
}

// Koreksi manual per karyawan. Hasil hitungan otomatis tidak ditimpa — koreksi
// disimpan terpisah lalu ikut dihitung ulang.
export async function simpanKoreksi(formData: FormData) {
  const periode = periodeDari(formData);
  const gagal: (msg: string) => never = (msg) => redirect(`${kembali(periode, formData)}&error=${encodeURIComponent(msg)}`);
  const supabase = await assertPayrollOwner(kembali(periode, formData));

  const { data: lama, error:readError } = await supabase
    .from("payrolls").select("employee_id, status").eq("periode", periode);
  if(readError) throw new Error(readError.message);
  const semua = (lama ?? []) as { employee_id: string; status: string }[], rows = semua.filter((r) => r.status !== "final");
  if (semua.length === 0) gagal("Hitung dulu penggajian periode ini");
  if (rows.length === 0) gagal("Semua slip periode ini sudah dibayar");

  const penyesuaian = new Map<string, number>();
  for (const r of rows) {
    const v = Number(formData.get(`adj_${r.employee_id}`));
    penyesuaian.set(r.employee_id, Number.isFinite(v) ? v : 0);
  }

  // Seluruh kolom slip disimpan ulang, bukan totalnya saja: pajak dan pembulatan ikut berubah bersama koreksi.
  const { data: epoch, error: epochError } = await supabase.rpc("get_wholesale_payroll_epoch", { p_periode: periode });
  if (epochError || epoch === null) gagal(epochError?.message ?? "Sumber komisi belum dapat diverifikasi");
  const { baris } = await kumpulkan(supabase, periode, penyesuaian, gagal);
  const { error } = await supabase.from("payrolls").upsert(
    baris.filter((b) => penyesuaian.has(b.employeeId)).map((b) => ({
      ...kolomPayroll(periode, Number(epoch), b),
      catatan: String(formData.get(`note_${b.employeeId}`) ?? "").trim() || null,
    })), { onConflict: "periode,employee_id" });
  if (error) throw new Error(error.message);

  redirect(`${kembali(periode, formData)}&success=koreksi${transactionDraftAck(formData)}`);
}

// Bayar slip terpilih (per karyawan, per kelompok, atau semua): kasbon, reimburse, jurnal, dan kunci slip dalam satu transaksi database.
export async function sahkanPenggajian(formData: FormData) {
  const periode = periodeDari(formData);
  const gagal: (msg: string) => never = (msg) => redirect(`${kembali(periode, formData)}&error=${encodeURIComponent(msg)}`);
  const supabase = await assertPayrollOwner(kembali(periode, formData));

  const tanggal = akhirBulan(periode);
  const pesanPeriode = await cekPeriode(supabase, tanggal);
  if (pesanPeriode) gagal(pesanPeriode);

  const dipilih = new Set(String(formData.get("karyawan") ?? "").split(",").filter(Boolean));
  if (!dipilih.size) gagal("Pilih minimal satu karyawan yang dibayar");

  const { data: slipData, error:slipError } = await supabase
    .from("payrolls").select("employee_id, gaji_pokok, total, cicilan_kasbon, reimburse, penyesuaian, status, pph21, bpjs_karyawan, bpjs_kes_perusahaan, bpjs_tk_perusahaan, dibayar_tunai, rincian_hitung, employees(nama)").eq("periode", periode);
  if(slipError) throw new Error(slipError.message);
  const semua = (slipData ?? []) as unknown as SlipSah[], slip = semua.filter((s) => dipilih.has(s.employee_id));
  if (slip.length !== dipilih.size) gagal("Ada karyawan yang slipnya tidak ditemukan. Muat ulang lalu pilih lagi");
  if (slip.some((s) => s.status === "final")) gagal("Ada slip yang sudah dibayar. Muat ulang lalu pilih lagi");

  const namaDari = (s: SlipSah) => (Array.isArray(s.employees) ? s.employees[0] : s.employees)?.nama ?? "Karyawan";
  const tertahan = slip.flatMap((s) => (s.rincian_hitung?.peringatan ?? []).filter((p) => p.blokir).map((p) => `${namaDari(s)}: ${p.teks}`));
  if (tertahan.length) gagal(`Slip belum bisa dibayar. ${tertahan.slice(0, 5).join("; ")}${tertahan.length > 5 ? `; dan ${tertahan.length - 5} lainnya` : ""}`);

  const gajiKosong = slip.filter((s) => gajiPokokKosong(s.gaji_pokok));
  if (gajiKosong.length && formData.get("setuju_gaji_kosong") !== "1") gagal(`${gajiKosong.length} karyawan gaji pokoknya masih Rp 0 (${gajiKosong.slice(0, 5).map(namaDari).join(", ")}${gajiKosong.length > 5 ? ", dan lainnya" : ""}). Isi dulu, atau centang persetujuannya sebelum membayar`);

  // Sumber kasbon & reimburse dibaca ulang supaya id-nya pasti yang berlaku sekarang.
  const { baris } = await kumpulkan(supabase, periode, new Map(slip.map((s) => [s.employee_id, Number(s.penyesuaian)])), gagal, dipilih);
  const perKaryawan = new Map(baris.map((b) => [b.employeeId, b]));
  // PPh ikut THR/bonus bulan yang sama; bila berubah setelah dihitung, pajak yang dipotong akan salah.
  const pajakBerubah = slip.filter((s) => { const b = perKaryawan.get(s.employee_id); return b && jumlahSumber(b.componentBreakdown, SUMBER.pph) !== Number(s.pph21); });
  if (pajakBerubah.length) gagal(`PPh 21 ${pajakBerubah.slice(0, 5).map(namaDari).join(", ")} berubah sejak terakhir dihitung. Hitung ulang dulu, lalu periksa lagi`);

  const config = await bacaPayrollConfig(supabase);
  const iuran = iuranJurnal(slip, config);
  if (typeof iuran === "string") return gagal(iuran);

  const totalNetto = slip.reduce((a, s) => a + Number(s.total), 0);
  const totalCicilan = slip.reduce((a, s) => a + Number(s.cicilan_kasbon), 0);
  if (totalNetto <= 0 && totalCicilan <= 0) gagal("Tidak ada nilai gaji untuk dibukukan");

  const accountId = String(formData.get("account_id") ?? "").trim() || null;
  const kasCode = await kodeAkunBayar(supabase, "Transfer", null, accountId);
  const akunHilang = await akunTidakBisaDipakai(supabase, iuran.flatMap((x) => [x.akunUtang, x.beban]));
  if (akunHilang) gagal(akunHilang);
  // Pecah slip: bagian tunai keluar dari kas, sisanya dari rekening transfer.
  const totalTunai = slip.reduce((a, s) => a + Math.min(Number(s.dibayar_tunai), Number(s.total)), 0);
  const tunaiCode = totalTunai > 0 ? await kodeAkunBayar(supabase, "Tunai", null, String(formData.get("tunai_account_id") ?? "").trim() || null) : kasCode;
  const lines = pecahKas(jurnalPenggajian(kasCode, AKUN_PIUTANG_KARYAWAN, totalNetto, totalCicilan, iuran), kasCode, tunaiCode, totalTunai);

  // Cicilan & reimburse yang ditulis harus sama dengan yang tercetak di slip; bila sumbernya berubah, slip dihitung ulang dulu.
  const jumlahkan = (rows: { jumlah: number }[]) => rows.reduce((a, r) => a + Number(r.jumlah), 0);
  const kasbon = slip.flatMap((s) => (perKaryawan.get(s.employee_id)?.cicilanKasbon ?? []).filter((c) => c.id && c.jumlah > 0));
  const berubah = slip.filter((s) => { const b = perKaryawan.get(s.employee_id); return jumlahkan(b?.cicilanKasbon ?? []) !== Number(s.cicilan_kasbon) || (b?.rincian.reimburse ?? 0) !== Number(s.reimburse); });
  if (berubah.length) gagal(`Kasbon atau reimburse ${berubah.slice(0, 5).map(namaDari).join(", ")} berubah sejak terakhir dihitung. Generate ulang dulu, lalu periksa lagi`);

  // Dibayar sekaligus = satu jurnal per periode seperti dulu. Bertahap = satu jurnal per pembayaran.
  const sekaligus = slip.length === semua.length, ref = sekaligus ? periode : `${periode}:${crypto.randomUUID()}`;
  const { data: jumlah, error } = await supabase.rpc("bayar_slip_gaji", {
    p_periode: periode, p_ref: ref, p_tanggal: tanggal, p_deskripsi: sekaligus ? `Penggajian ${periode}` : `Penggajian ${periode} (${slip.length} karyawan)`,
    p_slip: slip.map((s) => ({ employee_id: s.employee_id, total: s.total, cicilan_kasbon: s.cicilan_kasbon, reimburse: s.reimburse, pph21: s.pph21, bpjs_karyawan: s.bpjs_karyawan, dibayar_tunai: s.dibayar_tunai })),
    p_kasbon: kasbon.map((c) => ({ id: c.id, jumlah: c.jumlah })), p_reimburse: slip.flatMap((s) => (Number(s.reimburse) > 0 ? perKaryawan.get(s.employee_id)?.reimburseIds ?? [] : [])), p_lines: lines,
  });
  if (error) {
    const pesan = /PAYROLL_[A-Z]+: ([^\n]+)/.exec(error.message)?.[1];
    if (pesan) gagal(pesan[0].toUpperCase() + pesan.slice(1));
    throw new Error(error.message);
  }
  if (jumlah !== slip.length) throw new Error("Pembayaran slip belum terkonfirmasi lengkap");
  redirect(`${kembali(periode, formData)}&success=sah&jumlah=${slip.length}${transactionDraftAck(formData)}`);
}

const AKUN_BEBAN_KHUSUS = { thr: "710002", tunjangan_cuti: "710001", lain: "710003" } as const;

// Bayar satu slip tidak tetap (THR/bonus/tunjangan cuti): jurnal dulu, baru dikunci.
export async function sahkanKhusus(formData: FormData) {
  const id = String(formData.get("run_id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect(`/hris/penggajian?error=${encodeURIComponent("Slip tidak valid")}`);
  const back = `/hris/penggajian/khusus/${id}`;
  const gagal: (msg: string) => never = (msg) => redirect(`${back}?error=${encodeURIComponent(msg)}`);
  const supabase = await assertPayrollOwner(back);
  const tanggal = String(formData.get("tanggal") ?? "");
  if (!tanggalSah(tanggal)) gagal("Tanggal bayar wajib diisi");
  const pesanPeriode = await cekPeriode(supabase, tanggal);
  if (pesanPeriode) gagal(pesanPeriode);

  const { data: run, error } = await supabase.from("payroll_runs")
    .select("nama, awal, akhir, status, payslip_templates(isi_otomatis), payroll_run_slips(total, dibayar_tunai)").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!run) return gagal("Slip tidak ditemukan");
  if (run.status === "final") gagal("Slip ini sudah dibayar");
  const slips = run.payroll_run_slips as { total: number; dibayar_tunai: number }[];
  const total = slips.reduce((a, s) => a + Number(s.total), 0);
  const tunai = slips.reduce((a, s) => a + Math.min(Number(s.dibayar_tunai), Number(s.total)), 0);
  if (total <= 0) gagal("Belum ada nominal yang dibayarkan");

  const isi = satu(run.payslip_templates as { isi_otomatis: string | null } | { isi_otomatis: string | null }[] | null)?.isi_otomatis;
  const beban = AKUN_BEBAN_KHUSUS[isi === "thr" || isi === "tunjangan_cuti" ? isi : "lain"];
  const akunHilang = await akunTidakBisaDipakai(supabase, [beban]);
  if (akunHilang) gagal(akunHilang);
  const akun = (nama: string) => String(formData.get(nama) ?? "").trim() || null;
  const kasCode = await kodeAkunBayar(supabase, "Transfer", null, akun("account_id"));
  const tunaiCode = tunai > 0 ? await kodeAkunBayar(supabase, "Tunai", null, akun("tunai_account_id")) : kasCode;
  const jurnal = {
    tanggal, deskripsi: `${run.nama} ${run.awal} s/d ${run.akhir}`, source: "payroll", sourceRef: `run:${id}`, branchId: null,
    lines: pecahKas(jurnalPenggajian(kasCode, AKUN_PIUTANG_KARYAWAN, total, 0, [], beban), kasCode, tunaiCode, tunai),
  };
  await postJournal(supabase, jurnal);
  if (!(await jurnalTersimpan(supabase, "payroll", jurnal.sourceRef))) gagal("Jurnal gagal tersimpan, slip belum dikunci. Coba lagi");
  // Isi slip atau tanggal yang berubah setelah jurnal tercatat tidak boleh ikut terkunci diam-diam.
  await assertDraftJournal(supabase, jurnal);
  const { data: { user } } = await supabase.auth.getUser();
  const { data: final, error: finalError } = await supabase.from("payroll_runs")
    .update({ status: "final", disahkan_at: new Date().toISOString(), disahkan_by: user?.id ?? null }).eq("id", id).eq("status", "draft").select("id");
  if (finalError) throw new Error(finalError.message);
  if (final?.length !== 1) throw new Error("Pembayaran slip belum terkonfirmasi. Muat ulang halaman");
  redirect(`${back}?success=sah`);
}
