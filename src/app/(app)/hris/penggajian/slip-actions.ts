"use server";
// Aksi layar slip: dipanggil langsung dari komponen, hasilnya pesan (bukan pindah halaman).
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import ExcelJS from "exceljs";
import { assertPayrollOwner, assertPembayarGaji } from "@/lib/master-guard";
import { bacaPayrollConfig, isKunciConfig, parseConfig, type ConfigBpjs } from "@/lib/penggajian/config";
import { parseAturanKomponen, TIPE_KOMPONEN, type TipeKomponen } from "@/lib/penggajian/komponen";
import { STATUS_PTKP } from "@/lib/penggajian/pajak";
import { ubahBarisRun, type BarisRun } from "@/lib/penggajian/run";
import type { BarisRincian } from "@/lib/penggajian/susun-slip";
import { periodeSah, tanggalSah } from "@/lib/penggajian/tanggal";
import { KEPALA_IMPOR } from "@/lib/penggajian/ekspor";
import { akunTidakBisaDipakai, hitungUlang, PesanGaji } from "./hitung";
import { buatIsiRun, simpanIsiRun } from "./run";

export type Hasil = { ok: boolean; pesan: string; id?: string };
type Klien = Awaited<ReturnType<typeof assertPayrollOwner>>;
const BASE = "/hris/penggajian";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAKS = 999_999_999_999;

const tolak = (pesan: string): never => { throw new PesanGaji(pesan); };
const id = (v: unknown, apa = "Data"): string => (typeof v === "string" && UUID.test(v) ? v : tolak(`${apa} tidak valid`));
const periode = (v: unknown): string => (periodeSah(v) ? v : tolak("Periode tidak valid"));
const uang = (v: unknown, apa = "Nominal", min = 0): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > MAKS) tolak(`${apa} tidak valid`);
  return Math.round((v as number) * 100) / 100;
};
const uangAtauKosong = (v: unknown, apa?: string) => (v === null || v === undefined ? null : uang(v, apa));
const teks = (v: unknown, apa: string, maks: number): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) tolak(`${apa} wajib diisi`);
  if (s.length > maks) tolak(`${apa} maksimal ${maks} huruf`);
  return s;
};
const catatan = (v: unknown): string | null => { const s = typeof v === "string" ? v.trim() : ""; if (s.length > 300) tolak("Catatan maksimal 300 huruf"); return s || null; };
type Balasan = { error: { message: string; code?: string } | null };
/** Kesalahan database → bahasa pengguna. Yang tidak dikenal dicatat di server, tidak ditampilkan mentah. */
function cek<T extends Balasan>(r: T, saatKembar = "Data ini sudah ada"): T {
  const e = r.error;
  if (!e) return r;
  const kunci = /PAYROLL_[A-Z_]+: ([^\n]+)/.exec(e.message);
  if (kunci) tolak(kunci[1][0].toUpperCase() + kunci[1].slice(1));
  if (e.code === "23505") tolak(saatKembar);
  if (e.code === "23503") tolak("Data ini masih dipakai atau tidak ditemukan");
  throw new Error(e.message);
}
async function jalankan(f: (s: Klien) => Promise<string | { pesan: string; id: string }>, masuk = assertPayrollOwner): Promise<Hasil> {
  const supabase = await masuk(BASE);
  try {
    const h = await f(supabase);
    revalidatePath(BASE, "layout");
    return typeof h === "string" ? { ok: true, pesan: h } : { ok: true, ...h };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof PesanGaji) return { ok: false, pesan: e.message };
    console.error("Aksi penggajian gagal:", e);
    return { ok: false, pesan: "Belum berhasil disimpan. Muat ulang halaman lalu coba lagi" };
  }
}

// ── Slip bulanan ──
const KUNCI_ISIAN = /^(gaji_pokok|lembur|pph21|komp:[0-9a-f-]{36})$/;
type Isian = { kunci: string; pengali: number | null; nominal: number | null; catatan: string | null };
async function tulisIsian(s: Klien, per: string, employeeId: string, i: Isian) {
  if (!KUNCI_ISIAN.test(i.kunci)) tolak("Komponen ini tidak bisa diubah dari slip");
  if (i.pengali === null && i.nominal === null && i.catatan === null)
    return cek(await s.from("payroll_overrides").delete().eq("periode", per).eq("employee_id", employeeId).eq("kunci", i.kunci));
  return cek(await s.from("payroll_overrides").upsert({ periode: per, employee_id: employeeId, ...i, updated_at: new Date().toISOString() }, { onConflict: "periode,employee_id,kunci" }));
}

export async function ubahBaris(i: { periode: string; employeeId: string; kunci: string; pengali: number | null; nominal: number | null; catatan: string | null }): Promise<Hasil> {
  return jalankan(async (s) => {
    const per = periode(i.periode), emp = id(i.employeeId, "Karyawan");
    await tulisIsian(s, per, emp, { kunci: String(i.kunci), pengali: uangAtauKosong(i.pengali, "Pengali"), nominal: uangAtauKosong(i.nominal), catatan: catatan(i.catatan) });
    await hitungUlang(s, per, [emp]);
    return "Komponen tersimpan";
  });
}
type Tambahan = { tipe: "tunjangan" | "potongan"; nama: string; nominal: number; kenaPajak: boolean; catatan: string | null };
const tambahanSah = (i: Tambahan) => ({
  tipe: i.tipe === "tunjangan" || i.tipe === "potongan" ? i.tipe : tolak("Jenis komponen tidak dikenal"),
  nama: teks(i.nama, "Nama", 80), nominal: uang(i.nominal, "Nominal", 1), kena_pajak: i.kenaPajak === true, catatan: catatan(i.catatan),
});
export async function tambahBaris(i: Tambahan & { periode: string; employeeId: string }): Promise<Hasil> {
  return jalankan(async (s) => {
    const per = periode(i.periode), emp = id(i.employeeId, "Karyawan");
    cek(await s.from("payroll_manual_lines").insert({ periode: per, employee_id: emp, ...tambahanSah(i) }));
    await hitungUlang(s, per, [emp]);
    return i.tipe === "tunjangan" ? "Pendapatan ditambahkan" : "Potongan ditambahkan";
  });
}
export async function hapusBaris(i: { periode: string; employeeId: string; barisId: string }): Promise<Hasil> {
  return jalankan(async (s) => {
    const per = periode(i.periode), emp = id(i.employeeId, "Karyawan");
    cek(await s.from("payroll_manual_lines").delete().eq("id", id(i.barisId)).eq("periode", per).eq("employee_id", emp));
    await hitungUlang(s, per, [emp]);
    return "Komponen dihapus";
  });
}
/** `pengali` = jumlah kehadiran kembali ke absensi; `nominal` = angka hasil hitungan sistem kembali dipakai. Output & komponen manual tidak disentuh. */
export async function resetOtomatis(i: { periode: string; employeeIds: string[]; apa: "pengali" | "nominal" }): Promise<Hasil> {
  return jalankan(async (s) => {
    const per = periode(i.periode), ids = [...new Set((i.employeeIds ?? []).map((x) => id(x, "Karyawan")))];
    if (!ids.length || ids.length > 1000) tolak("Pilih minimal satu karyawan");
    const { data } = cek(await s.from("payrolls").select("employee_id, component_breakdown").eq("periode", per).in("employee_id", ids));
    const tipe = new Map(((data ?? []) as { employee_id: string; component_breakdown: BarisRincian[] | null }[])
      .flatMap((p) => (p.component_breakdown ?? []).map((b) => [`${p.employee_id}|${b.kunci}`, b.tipeKomponen ?? "tetap"] as const)));
    const { data: isian } = cek(await s.from("payroll_overrides").select("id, employee_id, kunci, pengali, nominal, catatan").eq("periode", per).in("employee_id", ids));
    let n = 0;
    for (const o of (isian ?? []) as (Isian & { id: string; employee_id: string })[]) {
      const t = tipe.get(`${o.employee_id}|${o.kunci}`);
      const baru = i.apa === "pengali" ? { pengali: t === "kehadiran" ? null : o.pengali, nominal: o.nominal } : { pengali: o.pengali, nominal: t === "manual" ? o.nominal : null };
      if (baru.pengali === o.pengali && baru.nominal === o.nominal) continue;
      n += 1;
      await tulisIsian(s, per, o.employee_id, { kunci: o.kunci, catatan: o.catatan, ...baru });
    }
    await hitungUlang(s, per, ids);
    return n ? `${n} isian dikembalikan ke hitungan otomatis` : "Tidak ada isian yang perlu direset. Slip sudah dihitung ulang";
  });
}
export async function simpanTunai(i: { slipId: string; khusus: boolean; tunai: number }): Promise<Hasil> {
  return jalankan(async (s) => {
    const tabel = i.khusus ? "payroll_run_slips" : "payrolls", slip = id(i.slipId, "Slip"), tunai = uang(i.tunai, "Bagian tunai");
    const { data } = cek(await s.from(tabel).select(i.khusus ? "total" : "total, status").eq("id", slip).maybeSingle());
    const r = data as unknown as { total: number; status?: string } | null;
    if (!r) return tolak("Slip tidak ditemukan");
    if (r.status === "final") tolak("Slip sudah dibayar dan terkunci");
    if (tunai > Number(r.total)) tolak("Bagian tunai tidak boleh melebihi take home pay");
    cek(await s.from(tabel).update({ dibayar_tunai: tunai }).eq("id", slip));
    return tunai ? "Slip dipecah menjadi tunai dan transfer" : "Seluruh gaji dibayar lewat transfer";
  });
}
export async function simpanCatatan(i: { slipId: string; khusus: boolean; catatan: string | null }): Promise<Hasil> {
  return jalankan(async (s) => {
    const q = s.from(i.khusus ? "payroll_run_slips" : "payrolls").update({ catatan: catatan(i.catatan) }).eq("id", id(i.slipId, "Slip"));
    const { data } = cek(await (i.khusus ? q : q.eq("status", "draft")).select("id"));
    if (!data?.length) tolak("Slip sudah dibayar dan terkunci");
    return "Catatan tersimpan";
  });
}

// ── Data payroll karyawan ──
export type ProfilIsian = { employeeId: string; bankNama: string; bankRekening: string; bankAtasNama: string; ptkp: string; luarNegeri: boolean; kesehatan: boolean; ketenagakerjaan: boolean; pensiun: boolean; umpProvinsi: string; basisLain: string; tglBerhenti: string | null };
export async function simpanProfil(i: ProfilIsian): Promise<Hasil> {
  return jalankan(async (s) => {
    const pendek = (v: unknown, apa: string, maks: number) => { const t = String(v ?? "").trim(); if (t.length > maks) tolak(`${apa} terlalu panjang`); return t || null; };
    const rek = pendek(i.bankRekening, "Nomor rekening", 40);
    if (rek && !/^[0-9 .-]+$/.test(rek)) tolak("Nomor rekening hanya boleh angka");
    if (i.ptkp && !(STATUS_PTKP as readonly string[]).includes(i.ptkp)) tolak("Status PTKP tidak dikenal");
    if (i.tglBerhenti && !tanggalSah(i.tglBerhenti)) tolak("Tanggal berhenti tidak valid");
    cek(await s.from("employee_payroll_profiles").upsert({
      employee_id: id(i.employeeId, "Karyawan"), bank_nama: pendek(i.bankNama, "Nama bank", 60), bank_rekening: rek, bank_atas_nama: pendek(i.bankAtasNama, "Atas nama", 100),
      ptkp: i.ptkp || null, wp_luar_negeri: i.luarNegeri === true, ikut_kesehatan: i.kesehatan !== false, ikut_ketenagakerjaan: i.ketenagakerjaan !== false, ikut_pensiun: i.pensiun !== false,
      bpjs_ump_provinsi: pendek(i.umpProvinsi, "Provinsi UMP", 60), bpjs_basis_lain: pendek(i.basisLain, "Basis BPJS", 60), tgl_berhenti: i.tglBerhenti || null, updated_at: new Date().toISOString(),
    }, { onConflict: "employee_id" }));
    return "Data payroll karyawan tersimpan. Generate ulang supaya slip ikut berubah";
  });
}
/** Tabel "Pengali BPJS per Karyawan": yang tidak ada di daftar kembali ke UMP domisili dan basis Default. */
export async function simpanPengaliBpjs(rows: { employeeId: string; provinsi: string; basisLain: string }[]): Promise<Hasil> {
  return jalankan(async (s) => {
    if (!Array.isArray(rows) || rows.length > 1000) tolak("Data pengali tidak valid");
    const c = (await bacaPayrollConfig(s)).bpjs ?? tolak("Simpan Pengaturan BPJS dulu");
    const baru = rows.map((r) => {
      if (r.provinsi && !c.ump.some((u) => u.provinsi === r.provinsi)) tolak(`UMP ${r.provinsi} belum ada di Pengaturan BPJS`);
      if (r.basisLain && !c.basisLain.some((b) => b.id === r.basisLain)) tolak("Basis pengali tidak ditemukan");
      return { employee_id: id(r.employeeId, "Karyawan"), bpjs_ump_provinsi: r.provinsi || null, bpjs_basis_lain: r.basisLain || null, updated_at: new Date().toISOString() };
    });
    if (new Set(baru.map((r) => r.employee_id)).size !== baru.length) tolak("Satu karyawan cukup satu baris");
    if (baru.length) cek(await s.from("employee_payroll_profiles").upsert(baru, { onConflict: "employee_id" }));
    let kosongkan = s.from("employee_payroll_profiles").update({ bpjs_ump_provinsi: null, bpjs_basis_lain: null }).or("bpjs_ump_provinsi.not.is.null,bpjs_basis_lain.not.is.null");
    if (baru.length) kosongkan = kosongkan.not("employee_id", "in", `(${baru.map((r) => r.employee_id).join(",")})`);
    cek(await kosongkan);
    return "Pengali BPJS per karyawan tersimpan";
  });
}
export async function tambahPerubahanGaji(i: { employeeId: string; berlaku: string; gajiLama: number }): Promise<Hasil> {
  return jalankan(async (s) => {
    if (!tanggalSah(i.berlaku)) tolak("Tanggal berlaku tidak valid");
    cek(await s.from("payroll_salary_changes").insert({ employee_id: id(i.employeeId, "Karyawan"), berlaku: i.berlaku, gaji_lama: uang(i.gajiLama, "Gaji lama") }), "Perubahan gaji tanggal ini sudah dicatat");
    return "Perubahan gaji dicatat";
  });
}
export async function hapusPerubahanGaji(barisId: string): Promise<Hasil> {
  return jalankan(async (s) => { cek(await s.from("payroll_salary_changes").delete().eq("id", id(barisId))); return "Perubahan gaji dihapus"; });
}

// ── Lampiran ──
export async function catatLampiran(i: { slipId: string; khusus: boolean; path: string; nama: string; ukuran: number }): Promise<Hasil> {
  return jalankan(async (s) => {
    const slip = id(i.slipId, "Slip");
    if (typeof i.path !== "string" || !i.path.startsWith(`${slip}/`) || i.path.includes("..") || i.path.length > 200) tolak("Berkas tidak valid");
    // Ukuran dibaca dari berkas yang benar-benar tersimpan, bukan dari angka kiriman layar.
    const { data } = await s.storage.from("payroll-lampiran").list(slip, { search: i.path.slice(slip.length + 1) });
    const ukuran = Number(data?.[0]?.metadata?.size);
    if (!(ukuran > 0)) tolak("Berkas belum terunggah. Coba lagi");
    if (ukuran > 10_485_760) { await s.storage.from("payroll-lampiran").remove([i.path]); tolak("Ukuran berkas maksimal 10 MB"); }
    cek(await s.from("payroll_attachments").insert({ [i.khusus ? "run_slip_id" : "payroll_id"]: slip, path: i.path, nama: teks(i.nama, "Nama berkas", 160), ukuran }));
    return "Lampiran tersimpan";
  });
}
export async function hapusLampiran(lampiranId: string): Promise<Hasil> {
  return jalankan(async (s) => {
    const { data } = cek(await s.from("payroll_attachments").delete().eq("id", id(lampiranId)).select("path"));
    const path = (data as { path: string }[] | null)?.[0]?.path;
    if (!path) return tolak("Lampiran tidak ditemukan");
    await s.storage.from("payroll-lampiran").remove([path]);
    return "Lampiran dihapus";
  });
}
export async function tautanLampiran(lampiranId: string): Promise<Hasil> {
  return jalankan(async (s) => {
    const { data } = cek(await s.from("payroll_attachments").select("path, nama").eq("id", id(lampiranId)).maybeSingle());
    if (!data) return tolak("Lampiran tidak ditemukan");
    const { data: url } = await s.storage.from("payroll-lampiran").createSignedUrl(data.path, 60, { download: data.nama });
    return url?.signedUrl ? { pesan: "", id: url.signedUrl } : tolak("Lampiran belum bisa dibuka");
  }, assertPembayarGaji);
}

// ── Slip tidak tetap ──
export async function buatRun(i: { templateId: string; awal: string; akhir: string }): Promise<Hasil> {
  return jalankan(async (s) => {
    const templateId = typeof i.templateId === "string" && i.templateId ? id(i.templateId, "Slip") : tolak("Nama slip tidak tetap wajib dipilih");
    if (!tanggalSah(i.awal) || !tanggalSah(i.akhir)) tolak("Awal dan akhir periode wajib diisi");
    if (i.akhir < i.awal) tolak("Akhir periode tidak boleh sebelum awal periode");
    const isi = await buatIsiRun(s, templateId, i.akhir);
    if (!isi.slips.length) tolak(`Tidak ada karyawan yang memenuhi syarat.${isi.dilewati ? ` ${isi.dilewati}` : ""}`);
    const { data } = cek(await s.from("payroll_runs").insert({ template_id: templateId, nama: isi.nama, awal: i.awal, akhir: i.akhir, periode: i.akhir.slice(0, 7) }).select("id").single(), "Slip ini dengan periode yang sama sudah ada");
    const runId = data!.id as string;
    const tulis = await s.from("payroll_run_slips").insert(isi.slips.map((x) => ({ run_id: runId, ...x })));
    if (tulis.error) { await s.from("payroll_runs").delete().eq("id", runId); cek(tulis); }
    return { pesan: `Slip dibuat untuk ${isi.slips.length} karyawan.${isi.dilewati ? ` ${isi.dilewati}` : ""}`, id: runId };
  });
}
async function denganSlipRun(s: Klien, slipId: string, f: (b: BarisRun[]) => BarisRun[]) {
  const { data } = cek(await s.from("payroll_run_slips").select("baris").eq("id", id(slipId, "Slip")).maybeSingle());
  if (!data) return tolak("Slip tidak ditemukan");
  const config = await bacaPayrollConfig(s);
  await simpanIsiRun(s, slipId, f(data.baris as BarisRun[]), config.pembulatan, cek);
}
export async function ubahBarisKhusus(i: { slipId: string; barisId: string; pengali: number | null; nominal: number | null; catatan: string | null }): Promise<Hasil> {
  return jalankan(async (s) => {
    const u = { pengali: uangAtauKosong(i.pengali, "Pengali"), nominal: uangAtauKosong(i.nominal), catatan: catatan(i.catatan) };
    await denganSlipRun(s, i.slipId, (b) => {
      if (!b.some((x) => x.id === i.barisId && x.asal !== "pembulatan")) tolak("Komponen tidak ditemukan");
      return b.map((x) => (x.id === i.barisId ? ubahBarisRun(x, u) : x));
    });
    return "Komponen tersimpan";
  });
}
export async function tambahBarisKhusus(i: Tambahan & { slipId: string }): Promise<Hasil> {
  return jalankan(async (s) => {
    const t = tambahanSah(i);
    await denganSlipRun(s, i.slipId, (b) => [...b, { id: crypto.randomUUID(), nama: t.nama, tipe: t.tipe, nominal: t.nominal, kenaPajak: t.kena_pajak, asal: "manual", catatan: t.catatan }]);
    return t.tipe === "tunjangan" ? "Pendapatan ditambahkan" : "Potongan ditambahkan";
  });
}
export async function hapusBarisKhusus(i: { slipId: string; barisId: string }): Promise<Hasil> {
  return jalankan(async (s) => { await denganSlipRun(s, i.slipId, (b) => b.filter((x) => !(x.id === i.barisId && x.asal === "manual"))); return "Komponen dihapus"; });
}
export async function hapusSlipKhusus(slipIds: string[]): Promise<Hasil> {
  return jalankan(async (s) => {
    const ids = (slipIds ?? []).map((x) => id(x, "Slip"));
    if (!ids.length) tolak("Pilih minimal satu karyawan");
    cek(await s.from("payroll_run_slips").delete().in("id", ids));
    return `${ids.length} karyawan dikeluarkan dari slip ini`;
  });
}
export async function hapusRun(runId: string): Promise<Hasil> {
  return jalankan(async (s) => {
    const { data } = cek(await s.from("payroll_runs").delete().eq("id", id(runId, "Slip")).select("id"));
    if (!data?.length) tolak("Slip tidak ditemukan");
    return "Slip tidak tetap dihapus";
  });
}

// ── Import nominal dari Excel hasil Ekspor ──
export async function imporIsian(fd: FormData): Promise<Hasil> {
  return jalankan(async (s) => {
    const berkas = fd.get("berkas"), runId = String(fd.get("run") ?? "");
    if (!(berkas instanceof File) || !berkas.size) return tolak("Pilih berkas Excel dulu");
    if (berkas.size > 5_000_000) tolak("Berkas maksimal 5 MB");
    const book = new ExcelJS.Workbook();
    try { await book.xlsx.load(await berkas.arrayBuffer()); } catch { tolak("Berkas bukan Excel (.xlsx) yang bisa dibaca"); }
    const sheet = book.getWorksheet("Isian slip");
    const kepala = sheet ? KEPALA_IMPOR.map((_, i) => String(sheet.getRow(1).getCell(i + 1).value ?? "")) : [];
    if (!sheet || kepala.some((k, i) => k !== KEPALA_IMPOR[i])) return tolak('Pakai berkas dari tombol Ekspor. Lembar "Isian slip" dan judul kolomnya jangan diubah');
    if (sheet.rowCount > 20_000) tolak("Berkas terlalu besar");
    const angka = (v: ExcelJS.CellValue, baris: number, apa: string): number | null => {
      const n = v && typeof v === "object" && "result" in v ? v.result : v;
      if (n === null || n === undefined || n === "") return null;
      return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= MAKS ? n : tolak(`Baris ${baris}: ${apa} harus angka, tidak boleh minus`);
    };
    type B = { slip: string; kunci: string; pengali: number | null; nominal: number | null; pengaliLama: number | null; nominalLama: number | null };
    const rows: B[] = [];
    sheet.eachRow((r, n) => {
      if (n === 1) return;
      const c = (i: number) => r.getCell(i).value;
      const b = { slip: String(c(1) ?? ""), kunci: String(c(2) ?? ""), pengali: angka(c(7), n, "Pengali"), nominal: angka(c(8), n, "Nominal"), pengaliLama: angka(c(9), n, "Pengali saat ekspor"), nominalLama: angka(c(10), n, "Nominal saat ekspor") };
      if (!b.slip && !b.kunci) return;
      if (!UUID.test(b.slip)) tolak(`Baris ${n}: kode slip tidak dikenal`);
      // Hanya sel yang diubah sejak diekspor yang diimpor, supaya isian orang lain tidak tertimpa.
      if (b.pengali !== b.pengaliLama || b.nominal !== b.nominalLama) rows.push(b);
    });
    if (!rows.length) return "Tidak ada angka yang berubah di berkas ini";
    const nominal = (b: B) => (b.nominal !== b.nominalLama ? b.nominal : null);

    if (runId) {
      const { data } = cek(await s.from("payroll_run_slips").select("id, baris").eq("run_id", id(runId, "Slip")));
      const slip = new Map(((data ?? []) as { id: string; baris: BarisRun[] }[]).map((x) => [x.id, x.baris]));
      if (rows.some((b) => !slip.get(b.slip)?.some((x) => x.id === b.kunci && x.asal !== "pembulatan"))) tolak("Berkas ini bukan dari slip yang sedang dibuka");
      const { pembulatan } = await bacaPayrollConfig(s);
      for (const sid of new Set(rows.map((b) => b.slip))) {
        const u = new Map(rows.filter((b) => b.slip === sid).map((b) => [b.kunci, b]));
        await simpanIsiRun(s, sid, slip.get(sid)!.map((x) => { const b = u.get(x.id); return b ? ubahBarisRun(x, { pengali: b.pengali, nominal: nominal(b), catatan: x.catatan }) : x; }), pembulatan, cek);
      }
      return `${rows.length} angka diimpor`;
    }
    const per = periode(fd.get("periode"));
    const { data } = cek(await s.from("payrolls").select("id, employee_id, component_breakdown").eq("periode", per));
    const slip = new Map(((data ?? []) as { id: string; employee_id: string; component_breakdown: BarisRincian[] | null }[]).map((x) => [x.id, x]));
    for (const b of rows) {
      const p = slip.get(b.slip) ?? tolak("Berkas ini bukan dari periode yang sedang dibuka");
      const baris = p.component_breakdown?.find((x) => x.kunci === b.kunci);
      if (b.pengali !== b.pengaliLama && baris?.keterangan !== undefined) tolak(`Pengali "${baris.name}" dihitung dari absensi. Ubah kolom Nominal saja`);
      if (!["gaji_pokok", "lembur", "pph21"].includes(b.kunci) && !baris) tolak("Ada komponen di berkas yang tidak ada di slip karyawan");
    }
    const { data: lama } = cek(await s.from("payroll_overrides").select("employee_id, kunci, pengali, nominal, catatan").eq("periode", per).limit(20_000));
    const isianLama = new Map(((lama ?? []) as (Isian & { employee_id: string })[]).map((o) => [`${o.employee_id}|${o.kunci}`, o]));
    for (const b of rows) {
      const emp = slip.get(b.slip)!.employee_id, o = isianLama.get(`${emp}|${b.kunci}`);
      await tulisIsian(s, per, emp, { kunci: b.kunci, catatan: o?.catatan ?? null, pengali: b.pengali !== b.pengaliLama ? b.pengali : o?.pengali ?? null, nominal: b.nominal !== b.nominalLama ? b.nominal : b.pengali !== b.pengaliLama ? null : o?.nominal ?? null });
    }
    await hitungUlang(s, per, [...new Set(rows.map((b) => slip.get(b.slip)!.employee_id))]);
    return `${rows.length} angka diimpor dan slip dihitung ulang`;
  });
}

// ── Atur Slip Gaji ──
export async function simpanConfig(kunci: string, nilai: unknown): Promise<Hasil> {
  return jalankan(async (s) => {
    if (!isKunciConfig(kunci)) return tolak("Pengaturan tidak dikenal");
    let bersih;
    try { bersih = parseConfig(kunci, nilai); } catch (e) { return tolak(e instanceof Error ? e.message : "Isian belum lengkap"); }
    const akun = Object.entries(bersih).filter(([k]) => k.startsWith("akun")).map(([, v]) => String(v));
    const masalah = await akunTidakBisaDipakai(s, akun);
    if (masalah) tolak(masalah);
    if (kunci === "bpjs") {
      const b = bersih as ConfigBpjs, { data } = cek(await s.from("employee_payroll_profiles").select("bpjs_ump_provinsi, bpjs_basis_lain").or("bpjs_ump_provinsi.not.is.null,bpjs_basis_lain.not.is.null"));
      for (const p of (data ?? []) as { bpjs_ump_provinsi: string | null; bpjs_basis_lain: string | null }[])
        if ((p.bpjs_ump_provinsi && !b.ump.some((u) => u.provinsi === p.bpjs_ump_provinsi)) || (p.bpjs_basis_lain && !b.basisLain.some((x) => x.id === p.bpjs_basis_lain))) tolak("UMP atau basis yang dihapus masih dipakai di Pengali BPJS per Karyawan");
    }
    cek(await s.from("payroll_config").upsert({ kunci, nilai: bersih, updated_at: new Date().toISOString() }, { onConflict: "kunci" }));
    return "Pengaturan tersimpan. Berlaku saat slip di-generate berikutnya";
  });
}

export type KomponenIsian = { id: string | null; jenis: "tunjangan" | "potongan"; nama: string; tipe: TipeKomponen; nominal: number; kenaPajak: boolean; aturan: unknown };
export async function simpanKomponenSlip(i: KomponenIsian): Promise<Hasil> {
  return jalankan(async (s) => {
    const jenis = i.jenis === "tunjangan" || i.jenis === "potongan" ? i.jenis : tolak("Jenis komponen tidak dikenal");
    if (!TIPE_KOMPONEN.includes(i.tipe)) tolak("Tipe komponen wajib dipilih");
    if (i.tipe === "kehadiran" && jenis === "potongan") tolak("Tipe kehadiran hanya untuk pendapatan");
    let aturan;
    try { aturan = parseAturanKomponen(i.tipe, i.aturan); } catch (e) { return tolak(e instanceof Error ? e.message : "Aturan komponen belum lengkap"); }
    const shift = aturan.shift?.map((x) => x.id) ?? [];
    if (shift.length) {
      const { data } = cek(await s.from("work_shifts").select("id").in("id", shift).eq("is_libur", false));
      if (data?.length !== shift.length) tolak("Ada shift yang sudah tidak tersedia. Hapus barisnya lalu pilih lagi");
    }
    if (aturan.cara === "penuh" && !(uang(i.nominal) > 0)) tolak("Nominal hadir penuh harus lebih dari 0");
    const row = { nama: teks(i.nama, "Nama", 80), tipe: jenis, tipe_komponen: i.tipe, nominal: i.tipe === "output_berjenjang" || shift.length ? 0 : uang(i.nominal), kena_pajak: i.kenaPajak === true, aturan, calculation_basis: "fixed" };
    if (i.id) {
      const { data } = cek(await s.from("salary_components").update(row).eq("id", id(i.id)).eq("calculation_basis", "fixed").select("id"));
      if (!data?.length) tolak("Komponen omzet hanya bisa diubah di menu Komponen Gaji");
      return { pesan: "Komponen tersimpan", id: i.id };
    }
    const { data } = cek(await s.from("salary_components").insert(row).select("id").single(), "Nama komponen sudah dipakai");
    return { pesan: "Komponen ditambahkan", id: data!.id };
  });
}

export type SlipIsian = {
  id: string | null; nama: string; periodeTipe: "tetap" | "tidak_tetap"; jangka: string; tanggalMulai: number; cutoffHari: number | null; isiOtomatis: "thr" | "tunjangan_cuti" | null;
  komponen: { id: string; nominal: number | null; rate: number | null }[]; karyawan: string[];
};
export async function simpanSlip(i: SlipIsian): Promise<Hasil> {
  return jalankan(async (s) => {
    const nama = teks(i.nama, "Label slip gaji", 80), tetap = i.periodeTipe === "tetap";
    if (!tetap && i.periodeTipe !== "tidak_tetap") tolak("Periode wajib dipilih");
    if (tetap && i.jangka !== "1_bulanan") tolak("Jangka waktu selain 1 bulanan belum didukung perhitungan absensi, lembur, dan jurnal");
    if (!Number.isInteger(i.tanggalMulai) || i.tanggalMulai < 1 || i.tanggalMulai > 28) tolak("Tanggal mulai periode harus 1 sampai 28");
    if (i.cutoffHari !== null && (!Number.isInteger(i.cutoffHari) || i.cutoffHari < 1 || i.cutoffHari > 31)) tolak("Hari absensi terakhir harus 1 sampai 31");
    const komp = new Map((i.komponen ?? []).map((k) => [id(k.id, "Komponen"), { nominal: uangAtauKosong(k.nominal), rate_percent: uangAtauKosong(k.rate, "Persentase") }]));
    const isi = !tetap && (i.isiOtomatis === "thr" || i.isiOtomatis === "tunjangan_cuti") ? i.isiOtomatis : null;
    if (!tetap && !isi && !komp.size) tolak("Pilih minimal satu komponen");
    if (komp.size) {
      const { data } = cek(await s.from("salary_components").select("id, nama, calculation_basis, tipe_komponen").in("id", [...komp.keys()]));
      const m = (data ?? []) as { id: string; nama: string; calculation_basis: string; tipe_komponen: string }[];
      if (m.length !== komp.size) tolak("Ada komponen yang sudah tidak tersedia");
      const salah = !tetap && m.find((k) => k.calculation_basis === "net_turnover" || k.tipe_komponen === "kehadiran");
      if (salah) tolak(`Komponen "${salah.nama}" memakai kehadiran/omzet bulanan, jadi hanya bisa dipakai di slip tetap`);
    }
    const karyawan = tetap ? [...new Set((i.karyawan ?? []).map((x) => id(x, "Karyawan")))] : [];
    const row = { nama, periode_tipe: i.periodeTipe, jangka: "1_bulanan", tanggal_mulai: tetap ? i.tanggalMulai : 1, cutoff_hari: tetap ? i.cutoffHari : null, isi_otomatis: isi };
    let slipId = i.id ? id(i.id, "Slip") : "";
    const { data: lain } = cek(await s.from("payslip_templates").select("id, nama"));
    if (((lain ?? []) as { id: string; nama: string }[]).some((t) => t.id !== slipId && t.nama.trim().toLowerCase() === nama.toLowerCase())) tolak(`Label "${nama}" sudah dipakai slip lain`);
    if (slipId) cek(await s.from("payslip_templates").update(row).eq("id", slipId));
    else {
      const kode = `${nama.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "slip"}-${crypto.randomUUID().slice(0, 6)}`;
      slipId = cek(await s.from("payslip_templates").insert({ kode, ...row }).select("id").single()).data!.id;
    }
    if (komp.size) cek(await s.from("payslip_template_components").upsert([...komp].map(([component_id, v]) => ({ template_id: slipId, component_id, ...v })), { onConflict: "template_id,component_id" }));
    let buang = s.from("payslip_template_components").delete().eq("template_id", slipId);
    if (komp.size) buang = buang.not("component_id", "in", `(${[...komp.keys()].join(",")})`);
    cek(await buang);
    // Satu karyawan = satu slip tetap: dipilih di sini berarti pindah ke slip ini.
    let lepas = s.from("employee_payslip_templates").delete().eq("template_id", slipId);
    if (karyawan.length) lepas = lepas.not("employee_id", "in", `(${karyawan.join(",")})`);
    cek(await lepas);
    if (karyawan.length) cek(await s.from("employee_payslip_templates").upsert(karyawan.map((employee_id) => ({ employee_id, template_id: slipId, updated_at: new Date().toISOString() })), { onConflict: "employee_id" }));
    return { pesan: "Slip gaji tersimpan", id: slipId };
  });
}
export async function aktifkanSlip(slipId: string, aktif: boolean): Promise<Hasil> {
  return jalankan(async (s) => {
    const t = id(slipId, "Slip");
    if (!aktif) {
      const { count } = cek(await s.from("employee_payslip_templates").select("employee_id", { count: "exact", head: true }).eq("template_id", t));
      if (count) tolak(`Slip masih dipakai ${count} karyawan. Pindahkan dulu karyawannya`);
    }
    cek(await s.from("payslip_templates").update({ is_active: aktif }).eq("id", t));
    return aktif ? "Slip diaktifkan" : "Slip dinonaktifkan";
  });
}
