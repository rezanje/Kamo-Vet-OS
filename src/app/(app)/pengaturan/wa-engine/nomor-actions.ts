"use server";

// Nomor WA pengirim per cabang (14 Des 2026): sambung lewat scan barcode, cek status, putuskan, aktif/nonaktif.
// Semua panggilan ke server OpenWA terjadi di sini (server); kunci API tidak pernah sampai ke browser.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/master-guard";
import { namaSesiBaru, openWa, type SesiOpenWa } from "@/lib/openwa";
import { kirimTesDariSesi, nomorWa } from "@/lib/wa-provider";

const BACK = "/pengaturan/wa-engine?tab=nomor";
const PERAN = ["OWNER", "ADMIN", "ADMIN_UMUM"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Baris = { id: string; branch_id: string | null; session_id: string | null; session_name: string | null };

function balik(pesan: { error?: string; success?: string; scan?: string }): never {
  const q = new URLSearchParams();
  if (pesan.error) q.set("error", pesan.error);
  if (pesan.success) q.set("success", pesan.success);
  if (pesan.scan) q.set("scan", pesan.scan);
  revalidatePath("/pengaturan/wa-engine");
  redirect(`${BACK}${q.size ? `&${q}` : ""}`);
}

/** "pusat" atau id cabang aktif; selain itu ditolak. */
async function bacaLingkup(supabase: Db, formData: FormData) {
  const scope = String(formData.get("scope") ?? "");
  if (scope === "pusat") return { scope, branchId: null as string | null, kode: null as string | null };
  if (!UUID.test(scope)) balik({ error: "Cabang tidak dikenal." });
  const { data: cabang } = await supabase.from("branches").select("id, code, is_active").eq("id", scope).maybeSingle();
  if (!cabang?.is_active) balik({ error: "Cabang tidak ditemukan atau sudah nonaktif." });
  return { scope, branchId: cabang.id as string, kode: (cabang.code as string | null) ?? null };
}

async function bacaBaris(supabase: Db, branchId: string | null): Promise<Baris | null> {
  const q = supabase.from("wa_senders").select("id, branch_id, session_id, session_name");
  const { data, error } = await (branchId ? q.eq("branch_id", branchId) : q.is("branch_id", null)).maybeSingle();
  if (error) balik({ error: "Data nomor WA belum bisa dibaca. Coba lagi." });
  return (data as Baris | null) ?? null;
}

async function simpanBaris(supabase: Db, userId: string | null, branchId: string | null, baris: Baris | null, isi: Record<string, unknown>) {
  const payload = { ...isi, updated_at: new Date().toISOString(), updated_by: userId };
  const { error } = baris
    ? await supabase.from("wa_senders").update(payload).eq("id", baris.id)
    : await supabase.from("wa_senders").insert({ branch_id: branchId, ...payload });
  if (error) balik({ error: "Data nomor WA belum tersimpan. Coba lagi." });
}

const salinan = (s: SesiOpenWa) => ({ status: s.status.slice(0, 24) || "belum", phone: s.phone, last_error: s.lastError ?? null, checked_at: new Date().toISOString() });

async function userId(supabase: Db) {
  const { data } = await supabase.auth.getUser();
  return (data?.user?.id as string | undefined) ?? null;
}

/** Sambungkan / sambung ulang: siapkan sesi di server WA lalu tampilkan barcode. */
export async function sambungkanNomor(formData: FormData) {
  const supabase = await assertRole(BACK, "nomor WA", PERAN);
  const { scope, branchId, kode } = await bacaLingkup(supabase, formData);
  const uid = await userId(supabase);
  const baris = await bacaBaris(supabase, branchId);

  let sesi: SesiOpenWa | null = null;
  if (baris?.session_id) {
    const lama = await openWa.bacaSesi(baris.session_id);
    if (lama.ok) sesi = lama.data;
    else if (lama.status !== 404) balik({ error: lama.reason });
  }
  if (!sesi) {
    const baru = await openWa.buatSesi(namaSesiBaru(kode));
    if (!baru.ok) balik({ error: baru.reason });
    sesi = baru.data;
    await simpanBaris(supabase, uid, branchId, baris, { session_id: sesi.id, session_name: sesi.name, ...salinan(sesi) });
  }
  if (sesi.status === "ready") {
    await simpanBaris(supabase, uid, branchId, await bacaBaris(supabase, branchId), salinan(sesi));
    balik({ success: "tersambung" });
  }
  if (!["initializing", "qr_ready", "authenticating"].includes(sesi.status)) {
    const mulai = await openWa.mulaiSesi(sesi.id);
    if (!mulai.ok) balik({ error: mulai.reason });
  }
  balik({ scan: scope });
}

/** Setelah scan: baca status terbaru dari server WA dan simpan nomor yang tersambung. */
export async function cekNomor(formData: FormData) {
  const supabase = await assertRole(BACK, "nomor WA", PERAN);
  const { scope, branchId } = await bacaLingkup(supabase, formData);
  const baris = await bacaBaris(supabase, branchId);
  if (!baris?.session_id) balik({ error: "Nomor ini belum pernah disambungkan." });
  const sesi = await openWa.bacaSesi(baris.session_id);
  if (!sesi.ok) balik({ error: sesi.reason, scan: formData.get("dari_scan") ? scope : undefined });
  await simpanBaris(supabase, await userId(supabase), branchId, baris, salinan(sesi.data));
  if (sesi.data.status === "ready") balik({ success: "tersambung" });
  if (formData.get("dari_scan")) balik({ scan: scope });
  balik({ success: "dicek" });
}

/** Putuskan nomor dari server WA (HP-nya otomatis keluar dari perangkat tertaut). Sesi disimpan untuk sambung ulang. */
export async function putuskanNomor(formData: FormData) {
  const supabase = await assertRole(BACK, "nomor WA", PERAN);
  const { branchId } = await bacaLingkup(supabase, formData);
  const baris = await bacaBaris(supabase, branchId);
  if (!baris?.session_id) balik({ error: "Nomor ini belum pernah disambungkan." });
  const keluar = await openWa.logout(baris.session_id);
  // 400 = sesi memang sudah berhenti/terputus; 404 = sesi sudah tidak ada di server. Keduanya berarti sudah tidak tersambung.
  if (!keluar.ok && keluar.status !== 400 && keluar.status !== 404) balik({ error: keluar.reason });
  await simpanBaris(supabase, await userId(supabase), branchId, baris, {
    status: "disconnected", phone: null, checked_at: new Date().toISOString(), ...(keluar.ok || keluar.status === 400 ? {} : { session_id: null }),
  });
  balik({ success: "diputus" });
}

/** Aktif = nomor ini dipakai mengirim. Nonaktif = cabang ini sementara memakai nomor pusat. */
export async function aturAktifNomor(formData: FormData) {
  const supabase = await assertRole(BACK, "nomor WA", PERAN);
  const { branchId } = await bacaLingkup(supabase, formData);
  const baris = await bacaBaris(supabase, branchId);
  if (!baris) balik({ error: "Nomor ini belum pernah disambungkan." });
  await simpanBaris(supabase, await userId(supabase), branchId, baris, { is_active: formData.get("aktif") === "1" });
  balik({ success: "disimpan" });
}

/** Kirim satu pesan tes dari nomor ini ke nomor yang diketik (mis. nomor sendiri) untuk membuktikan nomor bisa mengirim. */
export async function kirimTesNomor(formData: FormData) {
  const supabase = await assertRole(BACK, "nomor WA", PERAN);
  const { branchId } = await bacaLingkup(supabase, formData);
  const baris = await bacaBaris(supabase, branchId);
  if (!baris?.session_id) balik({ error: "Nomor ini belum pernah disambungkan." });
  const tujuan = nomorWa(String(formData.get("tujuan") ?? ""));
  if (!tujuan) balik({ error: "Nomor tujuan tes tidak valid. Tulis nomor HP Indonesia, mis. 0812xxxx." });
  const sesi = await openWa.bacaSesi(baris.session_id);
  if (!sesi.ok) balik({ error: sesi.reason });
  if (sesi.data.status !== "ready") balik({ error: "Nomor ini sedang tidak tersambung. Sambungkan ulang dulu, lalu kirim tes." });
  const nama = branchId ? "cabang" : "Pusat";
  const menit = new Date().toISOString().slice(0, 16);
  const hasil = await kirimTesDariSesi(tujuan, `Tes WA dari KAMO (nomor ${nama}). Kalau pesan ini masuk, berarti nomor ini sudah bisa mengirim. Abaikan saja ya.`,
    baris.session_id, { idempotencyKey: `tes-${baris.session_id}-${tujuan}-${menit}` });
  if (!hasil.ok) balik({ error: `Pesan tes gagal: ${hasil.reason ?? "tanpa keterangan"}` });
  balik({ success: "tes" });
}
