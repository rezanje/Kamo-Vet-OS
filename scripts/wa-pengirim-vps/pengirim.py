#!/usr/bin/env python3
"""Pengirim Antrian Kirim WA untuk VPS (REFERENSI, BELUM DIPASANG). Hanya pustaka standar Python 3.9+.

Satu putaran (dipanggil tiap menit oleh systemd timer / loop):
  1. minta daftar sesi OpenWA, laporkan status tiap sesi ke database (wa_pengirim_lapor) = denyut + deteksi nomor putus;
  2. panggil wa_antrian_ambil: database memberi SATU pesan yang jatuh tempo (jeda acak per nomor, kuota harian, jam kirim, STOP,
     'hentikan semua' sudah diputuskan di database) atau 'kosong';
  3. kirim pesan itu lewat OpenWA, lalu wa_antrian_selesai. Ulangi sampai 'kosong' (database yang membatasi, bukan skrip ini).

Aturan keras: TIDAK PERNAH mengirim ulang pesan yang hasilnya tidak pasti (waktu habis/koneksi putus): dilaporkan 'tidak pasti' dan
admin memeriksa HP pengirim. Skrip ini tidak punya angka jeda/kuota sendiri dan tidak membuat keputusan kirim.
Rahasia hanya dari lingkungan (SUPABASE_SERVICE_ROLE_KEY, OPENWA_API_KEY): tidak dicetak ke log.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

MAKS_PESAN_PER_PUTARAN = 20  # pengaman: database tetap yang menentukan jeda dan batas harian
TIMEOUT_OPENWA = 25


class Http:
    def __init__(self, base, headers, timeout=30):
        self.base, self.headers, self.timeout = base.rstrip("/"), headers, timeout

    def kirim(self, metode, path, body=None, tambahan=None, timeout=None):
        """Mengembalikan (status_http, json|{}); status 0 = koneksi gagal sebelum ada jawaban; None = hasil tidak pasti (waktu habis di tengah)."""
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=metode, headers={**self.headers, "Content-Type": "application/json", **(tambahan or {})})
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as r:
                isi = r.read().decode() or "{}"
                return r.status, json.loads(isi)
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read().decode() or "{}")
            except ValueError:
                return e.code, {}
        except urllib.error.URLError as e:
            # penolakan koneksi/DNS = pasti belum terkirim; selain itu (mis. waktu habis) = tidak pasti
            alasan = getattr(e, "reason", None)
            return (0, {}) if isinstance(alasan, (ConnectionRefusedError, OSError)) and not isinstance(alasan, TimeoutError) else (None, {})
        except (TimeoutError, OSError):
            return None, {}


def rpc(db, nama, args):
    status, hasil = db.kirim("POST", f"/rest/v1/rpc/{nama}", args)
    if status is None or status >= 300:
        raise RuntimeError(f"rpc {nama} gagal (HTTP {status})")
    return hasil


def laporkan_sesi(db, openwa, log):
    status, sesi = openwa.kirim("GET", "/api/sessions")
    daftar = sesi if isinstance(sesi, list) else (sesi.get("data") or sesi.get("sessions") or []) if isinstance(sesi, dict) else []
    if status != 200 or not isinstance(daftar, list):
        log("openwa: daftar sesi tidak terbaca (HTTP %s); tidak melapor, tidak mengirim" % status)
        return False
    for s in daftar:
        sid = s.get("id") or s.get("sessionId")
        if sid:
            rpc(db, "wa_pengirim_lapor", {"p_session": sid, "p_status": str(s.get("status", "tidak_diketahui")).lower(), "p_error": s.get("error")})
    return True


def kirim_satu(openwa, pesan):
    """Hasil: (ok, pasti, error, message_id). pasti=False -> hasil tidak pasti, JANGAN kirim ulang."""
    status, isi = openwa.kirim("POST", f"/api/sessions/{pesan['session_id']}/messages/send-text",
                               {"chatId": f"{pesan['phone']}@c.us", "text": pesan["message"]},
                               tambahan={"Idempotency-Key": str(pesan["idempotency_key"])[:200]}, timeout=TIMEOUT_OPENWA)
    if status is not None and 200 <= status < 300 and isinstance(isi, dict) and isi.get("messageId"):
        return True, True, None, str(isi["messageId"])
    if status is not None and 200 <= status < 300:
        return False, False, "OpenWA menjawab tanpa id pesan; status belum pasti.", None
    if status == 0 or (status is not None and status >= 300):
        return False, True, f"OpenWA menolak/tidak terjangkau (HTTP {status})", None
    return False, False, "Hasil kiriman belum pasti (waktu habis/koneksi putus). Periksa riwayat chat di HP pengirim.", None


def satu_putaran(db, openwa, pekerja, log=print):
    if not laporkan_sesi(db, openwa, log):
        return 0
    terkirim = 0
    for _ in range(MAKS_PESAN_PER_PUTARAN):
        pesan = rpc(db, "wa_antrian_ambil", {"p_pekerja": pekerja})
        if not isinstance(pesan, dict) or pesan.get("kosong", True):
            log("antrian: kosong (%s)" % (pesan.get("alasan") if isinstance(pesan, dict) else "?"))
            break
        ok, pasti, galat, mid = kirim_satu(openwa, pesan)
        rpc(db, "wa_antrian_selesai", {"p_id": pesan["id"], "p_ok": ok, "p_pasti": pasti, "p_error": galat, "p_message_id": mid})
        log("pesan %s: %s" % (str(pesan["id"])[:8], "terkirim" if ok else ("gagal pasti" if pasti else "TIDAK PASTI")))  # tanpa nomor/isi
        terkirim += 1 if ok else 0
    return terkirim


def main():
    env = os.environ
    perlu = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "OPENWA_URL", "OPENWA_API_KEY"]
    kurang = [k for k in perlu if not env.get(k)]
    if kurang:
        sys.exit("Env kurang: " + ", ".join(kurang))
    kunci = env["SUPABASE_SERVICE_ROLE_KEY"]
    db = Http(env["SUPABASE_URL"], {"apikey": kunci, "Authorization": "Bearer " + kunci})
    openwa = Http(env["OPENWA_URL"].replace("/api", "", 1) if env["OPENWA_URL"].rstrip("/").endswith("/api") else env["OPENWA_URL"], {"X-API-Key": env["OPENWA_API_KEY"]})
    pekerja = env.get("WORKER_NAME", "vps-1")
    jeda = int(env.get("POLL_DETIK", "60"))
    satu_kali = "--sekali" in sys.argv
    while True:
        try:
            satu_putaran(db, openwa, pekerja, lambda s: print(time.strftime("%H:%M:%S"), s, flush=True))
        except Exception as e:  # satu putaran gagal tidak mematikan pengirim; database tetap yang memutuskan
            print("putaran gagal:", type(e).__name__, str(e)[:200], flush=True)
        if satu_kali:
            return
        time.sleep(jeda)


if __name__ == "__main__":
    main()
