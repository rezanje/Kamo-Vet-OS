"use server";

// Aksi server OKR. Penolakan DIKEMBALIKAN lewat alamat (?error=...): galat yang dilempar disamarkan Next.js di produksi.
// Hak sebenarnya (okr.lihat / okr.kelola, PIC hanya status+report tugas sendiri, Admin Online ditolak) ditegakkan database; di sini hanya merapikan isian.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adalahTanggal, adalahUuid, awalBulan, bacaAngka, kembaliAman, pesanOkr, STATUS_TUGAS, UNIT_OKR, validasiItem, validasiTugas } from "@/lib/okr";

const teks = (f: FormData, k: string): string => String(f.get(k) ?? "").trim();
const uuidOf = (f: FormData, k: string): string | null => { const v = teks(f, k); return adalahUuid(v) ? v : null; };

function pindah(kembali: string, kv: { error?: string; success?: string }): never {
  const [path, query = ""] = kembali.split("?");
  const q = new URLSearchParams(query);
  q.delete("error"); q.delete("success");
  if (kv.error) q.set("error", kv.error);
  if (kv.success) q.set("success", kv.success);
  revalidatePath("/okr");
  redirect(`${path}${q.toString() ? `?${q}` : ""}`);
}

type Hasil = { data: unknown; error: { message: string } | null };
async function panggil(nama: string, args: Record<string, unknown>): Promise<Hasil> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { data: null, error: { message: "Sesi berakhir. Masuk lagi." } };
  const r = await supabase.rpc(nama, args);
  return { data: r.data, error: r.error ? { message: r.error.message } : null };
}

/** Isian Objective/KR (form yang sama) → data untuk okr_*_simpan. Mengembalikan galat Indonesia atau data. */
function bacaIsian(f: FormData, bulan: string): { galat: string } | { data: Record<string, unknown> } {
  const metricKey = teks(f, "sumber") === "otomatis" ? teks(f, "metric_key") : "";
  if (teks(f, "sumber") === "otomatis" && !metricKey) return { galat: "Pilih metrik dari katalog, atau pilih sumber nilai Manual." };
  const cabang = metricKey ? f.getAll("cabang").map(String).filter(Boolean) : [];
  const start = bacaAngka(teks(f, "start")), target = bacaAngka(teks(f, "target")), param = metricKey ? bacaAngka(teks(f, "param")) : null;
  const dari = metricKey ? teks(f, "dari") : "", sampai = metricKey ? teks(f, "sampai") : "";
  const galat = validasiItem({ nama: teks(f, "nama"), satuan: teks(f, "satuan"), arah: teks(f, "arah"), jenis: teks(f, "jenis"), start, target, metricKey, cabang, param, dari, sampai }, bulan);
  if (galat) return { galat };
  const pic = teks(f, "pic");
  if (pic && !adalahUuid(pic)) return { galat: "Pilihan PIC tidak valid." };
  const picLabel = teks(f, "pic_label");
  if (picLabel.length > 100) return { galat: "Nama PIC (teks) paling panjang 100 karakter." };
  return {
    data: {
      nama: teks(f, "nama"), satuan: teks(f, "satuan"), arah: teks(f, "arah"), jenis: teks(f, "jenis"), start_value: start, target_value: target,
      metric_key: metricKey || null, metric_cabang_ids: metricKey && cabang.length ? cabang : null, metric_param: param, periode_dari: dari || null, periode_sampai: sampai || null,
      pic_user_id: pic || null, pic_label: picLabel || null,
    },
  };
}

export async function simpanObjective(formData: FormData): Promise<void> {
  const id = uuidOf(formData, "id"), key = uuidOf(formData, "request_key"), bulan = awalBulan(teks(formData, "bulan"));
  const kembali = kembaliAman(formData.get("kembali"));
  if (!key || !bulan) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  const unit = teks(formData, "unit");
  if (!id && !(UNIT_OKR as readonly string[]).includes(unit)) pindah(kembali, { error: "Pilih unit Objective." });
  const isi = bacaIsian(formData, bulan as string);
  if ("galat" in isi) pindah(kembali, { error: isi.galat });
  const data = { ...(isi as { data: Record<string, unknown> }).data, ...(id ? {} : { bulan, unit }) };
  const r = await panggil("okr_objective_simpan", { p_id: id, p_data: data, p_alasan: teks(formData, "alasan") || null, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  const baru = (r.data as { id?: string } | null)?.id;
  if (!baru) pindah(kembali, { error: "Belum terkonfirmasi tersimpan. Periksa daftar sebelum mengulang." });
  pindah(`/okr/objective/${baru}`, { success: id ? "Objective disimpan." : "Objective dibuat. Tambahkan Key Result di bawah." });
}

export async function simpanKr(formData: FormData): Promise<void> {
  const id = uuidOf(formData, "id"), induk = uuidOf(formData, "induk"), key = uuidOf(formData, "request_key"), bulan = awalBulan(teks(formData, "bulan"));
  const kembali = kembaliAman(formData.get("kembali"));
  if (!key || !bulan || (!id && !induk)) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  const isi = bacaIsian(formData, bulan as string);
  if ("galat" in isi) pindah(kembali, { error: isi.galat });
  const r = await panggil("okr_kr_simpan", { p_id: id, p_objective_id: id ? null : induk, p_data: (isi as { data: Record<string, unknown> }).data, p_alasan: teks(formData, "alasan") || null, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  const baru = (r.data as { id?: string } | null)?.id;
  if (!baru) pindah(kembali, { error: "Belum terkonfirmasi tersimpan. Periksa daftar sebelum mengulang." });
  pindah(`/okr/kr/${baru}`, { success: id ? "Key Result disimpan." : "Key Result dibuat." });
}

export async function simpanTugas(formData: FormData): Promise<void> {
  const id = uuidOf(formData, "id"), kr = uuidOf(formData, "kr_id"), key = uuidOf(formData, "request_key");
  const kembali = kembaliAman(formData.get("kembali"));
  if (!key || !kr) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  const status = teks(formData, "status") || "Belum", deadline = teks(formData, "deadline"), nilai = bacaAngka(teks(formData, "nilai"));
  const sempit = teks(formData, "mode") === "pic"; // PIC biasa: hanya status + report
  const data: Record<string, unknown> = { status, report: teks(formData, "report") || null };
  if (!sempit) {
    const galat = validasiTugas(teks(formData, "judul"), status, deadline, nilai);
    if (galat) pindah(kembali, { error: galat });
    const pic = teks(formData, "pic");
    if (pic && !adalahUuid(pic)) pindah(kembali, { error: "Pilihan PIC tidak valid." });
    Object.assign(data, { judul: teks(formData, "judul"), deadline: deadline || null, nilai_aktivitas: nilai, pic_user_id: pic || null, pic_label: teks(formData, "pic_label") || null });
  } else if (!(STATUS_TUGAS as readonly string[]).includes(status)) pindah(kembali, { error: "Status tidak dikenal." });
  if (typeof data.deadline === "string" && !adalahTanggal(data.deadline)) pindah(kembali, { error: "Tenggat tidak valid." });
  const r = await panggil("okr_tugas_simpan", { p_id: id, p_kr_id: id ? null : kr, p_data: data, p_alasan: teks(formData, "alasan") || null, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  pindah(kembali, { success: id ? "Tugas disimpan." : "Tugas ditambahkan." });
}

export async function arsipkan(formData: FormData): Promise<void> {
  const tipe = teks(formData, "tipe"), id = uuidOf(formData, "id"), key = uuidOf(formData, "request_key");
  const kembali = kembaliAman(formData.get("kembali"));
  if (!id || !key || !["objective", "kr", "tugas"].includes(tipe)) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  const pulih = teks(formData, "pulihkan") === "1";
  const r = await panggil("okr_arsip", { p_tipe: tipe, p_id: id, p_arsip: !pulih, p_alasan: teks(formData, "alasan") || null, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  pindah(kembali, { success: pulih ? "Dipulihkan dari arsip." : "Diarsipkan (riwayat tetap tersimpan, bisa dipulihkan)." });
}

export async function simpanNilaiManual(formData: FormData): Promise<void> {
  const tipe = teks(formData, "tipe"), id = uuidOf(formData, "id"), key = uuidOf(formData, "request_key");
  const kembali = kembaliAman(formData.get("kembali"));
  if (!id || !key || !["objective", "kr"].includes(tipe)) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  const hapus = teks(formData, "hapus") === "1";
  const nilai = hapus ? null : bacaAngka(teks(formData, "nilai"));
  if (!hapus && (nilai === null || Number.isNaN(nilai))) pindah(kembali, { error: "Isi nilai manual dengan angka yang valid, atau pakai tombol Kembali ke otomatis." });
  const r = await panggil("okr_nilai_manual", { p_tipe: tipe, p_id: id, p_nilai: nilai, p_catatan: teks(formData, "catatan") || null, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  pindah(kembali, { success: hapus ? "Nilai manual dihapus; kembali memakai nilai sistem." : "Nilai manual disimpan." });
}

export async function perbaruiBulan(formData: FormData): Promise<void> {
  const bulan = awalBulan(teks(formData, "bulan")), key = uuidOf(formData, "request_key");
  const kembali = kembaliAman(formData.get("kembali"));
  if (!bulan || !key) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  const r = await panggil("okr_perbarui", { p_bulan: bulan, p_ids: null, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  const h = (r.data ?? {}) as { diperbarui?: number; belum_ada_data?: number; dilewati?: number };
  pindah(kembali, { success: `Diperbarui dari data sistem: ${h.diperbarui ?? 0} item${h.belum_ada_data ? `, ${h.belum_ada_data} belum ada data` : ""}${h.dilewati ? `, ${h.dilewati} dilewati (periode belum mulai)` : ""}.` });
}

/** Dipanggil otomatis sekali per hari dari halaman (tanpa pindah halaman). Gagal diam-diam bila akun tidak boleh (mis. tidak melihat semua cabang). */
export async function perbaruiOtomatis(bulan: string): Promise<{ ok: boolean; diperbarui?: number }> {
  const b = awalBulan(bulan);
  if (!b) return { ok: false };
  const r = await panggil("okr_perbarui", { p_bulan: b, p_ids: null, p_request_key: crypto.randomUUID() });
  if (r.error) return { ok: false };
  revalidatePath("/okr");
  return { ok: true, diperbarui: Number((r.data as { diperbarui?: number } | null)?.diperbarui ?? 0) };
}

type ItemSalin = { objective_id: string; start_value: number | null; target_value: number | null; krs: { kr_id: string; start_value: number | null; target_value: number | null; tugas: boolean }[] };

export async function salinBulan(formData: FormData): Promise<void> {
  const dari = awalBulan(teks(formData, "dari")), tujuan = awalBulan(teks(formData, "ke")), key = uuidOf(formData, "request_key");
  const kembali = kembaliAman(formData.get("kembali"));
  if (!dari || !tujuan || !key) pindah(kembali, { error: "Muat ulang halaman lalu coba lagi." });
  if (dari === tujuan) pindah(kembali, { error: "Bulan tujuan harus berbeda dari bulan asal." });
  const items: ItemSalin[] = [];
  for (const oid of formData.getAll("obj").map(String)) {
    if (!adalahUuid(oid)) continue;
    const s = bacaAngka(teks(formData, `start_${oid}`)), t = bacaAngka(teks(formData, `target_${oid}`));
    if (Number.isNaN(s) || Number.isNaN(t)) pindah(kembali, { error: "Ada nilai awal/target Objective yang bukan angka." });
    const krs: ItemSalin["krs"] = [];
    for (const kid of formData.getAll(`kr_${oid}`).map(String)) {
      if (!adalahUuid(kid)) continue;
      const ks = bacaAngka(teks(formData, `start_${kid}`)), kt = bacaAngka(teks(formData, `target_${kid}`));
      if (Number.isNaN(ks) || Number.isNaN(kt)) pindah(kembali, { error: "Ada nilai awal/target Key Result yang bukan angka." });
      krs.push({ kr_id: kid, start_value: ks, target_value: kt, tugas: teks(formData, `tugas_${kid}`) === "1" });
    }
    items.push({ objective_id: oid, start_value: s, target_value: t, krs });
  }
  if (items.length === 0) pindah(kembali, { error: "Pilih minimal satu Objective untuk disalin." });
  const r = await panggil("okr_salin_bulan", { p_dari: dari, p_ke: tujuan, p_items: items, p_request_key: key });
  if (r.error) pindah(kembali, { error: pesanOkr(r.error.message) });
  const h = (r.data ?? {}) as { objective?: number; kr?: number; tugas?: number; sudah_ada?: number };
  pindah(`/okr?bulan=${(tujuan as string).slice(0, 7)}`, { success: `Disalin ke bulan baru: ${h.objective ?? 0} Objective, ${h.kr ?? 0} Key Result, ${h.tugas ?? 0} tugas${h.sudah_ada ? ` (${h.sudah_ada} sudah ada sebelumnya)` : ""}.` });
}
