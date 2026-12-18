// Pengirim WhatsApp KAMO: OpenWA (self-host di VPS) dengan Fonnte sebagai cadangan (keputusan Reza, 29 Nov 2026).
// Sejak 14 Des 2026 tiap cabang bisa punya nomor WA sendiri: nomor disambungkan lewat scan barcode di Pengaturan → WA Engine →
// Nomor WA (tabel wa_senders). Cabang tanpa nomor memakai nomor pusat.
//
// Dipilih lewat env (kunci tidak disimpan di database):
//   WA_PROVIDER         "openwa" | "fonnte" (bawaan "fonnte" supaya perilaku lama tidak berubah sebelum OpenWA siap)
//   OPENWA_URL          alamat server OpenWA, mis. https://wa.contoh.id (tanpa /api di belakang)
//   OPENWA_API_KEY      kunci API OpenWA (peran OPERATOR ke atas), dikirim sebagai header X-API-Key
//   OPENWA_SESSION_ID   (opsional, cara lama) id sesi cadangan terakhir bila tidak ada nomor pusat/cabang di wa_senders
//   WA_FALLBACK_FONNTE  "false" untuk mematikan cadangan Fonnte (bawaan: cadangan aktif bila FONNTE_TOKEN ada)
//   FONNTE_TOKEN        token Fonnte (cadangan)
//
// API OpenWA (github.com/rmyndharis/OpenWA, diperiksa di v0.32.1):
//   POST {OPENWA_URL}/api/sessions/{OPENWA_SESSION_ID}/messages/send-text
//   header X-API-Key, Idempotency-Key (opsional); body {"chatId":"628xx@c.us","text":"..."}; sukses HTTP 201 {"messageId","timestamp"}.
//
// Cadangan Fonnte HANYA bila OpenWA pasti tidak mengirim (belum dikonfigurasi, menolak dengan status HTTP, atau server tidak bisa
// dihubungi sama sekali). Bila hasilnya tidak pasti (waktu habis / koneksi putus di tengah jalan) TIDAK dialihkan, supaya pelanggan
// tidak menerima pesan dobel dari dua nomor.
import { sendWA as kirimFonnte } from "./fonnte";

export type WaProvider = "openwa" | "fonnte";
export type WaKirim = { ok: boolean; reason?: string; provider?: WaProvider; messageId?: string | null; sessionId?: string | null; fallbackFrom?: WaProvider };

const OPENWA_TIMEOUT_MS = 20_000; // OpenWA menahan kiriman ±5 detik untuk simulasi mengetik.
const TIDAK_TERJANGKAU = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"]);

/** 08xx / +62xx / 62xx → 62xx; null bila bukan nomor HP Indonesia yang masuk akal. */
export function nomorWa(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "").replace(/^0/, "62");
  return /^628\d{7,12}$/.test(digits) ? digits : null;
}

export function pilihanProvider(env: NodeJS.ProcessEnv = process.env): WaProvider {
  return String(env.WA_PROVIDER ?? "").trim().toLowerCase() === "openwa" ? "openwa" : "fonnte";
}

function konfigurasiOpenWa(env: NodeJS.ProcessEnv) {
  const url = String(env.OPENWA_URL ?? "").trim().replace(/\/+$/, "").replace(/\/api$/, "");
  const key = String(env.OPENWA_API_KEY ?? "").trim();
  const session = String(env.OPENWA_SESSION_ID ?? "").trim();
  const kurang = [!url && "OPENWA_URL", !key && "OPENWA_API_KEY"].filter(Boolean) as string[];
  return { url, key, session, kurang };
}

function cadanganAktif(env: NodeJS.ProcessEnv) {
  return String(env.WA_FALLBACK_FONNTE ?? "").trim().toLowerCase() !== "false" && !!String(env.FONNTE_TOKEN ?? "").trim();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/**
 * Urutan sesi OpenWA untuk satu pesan (nomor WA per cabang, 14 Des 2026): nomor cabang itu → nomor pusat → OPENWA_SESSION_ID
 * (cara lama, satu nomor dari env). Hanya baris aktif yang punya id sesi. Gagal membaca tabel = pakai env saja (tidak menebak).
 */
export async function sesiPengirim(db: Db | undefined, branchId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const urut: string[] = [];
  if (db) {
    if (branchId && !/^[0-9a-f-]{36}$/i.test(branchId)) branchId = null;
    try {
      const { data, error } = await db.from("wa_senders").select("branch_id, session_id, is_active")
        .or(branchId ? `branch_id.is.null,branch_id.eq.${branchId}` : "branch_id.is.null");
      if (!error && Array.isArray(data)) {
        const rows = (data as { branch_id: string | null; session_id: string | null; is_active: boolean }[]).filter((r) => r.is_active && r.session_id);
        const cabang = branchId ? rows.find((r) => r.branch_id === branchId) : undefined;
        const pusat = rows.find((r) => r.branch_id === null);
        for (const r of [cabang, pusat]) if (r?.session_id) urut.push(r.session_id);
      }
    } catch { /* tabel belum ada / jaringan: lanjut dengan env */ }
  }
  const lama = konfigurasiOpenWa(env).session;
  if (lama) urut.push(lama);
  return [...new Set(urut)];
}

/** Ringkasan untuk layar pengaturan — tanpa membuka rahasia. */
export function statusPengirimWa(env: NodeJS.ProcessEnv = process.env) {
  const provider = pilihanProvider(env);
  const openwa = konfigurasiOpenWa(env);
  const fonnteSiap = !!String(env.FONNTE_TOKEN ?? "").trim();
  // Nomor pengirim per cabang disambungkan dari layar (tabel wa_senders); env cukup alamat + kunci server.
  const utamaSiap = provider === "openwa" ? openwa.kurang.length === 0 : fonnteSiap;
  return {
    provider, utamaSiap,
    kurang: provider === "openwa" ? openwa.kurang : fonnteSiap ? [] : ["FONNTE_TOKEN"],
    cadangan: provider === "openwa" && cadanganAktif(env),
    alamat: provider === "openwa" && openwa.url ? openwa.url.replace(/^(https?:\/\/[^/]+).*$/, "$1") : null,
  };
}

type HasilOpenWa = WaKirim & { pastiTidakTerkirim: boolean; serverTakTerjangkau?: boolean };

async function kirimOpenWa(target: string, message: string, cfg: ReturnType<typeof konfigurasiOpenWa>, session: string, idempotencyKey?: string): Promise<HasilOpenWa> {
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/api/sessions/${encodeURIComponent(session)}/messages/send-text`, {
      method: "POST",
      headers: { "X-API-Key": cfg.key, "Content-Type": "application/json", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey.slice(0, 200) } : {}) },
      body: JSON.stringify({ chatId: `${target}@c.us`, text: message }),
      signal: AbortSignal.timeout(OPENWA_TIMEOUT_MS),
    });
  } catch (error) {
    const code = String((error as { cause?: { code?: unknown } })?.cause?.code ?? "");
    if (TIDAK_TERJANGKAU.has(code)) return { ok: false, provider: "openwa", sessionId: session, pastiTidakTerkirim: true, serverTakTerjangkau: true, reason: `Server OpenWA tidak bisa dihubungi (${code})` };
    return { ok: false, provider: "openwa", sessionId: session, pastiTidakTerkirim: false,
      reason: "Hasil kiriman OpenWA belum pasti (waktu habis/koneksi putus). Periksa riwayat chat di nomor pengirim sebelum mengirim ulang." };
  }
  const body = (await res.json().catch(() => ({}))) as { messageId?: unknown; message?: unknown; code?: unknown };
  if (res.status >= 200 && res.status < 300 && typeof body.messageId === "string" && body.messageId) {
    return { ok: true, provider: "openwa", sessionId: session, pastiTidakTerkirim: false, messageId: body.messageId };
  }
  if (res.status >= 200 && res.status < 300) {
    return { ok: false, provider: "openwa", sessionId: session, pastiTidakTerkirim: false, reason: "OpenWA menjawab tanpa id pesan; status kiriman belum pasti." };
  }
  const detail = Array.isArray(body.message) ? body.message.join("; ") : typeof body.message === "string" ? body.message : "";
  return { ok: false, provider: "openwa", sessionId: session, pastiTidakTerkirim: true,
    reason: `OpenWA menolak (HTTP ${res.status}${typeof body.code === "string" ? ` ${body.code}` : ""})${detail ? `: ${detail.slice(0, 200)}` : ""}` };
}

/**
 * Kirim tes dari SATU nomor tertentu (tombol "Kirim tes" di Pengaturan → WA Engine → Nomor WA). Tidak pindah ke nomor lain dan
 * tidak memakai cadangan Fonnte: tujuannya membuktikan nomor itu sendiri bisa mengirim, tidak peduli "Dipakai kirim" aktif/tidak.
 */
export async function kirimTesDariSesi(phone: string, message: string, sessionId: string, opts: { idempotencyKey?: string; env?: NodeJS.ProcessEnv } = {}): Promise<WaKirim> {
  const target = nomorWa(phone);
  if (!target) return { ok: false, reason: "Nomor tujuan tidak valid. Tulis nomor HP Indonesia, mis. 0812xxxx." };
  const cfg = konfigurasiOpenWa(opts.env ?? process.env);
  if (cfg.kurang.length) return { ok: false, reason: `Server WA belum dikonfigurasi (${cfg.kurang.join(", ")}).`, provider: "openwa" };
  const h = await kirimOpenWa(target, message, cfg, sessionId, opts.idempotencyKey);
  return { ok: h.ok, reason: h.reason, provider: "openwa", messageId: h.messageId ?? null, sessionId };
}

/**
 * Kirim satu pesan WA. Dengan OpenWA, pengirimnya nomor WA cabang `branchId` (bila tersambung & aktif), lalu nomor pusat, lalu
 * OPENWA_SESSION_ID. Pindah ke nomor berikutnya HANYA bila nomor sebelumnya pasti menolak (mis. belum tersambung); hasil tidak pasti
 * tidak pernah dicoba ulang lewat nomor lain supaya pelanggan tidak menerima pesan dobel. `idempotencyKey` diteruskan ke OpenWA.
 */
export async function kirimWA(phone: string, message: string, opts: { idempotencyKey?: string; env?: NodeJS.ProcessEnv; db?: Db; branchId?: string | null } = {}): Promise<WaKirim> {
  const env = opts.env ?? process.env;
  const target = nomorWa(phone);
  if (!target) return { ok: false, reason: "Nomor WhatsApp pelanggan tidak valid" };
  if (pilihanProvider(env) === "fonnte") return { ...(await kirimFonnte(target, message, env.FONNTE_TOKEN)), provider: "fonnte" };
  const cfg = konfigurasiOpenWa(env);
  const sesi = cfg.kurang.length ? [] : await sesiPengirim(opts.db, opts.branchId, env);
  const alasan: string[] = [];
  if (cfg.kurang.length) alasan.push(`OpenWA belum dikonfigurasi (${cfg.kurang.join(", ")})`);
  else if (!sesi.length) alasan.push("Belum ada nomor WA pengirim yang tersambung (Pengaturan → WA Engine → Nomor WA)");
  let terakhir: HasilOpenWa | null = null;
  for (const session of sesi) {
    terakhir = await kirimOpenWa(target, message, cfg, session, opts.idempotencyKey);
    if (terakhir.ok || !terakhir.pastiTidakTerkirim) {
      return { ok: terakhir.ok, reason: terakhir.reason, provider: "openwa", messageId: terakhir.messageId ?? null, sessionId: session };
    }
    alasan.push(terakhir.reason ?? "ditolak");
    if (terakhir.serverTakTerjangkau) break; // satu server untuk semua nomor: tidak ada gunanya mencoba nomor lain
  }
  const reason = alasan.join("; ");
  if (!cadanganAktif(env)) return { ok: false, reason, provider: "openwa", messageId: null, sessionId: terakhir?.sessionId ?? null };
  const cadangan = await kirimFonnte(target, message, env.FONNTE_TOKEN);
  return { ...cadangan, provider: "fonnte", fallbackFrom: "openwa",
    reason: cadangan.ok ? undefined : `${reason}; cadangan Fonnte juga gagal: ${cadangan.reason ?? "tanpa keterangan"}` };
}
