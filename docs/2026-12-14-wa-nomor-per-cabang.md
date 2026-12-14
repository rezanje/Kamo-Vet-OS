# Nomor WA per cabang via OpenWA (14 Des 2026) — belum Production

Permintaan Reza (14 Des 2026): 20-an cabang masing-masing punya nomor WhatsApp sendiri, diatur dari KAMO (scan barcode),
uji satu cabang dulu tetapi layar & pengaturan untuk semua cabang sudah siap. Melanjutkan draf OpenWA 29 Nov
(`docs/2026-11-29-wa-openwa-blast-tagihan.md`, PR rezanje/kamo-vet-os#616 yang dipindah ke `main` terbaru di branch ini).

## Alur untuk pengguna
Pengaturan → WA Engine → tab **Nomor WA** (Owner / Admin / Admin Umum):
1. Baris **Pusat** + satu baris per cabang aktif. Klik **Sambungkan** → KAMO menyiapkan sesi di server WA → barcode muncul.
2. Di HP cabang: WhatsApp → Perangkat tertaut → Tautkan perangkat → scan. Klik **Sudah scan, cek status**.
3. Status **Tersambung** + nomornya tampil. Tombol **Cek**, **Putuskan**, **Sambungkan ulang**, dan **Dipakai kirim** (aktif/nonaktif).
Tidak ada penyegaran otomatis (aturan biaya Vercel): barcode diperbarui dengan tombol **Barcode baru**.

## Pemilihan pengirim (`src/lib/wa-provider.ts`)
`kirimWA(phone, message, { db, branchId, idempotencyKey })` dengan `WA_PROVIDER=openwa`:
nomor cabang (`wa_senders` aktif, punya sesi) → nomor Pusat → `OPENWA_SESSION_ID` (cara lama, opsional) → cadangan Fonnte.
- Pindah ke nomor berikutnya hanya bila OpenWA **pasti menolak** (HTTP 4xx/5xx, mis. nomor cabang belum tersambung).
- Hasil **tidak pasti** (waktu habis) tidak pernah dikirim ulang lewat nomor lain → pelanggan tidak dapat pesan dobel.
- Server WA tidak terjangkau → tidak mencoba nomor lain (server sama), langsung cadangan Fonnte bila aktif.
- Cabang ikut dari: kunjungan (pengingat retensi), invoice klinik (struk), rawat inap (WA duka), tagihan (blast).
- Riwayat WA menyimpan `sender_session_id` (nomor mana yang mengirim).

## Database — `supabase/migrations/20261226000000_wa_nomor_cabang.sql` (belum diterapkan)
- `wa_senders`: satu baris per cabang + satu baris Pusat (`branch_id` NULL), `session_id` unik, nama sesi & nomor tervalidasi.
  Bawaan KOSONG. Baca: semua pengguna aktif (kasir/dokter perlu memilih nomor cabangnya); ubah: Owner/Admin/Admin Umum.
- `whatsapp_message_log.sender_session_id`.
- Log aktivitas metadata-only (`wa_senders`).
- Urutan: migrasi OpenWA 29 Nov diganti nama ke `20261225900000_*` supaya berjalan setelah migrasi terbaru di `main`.

## Env (Vercel → Production) — perlu izin Reza sebelum diisi
| Env | Isi |
|---|---|
| `WA_PROVIDER` | `openwa` |
| `OPENWA_URL` | alamat HTTPS server OpenWA (tanpa `/api`) |
| `OPENWA_API_KEY` | kunci peran **operator** khusus KAMO (bukan kunci admin) |
| `OPENWA_SESSION_ID` | tidak perlu lagi (nomor diatur dari layar) |
| `WA_FALLBACK_FONNTE` / `FONNTE_TOKEN` | kosong (tanpa Fonnte) |

## Server OpenWA (VPS Hostinger KVM 2 yang sudah ada, 8 GB RAM / 2 CPU, Docker + Traefik)
Pemakaian seminggu terakhir (diperiksa 14 Des): RAM rata-rata 3,7 GB, puncak 7,2 GB (2 jam dari 166); CPU rata-rata 19%;
disk 76/100 GB, naik ±1–2 GB/hari (perlu dibersihkan terpisah, bukan karena WA).
- Mesin **Baileys** (`ENGINE_TYPE=baileys`, global): ±30–80 MB per nomor → 20 nomor ±1,5–2 GB. Mesin whatsapp-web.js
  (±300–500 MB per nomor) tidak dipakai karena 20 nomor akan menghabiskan RAM server.
- Batas keras container: `mem_limit: 2g`, `cpus: 1.0` → tidak bisa mengambil jatah aplikasi lain.
- SQLite bawaan di volume `openwa-data` (sesi WA ikut di sini; jangan dihapus).
- `API_MASTER_KEY` diisi saat pemasangan (tidak perlu membaca file di dalam container); kunci **operator** untuk KAMO dibuat
  lewat `POST /api/auth/api-keys` lalu disimpan hanya di env Vercel.
- HTTPS lewat Traefik yang sudah berjalan, subdomain mis. `wa.kamogroup.id` → IP VPS (DNS di Cloudflare milik Reza).
- `CORS_ORIGINS` tidak perlu (dipanggil dari server Vercel, bukan browser).

## Status pemasangan server (14 Des 2026, ±23.00 WIB, izin Reza)
- Proyek Docker `kamo-openwa` di VPS Hostinger (`/docker/kamo-openwa`), image `ghcr.io/rmyndharis/openwa:0.38.0`,
  mesin Baileys, `mem_limit 2g` / `cpus 1.0`, volume `kamo-openwa_kamo-openwa-data`, sehat (healthcheck `ready`).
- Alamat sementara: `https://openwa-kamo.187-53-143-88.sslip.io` (HTTPS Let's Encrypt lewat Traefik; nama sslip.io menunjuk
  ke IP VPS tanpa perlu mengubah DNS). Bisa diganti `wa.kamogroup.id` nanti: tambah DNS di Cloudflare + ganti label Traefik.
- Kunci: `API_MASTER_KEY` (admin) disimpan di environment proyek Hostinger; kunci **operator** `kamo-vercel-operator` dibuat
  untuk Vercel. Tidak ada kunci di repo/chat.
- Uji asap: tanpa kunci → 401; versi 0.38.0; buat sesi → start → `qr_ready` + barcode PNG → hapus sesi (204). RAM diam ±250 MB.
- Catatan: peringatan `TRUSTED_PROXIES` kosong (semua permintaan lewat Traefik berbagi satu batas laju) — aman karena hanya
  KAMO yang memanggil.

## Tes
- `src/lib/__tests__/wa-provider.test.ts` — urutan cabang → pusat → env, nomor nonaktif dilewati, tolak pasti → nomor berikut,
  tidak pasti → berhenti, server mati → Fonnte, belum ada nomor → pesan jelas, id cabang asal-asalan diabaikan.
- `src/lib/__tests__/wa-nomor-cabang.test.ts` — klien OpenWA (nama sesi, header, barcode hanya gambar) + aksi layar
  (sambung, sambung ulang, sudah tersambung, cek, putuskan, aktif/nonaktif, cabang tidak sah, server menolak).
- `src/lib/__tests__/wa-nomor-panel.test.tsx` — tampilan daftar, mode scan, server belum dipasang, staf tanpa hak.
- `scripts/test-wa-nomor-cabang-postgres.py` — rantai migrasi dari nol: kosong, unik pusat/cabang/sesi, validasi, hak baca/tulis,
  pengguna nonaktif, hapus cabang, log aktivitas. `--baseline` gagal seperti seharusnya.

## Belum / kendala
- Belum diuji ke server OpenWA sungguhan (server belum dipasang). Bentuk API dari dokumen OpenWA (rilis terbaru v0.38.0).
- **Struk WA dari kasir**: riwayat WA hanya boleh ditulis Owner/Admin/Admin Umum/Finance, sedangkan struk dikirim memakai
  akun kasir → struk kasir gagal dicatat dan tidak terkirim. Sudah begitu sejak awal (bukan dari perubahan ini); perlu
  perbaikan hak akses terpisah sebelum struk WA diandalkan.
- Balasan pelanggan masuk ke HP cabang (KAMO tidak membaca balasan).
