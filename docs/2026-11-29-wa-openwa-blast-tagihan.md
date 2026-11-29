# WA otomatis via OpenWA + blast pengingat tagihan (29 Nov 2026) — DRAFT, belum Production

Keputusan Reza (Nje): pengirim WA KAMO pindah dari Fonnte ke **OpenWA** (self-host di VPS, mesin whatsapp-web.js), Fonnte jadi
cadangan. Tambah **blast tagihan**: pengingat ke pelanggan yang tagihannya belum lunas. Kode disiapkan di branch terpisah,
**belum naik Production, auto-send tetap MATI**, aturan/template/rekening kosong sampai diisi Nje.

## Apa yang dibuat

### 1. Jalur kirim (`src/lib/wa-provider.ts`)
- `kirimWA()` dipakai semua pengiriman WA (pengingat retensi, struk klinik, WA duka rawat inap, blast tagihan).
- Pengirim dipilih lewat env `WA_PROVIDER`. Bawaan **fonnte** (perilaku lama tidak berubah sampai env diganti).
- OpenWA (github.com/rmyndharis/OpenWA, diperiksa v0.32.1): `POST {OPENWA_URL}/api/sessions/{OPENWA_SESSION_ID}/messages/send-text`,
  header `X-API-Key` + `Idempotency-Key`, body `{"chatId":"628xx@c.us","text":"..."}`, sukses = HTTP 201 + `messageId`.
- **Cadangan Fonnte** hanya bila OpenWA *pasti* tidak mengirim: env OpenWA belum lengkap, OpenWA menolak dengan status HTTP
  (mis. sesi belum `ready`, 409/503), atau server tidak bisa dihubungi sama sekali. Bila hasilnya **tidak pasti** (waktu habis /
  koneksi putus di tengah jalan) TIDAK dialihkan — supaya pelanggan tidak dapat pesan dobel dari dua nomor; dicatat gagal
  "belum pasti" untuk dicek manual.
- Riwayat WA (`whatsapp_message_log`) sekarang menyimpan `provider` (openwa/fonnte) dan `provider_message_id`.

### 2. Blast tagihan
- Tab **Blast tagihan** di **Pengaturan → WA Engine** (`/pengaturan/wa-engine?tab=tagihan`; Owner, Admin, Admin Umum, Finance — sengaja tanpa rute/menu baru supaya hak akses grup tidak berubah):
  - status pengirim (tanpa membuka rahasia);
  - saklar (bawaan MATI) + aturan: umur tagihan minimal (hari), ulangi tiap N hari, maksimal N pengingat per tagihan, hari kirim
    (Senin–Minggu), sisa minimal (Rp), sumber (klinik / rawat inap / faktur penjualan reseller);
  - **template pesan** dengan kode: `{nama_pelanggan} {cabang} {daftar_tagihan} {jumlah_tagihan} {total_sisa} {bank} {no_rekening}
    {atas_nama} {catatan_rekening}`;
  - **rekening tujuan per cabang** (bank, no. rekening, atas nama, catatan);
  - **pratinjau** "siapa yang akan dikirimi hari ini" + isi pesannya, tanpa mengirim; daftar yang dilewati beserta alasan;
  - tombol **Kirim sekarang** (tetap ditolak bila saklar mati / aturan belum lengkap / bukan hari kirim);
  - riwayat pengingat tagihan (waktu, pelanggan, cabang, nomor, status, lewat OpenWA/Fonnte, alasan gagal).
- Tagihan belum lunas memakai rumus yang **sama dengan Keuangan → Piutang**: invoice klinik/ranap (tidak void, belum lunas,
  sisa = total − DP − pembayaran) dan faktur penjualan reseller (sisa = total − dibawa − retur − penerimaan; umur dari jatuh tempo).
- Satu pesan per pelanggan per cabang per hari (anti dobel lewat `idempotency_key`). Log + rincian tagihan dicatat **sebelum**
  dikirim. "Ulang tiap N hari" & "maksimal N kali" dihitung dari pengingat yang **terkirim**; yang gagal boleh dicoba lagi.
- Dilewati (tidak dikirim) bila: nomor HP kosong/tidak valid, cabang tanpa rekening, tagihan tanpa cabang/tanpa tanggal.
- Jadwal: ikut cron harian yang sudah ada `/api/cron/wa-engine` (Vercel, 02.00 UTC = **09.00 WIB**). Pengingat retensi dan blast
  tagihan jalan terpisah (gagal satu tidak menghentikan yang lain). Hari kirim dipilih di layar.

### 3. Database — `supabase/migrations/20261220200000_wa_openwa_blast_tagihan.sql` (BELUM diterapkan)
- `whatsapp_message_log`: kolom `provider`, pemicu `billing_reminder`; hak baca/tulis ditambah Admin Umum & Finance.
- `wa_billing_settings` (1 baris, MATI, aturan & template NULL), `wa_billing_accounts` (kosong), `wa_billing_reminder_items`.
- RLS: Owner/Admin/Admin Umum/Finance aktif; kasir tidak melihat apa pun. Log aktivitas metadata-only.

## Env yang perlu diisi Nje (Vercel → Project → Settings → Environment Variables, Production)

| Env | Isi | Keterangan |
|---|---|---|
| `WA_PROVIDER` | `openwa` | Tanpa ini tetap Fonnte |
| `OPENWA_URL` | mis. `https://wa.kamo.id` | Alamat server OpenWA (HTTPS, tanpa `/api`) |
| `OPENWA_API_KEY` | `owa_k1_...` | Kunci API OpenWA peran OPERATOR ke atas |
| `OPENWA_SESSION_ID` | UUID sesi | **id** sesi (bukan nama) dari OpenWA |
| `WA_FALLBACK_FONNTE` | kosong / `false` | `false` = matikan cadangan Fonnte |
| `FONNTE_TOKEN` | token Fonnte | Cadangan (opsional) |
| `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` | sudah ada | Dipakai jadwal harian |

## Langkah setup (urutan)

1. **VPS** (Linux, 1–2 GB RAM, Docker). Jalankan OpenWA:
   `git clone https://github.com/rmyndharis/OpenWA.git && cd OpenWA && docker compose up -d` (atau image
   `ghcr.io/rmyndharis/openwa:<versi>`). Port bawaan **2785**, di compose hanya terbuka ke localhost.
2. **Domain + HTTPS**: arahkan subdomain (mis. `wa.kamo.id`) ke IP VPS, pasang reverse proxy (Caddy/Nginx) ke `127.0.0.1:2785`.
   Batasi akses (firewall / allowlist) seperlunya; KAMO di Vercel memanggil dari internet.
3. **Kunci API**: ambil kunci admin awal `docker exec openwa-api cat /app/data/.api-key`, lalu buat kunci OPERATOR khusus KAMO di
   dashboard OpenWA (lebih aman daripada memakai kunci admin).
4. **Nomor WA + SIM**: nomor bisnis khusus (bukan nomor pribadi/kasir), aktif di HP yang tetap online. Buat sesi
   (`POST /api/sessions {"name":"kamo"}` atau dashboard) → `POST /api/sessions/{id}/start` → scan QR dari
   `GET /api/sessions/{id}/qr` (atau pairing code). Status harus `ready`. Catat **id** sesinya.
5. **Panaskan nomor**: nomor baru jangan langsung blast ratusan pesan (risiko diblokir WhatsApp; OpenWA memakai klien WhatsApp
   tidak resmi). Mulai sedikit, naikkan bertahap.
6. **Isi env** di Vercel (tabel di atas) → redeploy.
7. **Terapkan migrasi** + merge PR (perlu OK Reza).
8. **Isi di KAMO** (Pengaturan → WA Engine → tab Blast tagihan): rekening tiap cabang, aturan, template. Klik **Lihat siapa yang akan
   dikirimi** → cek isi pesan. Uji dulu ke nomor sendiri (mis. pelanggan uji dengan nomor HP internal).
9. Baru **aktifkan saklar**. Pantau riwayat beberapa hari pertama.

## Tes

- `src/lib/__tests__/wa-provider.test.ts` — endpoint/header/body OpenWA, sukses butuh messageId, cadangan Fonnte saat ditolak /
  tidak terjangkau / belum dikonfigurasi, TIDAK dialihkan saat hasil tidak pasti, cadangan bisa dimatikan, nomor tidak valid.
- `src/lib/__tests__/wa-tagihan.test.ts` — aturan kosong = tidak kirim, template, satu pesan per pelanggan per cabang, umur/nominal/
  sumber/tanpa tanggal, ulang tiap N hari & maksimal N kali, hari kirim, alasan dilewati.
- `src/lib/__tests__/wa-tagihan-server.test.ts` — rumus sisa = Piutang, saklar mati tidak menyentuh apa pun, pratinjau tanpa
  tulis/kirim, catat dulu baru kirim, anti dobel di hari yang sama, gagal kirim tercatat.
- `scripts/test-wa-blast-tagihan-postgres.py` — 493 migrasi dari nol: bawaan mati/kosong, batasan isian, provider/pemicu baru,
  hak (Finance bisa, kasir tidak melihat/menulis), rincian ikut terhapus, log aktivitas. GREEN lulus; `--baseline` gagal.
- Tes WA lama (`wa-engine`, `wa-ownership`, `fonnte`) tetap lulus.

## Belum / di luar cakupan
- Tidak ada uji ke server OpenWA sungguhan (belum ada server). Bentuk API diambil dari kode & dokumen OpenWA v0.32.1.
- Pengingat retensi (7 pemicu) tetap MATI seperti sebelumnya; saklar terpisah.
- Status terbaca/terkirim dari OpenWA (webhook) belum dipakai; "terkirim" = OpenWA menerima pesan (HTTP 201).
