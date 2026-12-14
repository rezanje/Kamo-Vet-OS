// Klien API OpenWA (github.com/rmyndharis/OpenWA, self-host di VPS KAMO). Hanya dipanggil dari server (server action /
// cron); kunci API tidak pernah dikirim ke browser.
//
// Env: OPENWA_URL (alamat server, tanpa /api), OPENWA_API_KEY (peran OPERATOR ke atas, header X-API-Key).
// Endpoint yang dipakai (docs/06-api-specification.md OpenWA):
//   POST   /api/sessions                      {name}            → 201 {id,name,status,phone}
//   GET    /api/sessions                                         → daftar sesi
//   GET    /api/sessions/{id}                                    → {id,name,status,phone,pushName,lastError}
//   POST   /api/sessions/{id}/start                              → status "initializing"
//   GET    /api/sessions/{id}/qr                                 → {qrCode:"data:image/png;base64,…", status:"qr_ready"}
//   POST   /api/sessions/{id}/logout                             → status "disconnected", phone dihapus
//   POST   /api/sessions/{id}/messages/send-text {chatId,text}   → 201 {messageId,timestamp} (lihat wa-provider.ts)
// Status sesi: created | initializing | qr_ready | authenticating | ready | disconnected | action_required | failed.

export type SesiOpenWa = { id: string; name: string; status: string; phone: string | null; pushName?: string | null; lastError?: string | null };
export type HasilOpenWaApi<T> = { ok: true; data: T } | { ok: false; status: number | null; reason: string };

const TIMEOUT_MS = 10_000;

export function konfigurasiOpenWaApi(env: NodeJS.ProcessEnv = process.env) {
  const url = String(env.OPENWA_URL ?? "").trim().replace(/\/+$/, "").replace(/\/api$/, "");
  const key = String(env.OPENWA_API_KEY ?? "").trim();
  return { url, key, siap: !!url && !!key, kurang: [!url && "OPENWA_URL", !key && "OPENWA_API_KEY"].filter(Boolean) as string[] };
}

/** Status OpenWA → kata yang dimengerti staf klinik. */
export function labelStatusSesi(status: string | null | undefined): { label: string; warna: "g" | "b" | "r" } {
  switch (status) {
    case "ready": return { label: "Tersambung", warna: "g" };
    case "qr_ready": return { label: "Menunggu scan barcode", warna: "b" };
    case "created": case "initializing": case "authenticating": return { label: "Sedang menyambung…", warna: "b" };
    case "action_required": return { label: "Perlu tindakan di HP", warna: "r" };
    case "failed": return { label: "Gagal tersambung", warna: "r" };
    case "disconnected": return { label: "Terputus", warna: "r" };
    default: return { label: "Belum disambungkan", warna: "r" };
  }
}

/** Nama sesi OpenWA: huruf/angka/strip, 3–50 karakter, unik (akhiran acak supaya sambung ulang tidak bentrok nama lama). */
export function namaSesiBaru(kodeCabang: string | null, acak = Math.random().toString(36).slice(2, 8)) {
  const dasar = (kodeCabang ?? "pusat").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "cabang";
  return `kamo-${dasar}-${acak}`.slice(0, 50);
}

function sesiDari(body: unknown): SesiOpenWa | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b.id !== "string" || !b.id) return null;
  return {
    id: b.id, name: String(b.name ?? ""), status: String(b.status ?? ""),
    phone: typeof b.phone === "string" && /^\d{6,20}$/.test(b.phone) ? b.phone : null,
    pushName: typeof b.pushName === "string" ? b.pushName : null,
    lastError: typeof b.lastError === "string" ? b.lastError.slice(0, 300) : null,
  };
}

async function panggil<T>(path: string, init: { method?: string; body?: unknown }, olah: (body: unknown) => T | null, env: NodeJS.ProcessEnv): Promise<HasilOpenWaApi<T>> {
  const cfg = konfigurasiOpenWaApi(env);
  if (!cfg.siap) return { ok: false, status: null, reason: `Server WA belum dikonfigurasi (${cfg.kurang.join(", ")}).` };
  let res: Response;
  try {
    res = await fetch(`${cfg.url}/api${path}`, {
      method: init.method ?? "GET",
      headers: { "X-API-Key": cfg.key, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: null, reason: "Server WA tidak bisa dihubungi. Coba lagi sebentar lagi." };
  }
  const body = res.status === 204 ? {} : await res.json().catch(() => null);
  if (res.ok) {
    const data = olah(body);
    if (data !== null) return { ok: true, data };
    return { ok: false, status: res.status, reason: "Jawaban server WA tidak dikenali." };
  }
  const m = (body as { message?: unknown } | null)?.message;
  const detail = Array.isArray(m) ? m.join("; ") : typeof m === "string" ? m : "";
  return { ok: false, status: res.status, reason: `Server WA menolak (HTTP ${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}` };
}

export const openWa = {
  buatSesi: (name: string, env = process.env) => panggil("/sessions", { method: "POST", body: { name } }, sesiDari, env),
  bacaSesi: (id: string, env = process.env) => panggil(`/sessions/${encodeURIComponent(id)}`, {}, sesiDari, env),
  daftarSesi: (env = process.env) => panggil("/sessions", {}, (body) => {
    const arr = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: unknown[] }).data : null;
    return arr ? arr.map(sesiDari).filter((s): s is SesiOpenWa => !!s) : null;
  }, env),
  mulaiSesi: (id: string, env = process.env) => panggil(`/sessions/${encodeURIComponent(id)}/start`, { method: "POST" }, (b) => b ?? {}, env),
  qr: (id: string, env = process.env) => panggil(`/sessions/${encodeURIComponent(id)}/qr`, {}, (body) => {
    const q = (body as { qrCode?: unknown } | null)?.qrCode;
    return typeof q === "string" && q.startsWith("data:image/") ? q : null;
  }, env),
  logout: (id: string, env = process.env) => panggil(`/sessions/${encodeURIComponent(id)}/logout`, { method: "POST" }, (b) => b ?? {}, env),
};
