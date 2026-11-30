"use server";

// Tulis OKR: semua lewat fungsi database okr_simpan / okr_hapus (peran & isian ditegakkan di sana). Sesudah simpan kembali ke tab asal.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bacaAngkaIsian, bacaSumber, rapikanPic, STATUS_TUGAS, validasiTautan } from "@/lib/okr";
import { hapusOkr, periksaSesiOkr, simpanOkr, type JenisOkr } from "@/lib/okr-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const teks = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const idAtauNull = (v: string) => (UUID.test(v) ? v : null);

function kembali(f: FormData, tambahan: Record<string, string>): never {
  const q = new URLSearchParams();
  for (const k of ["tahun", "bulan", "tab", "pic", "status", "kr"]) {
    const v = teks(f, `_${k}`);
    if (v) q.set(k, v);
  }
  for (const [k, v] of Object.entries(tambahan)) if (v) q.set(k, v);
  redirect(`/laporan/okr?${q.toString()}`);
}

function angka(f: FormData, k: string, label: string, galat: string[]): string {
  const n = bacaAngkaIsian(f.get(k));
  if (n !== null && Number.isNaN(n)) { galat.push(`${label} harus berupa angka.`); return ""; }
  return n === null ? "" : String(n);
}

async function sesi() {
  const supabase = await createClient();
  const s = await periksaSesiOkr(supabase);
  return s.ok ? supabase : null;
}

async function selesai(f: FormData, hasil: { ok: true } | { ok: false; pesan: string }, pesanOk: string, ulangUbah?: string): Promise<never> {
  if (!hasil.ok) kembali(f, { galat: hasil.pesan, ...(ulangUbah ? { ubah: ulangUbah } : {}) });
  revalidatePath("/laporan/okr");
  kembali(f, { pesan: pesanOk });
}

export async function simpanObjectiveAksi(f: FormData) {
  const supabase = await sesi();
  if (!supabase) kembali(f, { galat: "Akun ini tidak berhak mengubah OKR." });
  const id = idAtauNull(teks(f, "id"));
  const galat: string[] = [];
  const data = {
    tahun: teks(f, "tahun"), bulan: teks(f, "bulan"), unit: teks(f, "unit"), objective: teks(f, "objective"),
    nilai_awal: angka(f, "nilai_awal", "Start value", galat), target: angka(f, "target", "Target value", galat),
    nilai_manual: angka(f, "nilai_manual", "Current value", galat), sumber: bacaSumber(teks(f, "sumber")), urutan: teks(f, "urutan") || "0",
  };
  if (!data.unit || !data.objective) galat.push("Unit dan objective wajib diisi.");
  if (galat.length) kembali(f, { galat: galat.join(" "), ubah: id ?? "baru" });
  const hasil = await simpanOkr(supabase, "objective", id, data);
  // Objective baru/dipindah bulan: tampilkan bulan tujuannya.
  if (hasil.ok) { f.set("_tahun", data.tahun); f.set("_bulan", data.bulan); }
  await selesai(f, hasil, id ? "Objective disimpan." : "Objective ditambahkan.", id ?? "baru");
}

export async function simpanKrAksi(f: FormData) {
  const supabase = await sesi();
  if (!supabase) kembali(f, { galat: "Akun ini tidak berhak mengubah OKR." });
  const id = idAtauNull(teks(f, "id"));
  const galat: string[] = [];
  const data = {
    objective_id: idAtauNull(teks(f, "objective_id")) ?? "", unit: teks(f, "unit"), key_result: teks(f, "key_result"),
    nilai_awal: angka(f, "nilai_awal", "Start value", galat), target: angka(f, "target", "Target value", galat),
    nilai_manual: angka(f, "nilai_manual", "Current value", galat), sumber: bacaSumber(teks(f, "sumber")), urutan: teks(f, "urutan") || "0",
  };
  if (!data.objective_id) galat.push("Pilih objective induknya.");
  if (!data.unit || !data.key_result) galat.push("Unit dan key result wajib diisi.");
  if (galat.length) kembali(f, { galat: galat.join(" "), ubah: id ?? "baru" });
  await selesai(f, await simpanOkr(supabase, "kr", id, data), id ? "Key result disimpan." : "Key result ditambahkan.", id ?? "baru");
}

export async function simpanTugasAksi(f: FormData) {
  const supabase = await sesi();
  if (!supabase) kembali(f, { galat: "Akun ini tidak berhak mengubah OKR." });
  const id = idAtauNull(teks(f, "id"));
  const galat: string[] = [];
  const status = teks(f, "status");
  const tautan = validasiTautan(teks(f, "tautan"));
  const tenggat = teks(f, "tenggat");
  if (tautan === "") galat.push("Link bukti harus diawali http:// atau https://.");
  if (!(STATUS_TUGAS as readonly string[]).includes(status)) galat.push("Pilih status tugas.");
  if (tenggat && !/^\d{4}-\d{2}-\d{2}$/.test(tenggat)) galat.push("Tanggal deadline tidak valid.");
  const data = {
    tahun: teks(f, "tahun"), bulan: teks(f, "bulan"), key_result_id: idAtauNull(teks(f, "key_result_id")) ?? "",
    tugas: teks(f, "tugas"), pic: rapikanPic(teks(f, "pic")) ?? "", status, tenggat, tenggat_teks: teks(f, "tenggat_teks"),
    laporan: teks(f, "laporan"), tautan: tautan ?? "", urutan: teks(f, "urutan") || "0",
  };
  if (!data.tugas) galat.push("Isi tugas / aktivitas wajib diisi.");
  if (galat.length) kembali(f, { galat: galat.join(" "), ubah: id ?? "baru" });
  await selesai(f, await simpanOkr(supabase, "tugas", id, data), id ? "Tugas disimpan." : "Tugas ditambahkan.", id ?? "baru");
}

/** Ganti status satu tugas langsung dari daftar (tanpa membuka form). */
export async function ubahStatusAksi(f: FormData) {
  const supabase = await sesi();
  if (!supabase) kembali(f, { galat: "Akun ini tidak berhak mengubah OKR." });
  const id = idAtauNull(teks(f, "id"));
  const status = teks(f, "status");
  if (!id || !(STATUS_TUGAS as readonly string[]).includes(status)) kembali(f, { galat: "Status tugas tidak valid." });
  await selesai(f, await simpanOkr(supabase, "tugas", id, { status }), `Status diubah menjadi "${status}".`);
}

export async function hapusAksi(f: FormData) {
  const supabase = await sesi();
  if (!supabase) kembali(f, { galat: "Akun ini tidak berhak mengubah OKR." });
  const id = idAtauNull(teks(f, "id"));
  const jenis = teks(f, "jenis") as JenisOkr;
  if (!id || !["objective", "kr", "tugas"].includes(jenis)) kembali(f, { galat: "Baris yang dihapus tidak dikenal." });
  const label = jenis === "objective" ? "Objective" : jenis === "kr" ? "Key result" : "Tugas";
  await selesai(f, await hapusOkr(supabase, jenis, id), `${label} dihapus.`);
}
