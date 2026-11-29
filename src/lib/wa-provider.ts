// Pengirim WhatsApp KAMO: OpenWA (self-host, mesin whatsapp-web.js) dengan Fonnte sebagai cadangan (keputusan Reza, 29 Nov 2026).
//
// Dipilih lewat env (tidak ada rahasia di database):
//   WA_PROVIDER         "openwa" | "fonnte" (bawaan "fonnte" supaya perilaku lama tidak berubah sebelum OpenWA siap)
//   OPENWA_URL          alamat server OpenWA, mis. https://wa.contoh.id (tanpa /api di belakang)
//   OPENWA_API_KEY      kunci API OpenWA (peran OPERATOR ke atas), dikirim sebagai header X-API-Key
//   OPENWA_SESSION_ID   id (UUID) sesi WhatsApp di OpenWA — BUKAN nama sesi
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
export type WaKirim = { ok: boolean; reason?: string; provider?: WaProvider; messageId?: string | null; fallbackFrom?: WaProvider };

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
  const kurang = [!url && "OPENWA_URL", !key && "OPENWA_API_KEY", !session && "OPENWA_SESSION_ID"].filter(Boolean) as string[];
  return { url, key, session, kurang };
}

function cadanganAktif(env: NodeJS.ProcessEnv) {
  return String(env.WA_FALLBACK_FONNTE ?? "").trim().toLowerCase() !== "false" && !!String(env.FONNTE_TOKEN ?? "").trim();
}

/** Ringkasan untuk layar pengaturan — tanpa membuka rahasia. */
export function statusPengirimWa(env: NodeJS.ProcessEnv = process.env) {
  const provider = pilihanProvider(env);
  const openwa = konfigurasiOpenWa(env);
  const fonnteSiap = !!String(env.FONNTE_TOKEN ?? "").trim();
  const utamaSiap = provider === "openwa" ? openwa.kurang.length === 0 : fonnteSiap;
  return {
    provider, utamaSiap,
    kurang: provider === "openwa" ? openwa.kurang : fonnteSiap ? [] : ["FONNTE_TOKEN"],
    cadangan: provider === "openwa" && cadanganAktif(env),
    alamat: provider === "openwa" && openwa.url ? openwa.url.replace(/^(https?:\/\/[^/]+).*$/, "$1") : null,
  };
}

type HasilOpenWa = WaKirim & { pastiTidakTerkirim: boolean };

async function kirimOpenWa(target: string, message: string, env: NodeJS.ProcessEnv, idempotencyKey?: string): Promise<HasilOpenWa> {
  const cfg = konfigurasiOpenWa(env);
  if (cfg.kurang.length) return { ok: false, provider: "openwa", pastiTidakTerkirim: true, reason: `OpenWA belum dikonfigurasi (${cfg.kurang.join(", ")})` };
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/api/sessions/${encodeURIComponent(cfg.session)}/messages/send-text`, {
      method: "POST",
      headers: { "X-API-Key": cfg.key, "Content-Type": "application/json", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey.slice(0, 200) } : {}) },
      body: JSON.stringify({ chatId: `${target}@c.us`, text: message }),
      signal: AbortSignal.timeout(OPENWA_TIMEOUT_MS),
    });
  } catch (error) {
    const code = String((error as { cause?: { code?: unknown } })?.cause?.code ?? "");
    if (TIDAK_TERJANGKAU.has(code)) return { ok: false, provider: "openwa", pastiTidakTerkirim: true, reason: `Server OpenWA tidak bisa dihubungi (${code})` };
    return { ok: false, provider: "openwa", pastiTidakTerkirim: false,
      reason: "Hasil kiriman OpenWA belum pasti (waktu habis/koneksi putus). Periksa riwayat chat di nomor pengirim sebelum mengirim ulang." };
  }
  const body = (await res.json().catch(() => ({}))) as { messageId?: unknown; message?: unknown; code?: unknown };
  if (res.status >= 200 && res.status < 300 && typeof body.messageId === "string" && body.messageId) {
    return { ok: true, provider: "openwa", pastiTidakTerkirim: false, messageId: body.messageId };
  }
  if (res.status >= 200 && res.status < 300) {
    return { ok: false, provider: "openwa", pastiTidakTerkirim: false, reason: "OpenWA menjawab tanpa id pesan; status kiriman belum pasti." };
  }
  const detail = Array.isArray(body.message) ? body.message.join("; ") : typeof body.message === "string" ? body.message : "";
  return { ok: false, provider: "openwa", pastiTidakTerkirim: true,
    reason: `OpenWA menolak (HTTP ${res.status}${typeof body.code === "string" ? ` ${body.code}` : ""})${detail ? `: ${detail.slice(0, 200)}` : ""}` };
}

/**
 * Kirim satu pesan WA lewat pengirim yang dipilih env. `idempotencyKey` diteruskan ke OpenWA supaya pengulangan dengan kunci yang
 * sama tidak mengirim dua kali.
 */
export async function kirimWA(phone: string, message: string, opts: { idempotencyKey?: string; env?: NodeJS.ProcessEnv } = {}): Promise<WaKirim> {
  const env = opts.env ?? process.env;
  const target = nomorWa(phone);
  if (!target) return { ok: false, reason: "Nomor WhatsApp pelanggan tidak valid" };
  if (pilihanProvider(env) === "fonnte") return { ...(await kirimFonnte(target, message, env.FONNTE_TOKEN)), provider: "fonnte" };
  const utama = await kirimOpenWa(target, message, env, opts.idempotencyKey);
  if (utama.ok || !utama.pastiTidakTerkirim || !cadanganAktif(env)) {
    return { ok: utama.ok, reason: utama.reason, provider: "openwa", messageId: utama.messageId ?? null };
  }
  const cadangan = await kirimFonnte(target, message, env.FONNTE_TOKEN);
  return { ...cadangan, provider: "fonnte", fallbackFrom: "openwa",
    reason: cadangan.ok ? undefined : `${utama.reason}; cadangan Fonnte juga gagal: ${cadangan.reason ?? "tanpa keterangan"}` };
}
