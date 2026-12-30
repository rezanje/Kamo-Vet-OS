"use server";

import { redirect } from "next/navigation";
import { assertHrisManager, assertPayrollOwner } from "@/lib/master-guard";
import { postJournal } from "@/lib/posting";
import { kodeAkunBayar } from "@/lib/kas-akun";
import { AKUN_KASBON_KARYAWAN } from "@/lib/kasbon";
import { cekPeriode, jurnalTersimpan } from "@/lib/jurnal-guard";
import { hariIniWIB } from "@/lib/tanggal";
import { pesanAbsen } from "@/lib/absensi-mandiri";

const BACK = "/hris/pengajuan";
const gagal = (msg: string): never => redirect(`${BACK}?error=${encodeURIComponent(msg)}`);

// Nama/value tombol submit TIDAK ikut terkirim ke server action (sudah diuji:
// FormData cuma berisi field form). Karena itu setuju & tolak jadi dua action
// terpisah, bukan satu action yang membaca tombol mana yang ditekan.

async function stempel(supabase: Awaited<ReturnType<typeof assertPayrollOwner>>, status: string, formData: FormData) {
  const { data: { user } } = await supabase.auth.getUser();
  return {
    status,
    catatan_penyetuju: String(formData.get("catatan") ?? "").trim() || null,
    approved_by: user?.id ?? null,
    approved_at: new Date().toISOString(),
  };
}

// Kasbon & reimburse = uang, khusus OWNER.
async function putuskan(tabel: string, status: string, formData: FormData, sukses: string) {
  const supabase = await assertPayrollOwner(BACK);
  const id = String(formData.get("id") ?? "").trim();
  if (!id) gagal("Pengajuan tidak valid");

  const { error } = await supabase.from(tabel)
    .update(await stempel(supabase, status, formData))
    .eq("id", id).eq("status", "Menunggu");
  if (error) gagal(error.message);
  redirect(`${BACK}?success=${sukses}`);
}

// Lembur = jam kerja, diputuskan pengelola cabang lewat putuskan_lembur() (cek cabang & larangan menyetujui diri sendiri).
// jam_pulang hanya dikirim untuk lembur yang lupa absen pulang.
async function putuskanLembur(formData: FormData, setuju: boolean) {
  const supabase = await assertHrisManager(BACK);
  const id = String(formData.get("id") ?? "").trim();
  if (!id) gagal("Pengajuan tidak valid");
  const { error } = await supabase.rpc("putuskan_lembur", {
    p_id: id, p_setuju: setuju, p_catatan: String(formData.get("catatan") ?? "").trim() || null,
    p_jam_pulang: String(formData.get("jam_pulang") ?? "").trim() || null,
  });
  if (error) gagal(pesanAbsen(error));
  redirect(`${BACK}?success=lembur`);
}

export async function setujuiLembur(formData: FormData) {
  await putuskanLembur(formData, true);
}

export async function tolakLembur(formData: FormData) {
  await putuskanLembur(formData, false);
}

export async function setujuiReimburse(formData: FormData) {
  await putuskan("reimbursements", "Disetujui", formData, "reimburse");
}

export async function tolakReimburse(formData: FormData) {
  await putuskan("reimbursements", "Ditolak", formData, "reimburse");
}

export async function tolakKasbon(formData: FormData) {
  await putuskan("cash_advances", "Ditolak", formData, "kasbon");
}

// Kasbon disetujui = uangnya cair saat itu juga: Dr Kasbon Karyawan / Cr rekening.
// Tenor boleh diubah penyetuju — dia yang tahu kemampuan bayar karyawannya.
export async function setujuiKasbon(formData: FormData) {
  const supabase = await assertPayrollOwner(BACK);

  const id = String(formData.get("id") ?? "").trim();
  if (!id) gagal("Pengajuan tidak valid");

  const { data: kasbon } = await supabase
    .from("cash_advances")
    .select("id, jumlah, status, employee_id, employees(nama, branch_id)")
    .eq("id", id).maybeSingle();
  if (!kasbon) gagal("Kasbon tidak ditemukan");
  if (kasbon!.status !== "Menunggu") gagal("Kasbon ini sudah diputuskan");

  const tenor = Math.floor(Number(formData.get("tenor_bulan")) || 1);
  if (tenor < 1 || tenor > 24) gagal("Lama cicilan antara 1 sampai 24 bulan");

  const accountId = String(formData.get("account_id") ?? "").trim() || null;
  const tanggal = hariIniWIB();
  const pesanPeriode = await cekPeriode(supabase, tanggal);
  if (pesanPeriode) gagal(pesanPeriode);

  const emp = (Array.isArray(kasbon!.employees) ? kasbon!.employees[0] : kasbon!.employees) as
    { nama: string; branch_id: string | null } | null;

  // Predikat status ada di UPDATE-nya sendiri supaya klik dobel tidak mencairkan dua kali.
  const { data: updated } = await supabase.from("cash_advances")
    .update({
      ...(await stempel(supabase, "Disetujui", formData)),
      tenor_bulan: tenor,
      disbursed_at: new Date().toISOString(),
      cash_account_id: accountId,
      akun_piutang: AKUN_KASBON_KARYAWAN,
    })
    .eq("id", id).eq("status", "Menunggu").select("id");
  if (!updated || updated.length === 0) gagal("Kasbon ini sudah diputuskan");

  const ref = `KSB-${String(id).slice(0, 8)}`;
  const kasCode = await kodeAkunBayar(supabase, "Transfer", emp?.branch_id ?? null, accountId);
  const jumlah = Number(kasbon!.jumlah);

  await postJournal(supabase, {
    tanggal,
    deskripsi: `Kasbon ${emp?.nama ?? "karyawan"}`,
    source: "kasbon",
    sourceRef: ref,
    branchId: emp?.branch_id ?? null,
    lines: [
      { code: AKUN_KASBON_KARYAWAN, debit: jumlah, credit: 0 },
      { code: kasCode, debit: 0, credit: jumlah },
    ],
  });

  // Uang keluar di layar tapi tidak di pembukuan lebih buruk daripada gagal.
  if (!(await jurnalTersimpan(supabase, "kasbon", ref))) {
    await supabase.from("cash_advances")
      .update({ status: "Menunggu", disbursed_at: null, approved_at: null, approved_by: null, akun_piutang: null })
      .eq("id", id);
    gagal("Jurnal kasbon gagal tersimpan, pencairan dibatalkan — coba lagi");
  }

  redirect(`${BACK}?success=kasbon`);
}

// C1: koreksi absen staf. Keputusan + penulisan absen (sumber 'koreksi', penyetuju) satu transaksi di
// fungsi database putuskan_koreksi_absen(), yang juga memeriksa cabang pengelola & larangan menyetujui diri sendiri.
async function putuskanKoreksi(formData: FormData, setuju: boolean) {
  const supabase = await assertHrisManager(BACK);
  const id = String(formData.get("id") ?? "").trim();
  if (!id) gagal("Pengajuan tidak valid");
  const { error } = await supabase.rpc("putuskan_koreksi_absen", {
    p_id: id, p_setuju: setuju, p_catatan: String(formData.get("catatan") ?? "").trim() || null,
  });
  if (error) gagal(pesanAbsen(error));
  redirect(`${BACK}?success=koreksi`);
}

export async function setujuiKoreksiAbsen(formData: FormData) {
  await putuskanKoreksi(formData, true);
}

export async function tolakKoreksiAbsen(formData: FormData) {
  await putuskanKoreksi(formData, false);
}
