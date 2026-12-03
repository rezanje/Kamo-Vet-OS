"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { roleActionRefusal, roleRpcFailure } from "@/lib/role-action-access";
import { hariIniWIB } from "@/lib/tanggal";
import {
  bacaBerkasTransfer, buatHasilTransferXlsx, hashBerkas, headerTransfer, kunciPermintaan, MAKS_BYTE_TRANSFER, periksaBaris,
  type CabangImpor,
} from "@/lib/transfer-impor";
import { muatRekeningImpor, PERAN_IMPOR_TRANSFER } from "./data";
import type { BarisHasilPosting, BarisPratinjau, HasilImporTransfer, PratinjauImporTransfer } from "./types";

const CABANG_DITOLAK = "Kamu belum punya akses ke cabang rekening. Untuk transfer antar cabang, pilih \"Semua Cabang\" di menu kiri dulu.";
const CATATAN_SIBUK = "Catatan sedang diproses atau berubah bersamaan. Unggah berkas yang sama lagi untuk melanjutkan; baris yang sudah terposting tidak dicatat ulang.";
const PARALEL = 8;

type Db = Awaited<ReturnType<typeof createClient>>;
type CoaRow = { code: string; is_active: boolean; is_header: boolean; type: string; normal_balance: string };

async function aktor(): Promise<Db> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Sesi login kedaluwarsa. Muat ulang halaman.");
  const { data: profile, error } = await supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!profile?.is_active || !PERAN_IMPOR_TRANSFER.includes(profile.role)) throw new Error("Hanya OWNER/ADMIN/FINANCE aktif yang dapat mengimpor transfer.");
  // Pagar yang sama dengan formulir transfer: tindakan "buat transfer" harus diizinkan untuk peran ini.
  const refusal = await roleActionRefusal(supabase, "bank.cash_transfer.create");
  if (refusal) throw new Error(refusal.message);
  return supabase;
}

async function paralel<T, R>(items: T[], kerja: (item: T) => Promise<R>): Promise<R[]> {
  const hasil: R[] = [];
  for (let i = 0; i < items.length; i += PARALEL) hasil.push(...await Promise.all(items.slice(i, i + PARALEL).map(kerja)));
  return hasil;
}

/** Baca berkas + periksa tiap baris terhadap data terbaru. Tidak menulis apa pun. */
async function siapkan(form: FormData) {
  const supabase = await aktor();
  const file = form.get("file");
  if (!(file instanceof File)) throw new Error("Pilih berkas Excel (.xlsx) atau CSV dari format impor transfer.");
  if (file.size > MAKS_BYTE_TRANSFER) throw new Error("Berkas maksimal 1 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = hashBerkas(bytes);
  const baca = await bacaBerkasTransfer(bytes, file.name);
  if (baca.errors.length) throw new Error(baca.errors.join(" "));

  const rekening = await muatRekeningImpor(supabase);
  const hariIni = hariIniWIB();
  const [lock, cabang, coa] = await Promise.all([
    supabase.from("accounting_locks").select("closed_until").eq("id", true).maybeSingle(),
    supabase.from("branches").select("id, name, is_active"),
    supabase.from("coa_accounts").select("code, is_active, is_header, type, normal_balance").in("code", [...new Set([...rekening.map((r) => r.coa_code), "740010", "182010"])]),
  ]);
  if (lock.error || !lock.data) throw new Error("Pengaturan periode akuntansi belum dapat dibaca. Tidak ada yang diproses.");
  if (cabang.error || coa.error) throw new Error("Data cabang/akun belum dapat dibaca. Coba lagi.");
  const semuaCabang = (cabang.data ?? []) as CabangImpor[];
  const cabangAktif = new Map(semuaCabang.map((b) => [b.id, b.is_active]));
  const coaRows = ((coa.data ?? []) as CoaRow[]).filter((a) => a.is_active && !a.is_header);
  const coaAset = new Set(coaRows.filter((a) => a.type === "ASET" && a.normal_balance === "D").map((a) => a.code));
  const coaBiaya = coaRows.some((a) => a.code === "740010" && a.type === "BEBAN");
  const coaAntarCabang = coaRows.some((a) => a.code === "182010" && a.type === "ASET");

  // Akses cabang: pemeriksaan yang sama dengan RPC posting (user_can_access_branch), dilakukan di muka agar tidak gagal di tengah.
  // Cabang rekening dan cabang yang bisa dipilih di kolom Cabang Asal/Tujuan (rekening tanpa cabang boleh dicatat ke cabang mana pun).
  const akses = new Map(await paralel([...new Set<string | null>([null, ...rekening.map((r) => r.branch_id), ...semuaCabang.filter((b) => b.is_active).map((b) => b.id)])], async (b) => {
    const { data, error } = await supabase.rpc("user_can_access_branch", { b });
    return [b, !error && data === true] as const;
  }));
  const cabangBoleh = (id: string | null) => {
    if (id && cabangAktif.get(id) === false) return "cabang rekening tidak aktif.";
    if (!(akses.get(id) ?? false)) return "kamu belum punya akses ke cabang rekening ini (pilih \"Semua Cabang\" di menu kiri untuk antar cabang).";
    return null;
  };
  const ditutupSampai = (lock.data.closed_until as string | null) ?? null;

  // Pemeriksaan pertama hanya untuk tahu tanggal yang terbaca (DD/MM/YYYY, serial Excel…) lalu cek duplikat terhadap transfer aktif.
  const awal = periksaBaris(baca.rows, { rekening, cabang: semuaCabang, hariIni, ditutupSampai, sudahAda: [], cabangBoleh });
  const tanggal = [...new Set(awal.map((r) => r.tanggal).filter((t): t is string => !!t))];
  let sudahAda: { no_transfer: string; tanggal: string; from_account_id: string; to_account_id: string; jumlah: number }[] = [];
  if (tanggal.length) {
    const { data, error } = await supabase.from("cash_transfers").select("no_transfer, tanggal, from_account_id, to_account_id, jumlah")
      .in("tanggal", tanggal).is("voided_at", null);
    if (error) throw new Error("Transfer yang sudah ada belum dapat dibaca untuk cek duplikat. Coba lagi.");
    sudahAda = (data ?? []) as typeof sudahAda;
  }
  const periksa = periksaBaris(baca.rows, { rekening, cabang: semuaCabang, hariIni, ditutupSampai, sudahAda, cabangBoleh });

  for (const r of periksa) {
    for (const [kode, label] of [[r.asalKode, "asal"], [r.tujuanKode, "tujuan"]] as const) {
      if (kode && !coaAset.has(kode)) r.errors.push(`Akun ${label} ${kode} bukan akun aset detail yang aktif.`);
    }
    if (r.biaya > 0 && !coaBiaya) r.errors.push("Akun Beban Administrasi Bank (740010) belum aktif; biaya admin tidak bisa dicatat.");
    if (r.antarCabang && !coaAntarCabang) r.errors.push("Akun 182010 Rekening Antar Cabang belum aktif; transfer antar cabang tidak bisa dicatat.");
  }

  // Pemulihan: baris dari berkas yang sama yang sudah terposting (kunci sama) dikenali dan tidak diposting ulang.
  const sebelumnya = new Map<number, { id: string; no: string }>();
  await paralel(periksa.filter((r) => !r.errors.length), async (r) => {
    const { data, error } = await supabase.rpc("get_cash_transfer_result", { p_request_key: kunciPermintaan(hash, r) });
    if (!error && data?.transfer_id && data?.no_transfer) sebelumnya.set(r.baris, { id: String(data.transfer_id), no: String(data.no_transfer) });
  });
  const dibatalkan = new Set<string>();
  if (sebelumnya.size) {
    const { data } = await supabase.from("cash_transfers").select("id, voided_at").in("id", [...sebelumnya.values()].map((v) => v.id));
    for (const t of (data ?? []) as { id: string; voided_at: string | null }[]) if (t.voided_at) dibatalkan.add(t.id);
  }

  const rows: BarisPratinjau[] = periksa.map((r) => {
    const lama = sebelumnya.get(r.baris);
    if (lama && dibatalkan.has(lama.id)) {
      r.errors.push(`Baris ini sudah pernah diimpor sebagai ${lama.no} lalu dibatalkan. Hapus baris dari berkas; buat ulang lewat formulir transfer bila perlu.`);
    }
    if (lama && !r.errors.length) r.warnings = r.warnings.filter((w) => !w.startsWith("Sudah ada transfer yang sama"));
    const status = r.errors.length ? "error" : lama ? "sudah" : "ok";
    return { ...r, status, noTransferSebelumnya: lama?.no ?? null, kunci: kunciPermintaan(hash, r) };
  });
  return { supabase, namaBerkas: file.name.slice(0, 200), hash, rows };
}

const ringkas = (rows: BarisPratinjau[]) => {
  const ok = rows.filter((r) => r.status === "ok");
  return {
    jumlahOk: ok.length, totalOk: Math.round(ok.reduce((s, r) => s + (r.nominal ?? 0), 0) * 100) / 100,
    jumlahError: rows.filter((r) => r.status === "error").length, jumlahSudah: rows.filter((r) => r.status === "sudah").length,
    jumlahPeringatan: ok.filter((r) => r.warnings.length).length,
  };
};

/** Pratinjau: baca berkas, periksa tiap baris. Tidak ada yang disimpan. */
export async function periksaImporTransfer(form: FormData): Promise<PratinjauImporTransfer> {
  try {
    const { namaBerkas, hash, rows } = await siapkan(form);
    const r = ringkas(rows);
    return { ok: true, namaBerkas, hash, rows, ...r, bisaPosting: r.jumlahError === 0 && r.jumlahOk > 0 };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "Berkas belum dapat diperiksa." };
  }
}

const pesanRpc = (error: { code?: string; message?: string }) =>
  ["55P03", "40P01", "40001"].includes(error.code ?? "") ? CATATAN_SIBUK
    : /Cabang transfer tidak dapat diakses/.test(error.message ?? "") ? CABANG_DITOLAK
      : roleRpcFailure(error)?.message ?? error.message ?? "Transfer ditolak.";

/**
 * Posting. Berkas diperiksa ULANG dari nol; bila ada satu pun baris bermasalah tidak ada yang diposting.
 * Baris dikirim satu per satu ke RPC resmi `mutate_cash_transfer` dengan kunci dari hash berkas + nomor baris:
 * bila berhenti di tengah (jaringan/kunci), unggah berkas yang sama lagi — baris yang sudah terposting dikenali, sisanya dilanjutkan.
 */
export async function postingImporTransfer(form: FormData): Promise<HasilImporTransfer> {
  try {
    if (form.get("konfirmasi") !== "1") throw new Error("Centang konfirmasi sebelum memposting.");
    const { supabase, rows } = await siapkan(form);
    const r = ringkas(rows);
    if (r.jumlahError > 0) throw new Error(`Masih ada ${r.jumlahError} baris bermasalah. Tidak ada yang diposting; perbaiki berkas lalu periksa ulang.`);
    if (r.jumlahOk === 0) throw new Error(r.jumlahSudah > 0 ? "Semua baris berkas ini sudah terposting sebelumnya. Tidak ada yang dicatat ulang." : "Tidak ada baris untuk diposting.");
    if (rows.some((x) => x.status === "ok" && x.warnings.length) && form.get("konfirmasi_peringatan") !== "1") {
      throw new Error("Ada peringatan duplikat. Periksa dan centang konfirmasi peringatan sebelum memposting.");
    }
    const hasil: BarisHasilPosting[] = [];
    let berhenti = false;
    for (const row of rows) {
      if (row.status === "sudah") { hasil.push({ baris: row.baris, status: "sudah", noTransfer: row.noTransferSebelumnya, pesan: "Sudah terposting dari berkas yang sama; tidak dicatat ulang." }); continue; }
      if (berhenti) { hasil.push({ baris: row.baris, status: "belum", noTransfer: null, pesan: "Belum diproses karena baris sebelumnya gagal. Unggah berkas yang sama lagi." }); continue; }
      let data: Record<string, unknown> | null = null;
      let error: { code?: string; message?: string } | null = null;
      try {
        const res = await supabase.rpc("mutate_cash_transfer", {
          p_request_key: row.kunci, p_action: "create", p_transfer_id: null, p_expected_revision: null,
          p_header: headerTransfer(row), p_reason: null,
        });
        data = res.data as Record<string, unknown> | null; error = res.error;
      } catch { error = { message: "Respons posting tidak diterima. Unggah berkas yang sama lagi untuk memeriksa; sistem mencegah posting ganda." }; }
      if (error) { berhenti = true; hasil.push({ baris: row.baris, status: "gagal", noTransfer: null, pesan: pesanRpc(error) }); continue; }
      if (!data?.transfer_id || !data?.journal_entry_id) {
        berhenti = true;
        hasil.push({ baris: row.baris, status: "gagal", noTransfer: null, pesan: "Hasil transfer belum terkonfirmasi lengkap. Unggah berkas yang sama lagi untuk memeriksa." });
        continue;
      }
      hasil.push({ baris: row.baris, status: "posted", noTransfer: String(data.no_transfer ?? ""), pesan: "Terposting." });
    }
    for (const path of ["/kas-bank/transfer", "/kas-bank", "/kas-bank/rekening", "/keuangan/jurnal", "/keuangan/rekonsiliasi", "/laporan", "/"]) revalidatePath(path);
    const posted = hasil.filter((h) => h.status === "posted");
    const perBaris = new Map(rows.map((x) => [x.baris, x]));
    const xlsx = await buatHasilTransferXlsx(hasil.map((h) => {
      const b = perBaris.get(h.baris)!;
      return {
        baris: h.baris, tanggal: b.tanggal, cabangAsal: b.asalCabangNama, asal: b.asalNama, cabangTujuan: b.tujuanCabangNama, tujuan: b.tujuanNama, nominal: b.nominal, biaya: b.biaya, keterangan: b.keterangan,
        status: h.status === "posted" ? "Terposting" : h.status === "sudah" ? "Sudah ada" : h.status === "gagal" ? "Gagal" : "Belum diproses", no_transfer: h.noTransfer, pesan: h.pesan,
      };
    }));
    const lengkap = hasil.every((h) => h.status === "posted" || h.status === "sudah");
    return {
      ok: true, rows: hasil, jumlahPosted: posted.length, lengkap,
      totalPosted: Math.round(posted.reduce((s, h) => s + (perBaris.get(h.baris)?.nominal ?? 0), 0) * 100) / 100,
      xlsxBase64: Buffer.from(xlsx).toString("base64"),
      pesan: lengkap ? `${posted.length} transfer terposting.` : `${posted.length} transfer terposting; impor berhenti di tengah. Unggah berkas yang sama lagi untuk melanjutkan sisanya.`,
    };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "Hasil posting belum dapat dipastikan. Periksa ulang berkas yang sama; sistem mencegah posting ganda." };
  }
}
