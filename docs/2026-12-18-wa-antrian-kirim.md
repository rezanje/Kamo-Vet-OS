# Antrian Kirim WA + pengirim VPS (rancangan, 18 Des 2026)

Status: DB dan app dalam PR draf (stacked), **migrasi belum dipasang, pengirim VPS belum dipasang, tidak ada WA yang pernah terkirim**.
Dasar: audit WA 16 Des (`Audit-WA-Engine-End-to-End-16Des.pdf`), `docs/2026-12-14-wa-nomor-per-cabang.md`, `docs/2026-11-29-wa-openwa-blast-tagihan.md`,
keputusan Reza 17 Des (tutup celah tinggi dulu, Antrian Kirim dengan pengirim berjeda di VPS, bukan cron Vercel) dan aturan Andri 18 Des.

## 1. Aturan Andri (yang dijaga sistem)

1. **Tidak ada WA keluar tanpa klik manusia.** Cron hanya MENYIAPKAN daftar (`draf`). Yang membuat pesan boleh jalan adalah klik admin di layar Antrian Kirim.
   Menekan butuh pengguna masuk (`auth.uid()` terisi); `service_role`/cron tidak punya hak panggil dan fungsinya juga menolak (dua lapis).
2. **Dua cara menekan, dua-duanya hanya memasukkan ke jadwal:**
   - tombol **Kirim** per baris = satu klik satu pelanggan;
   - **centang beberapa** (+ "Centang semua yang tampil", maks 100) lalu **Kirim yang dicentang (N)**, selalu lewat dialog konfirmasi:
     "Kirim N pesan dari nomor X? Terkirim satu per satu berjeda 4-7 menit, maks 30/hari/nomor. Perkiraan selesai …" (angka dari pengaturan).
     Jumlah yang dikonfirmasi harus sama dengan jumlah yang dipilih (dicek database, `WA_JUMLAH`).
   - **Pipeline Hubungi tetap satu klik satu pelanggan** (tanpa kirim banyak), PR terpisah di kemudian hari.
3. **Jeda antar pesan per nomor**: acak antara `jeda_min` dan `jeda_maks` menit (bawaan 4 dan 7). Aturan keras di tabel: minimal 4 menit, rata-rata
   (min+maks)/2 minimal 5 menit, maks 60. Dijaga di dua tempat: jadwal saat menekan (`wa_jadwal_berikut`) dan saat mengambil (`wa_antrian_ambil`
   memasang `boleh_kirim_lagi_pada` di nomor itu, sehingga pengirim yang macet/jalan dobel pun tidak bisa melompati jeda).
4. **Kuota harian per nomor**: bawaan 30, bisa diubah per nomor, batas keras 1-100. Pesan yang melewati kuota **tetap menunggu** dan dijadwalkan di hari kirim berikutnya.
5. **Jam kirim** bawaan 09.00-19.00 WIB. **Hentikan semua** = saklar darurat (Owner/Admin/Admin Umum menghentikan; Owner/Admin melanjutkan).
6. **STOP dihormati semua jalur**: dicek saat menyiapkan, saat menekan, dan saat diambil pengirim (STOP sesudah klik tetap menahan).
7. **Semua tercatat**: siapa menekan + kapan (`ditekan_oleh/pada`), siapa membatalkan + alasan, nomor pengirim, jadwal, hasil; log WA (`whatsapp_message_log`)
   dibuat saat diambil; perubahan angka pembatas masuk `wa_antrian_riwayat_setting` (siapa, kapan, lama, baru; tidak bisa diubah).
8. **Nomor putus berhenti kirim**: pengirim melaporkan status tiap sesi tiap menit; nomor yang tidak `ready` atau denyutnya basi (>10 menit) tidak diambil
   dan muncul di `wa_nomor_putus()` (banner layar + baris laporan harian).
9. **Tidak pernah kirim ulang otomatis** bila hasil tidak pasti (waktu habis/koneksi putus): ditandai gagal-tidak-pasti, admin periksa HP pengirim.

## 2. Alur

```
cron 09.00 / tombol "Siapkan daftar sekarang"        VPS pengirim (tiap 60 dtk)
  jalankanWaEngine + jalankanBlastTagihan               1. GET OpenWA /api/sessions  -> wa_pengirim_lapor (status + denyut)
  -> wa_antrian_siapkan (service_role/admin)            2. wa_antrian_ambil -> SATU pesan atau {kosong, alasan}
     gerbang STOP/izin/nomor valid, kunci anti-ganda    3. POST OpenWA send-text (Idempotency-Key)
     => baris status 'draf' (belum ada yang jalan)      4. wa_antrian_selesai (dikirim | gagal pasti | gagal tidak pasti)
admin di layar Antrian Kirim
  Kirim / Kirim yang dicentang (dialog N + nomor + jeda + kuota + perkiraan selesai)
  -> wa_antrian_tekan(_banyak): STOP dicek lagi, nomor pengirim dipilih (cabang -> pusat, harus ready),
     jadwal = setelah pesan terjadwal terakhir + jeda acak, dalam jam kirim, di bawah kuota hari itu
     => status 'menunggu' + dijadwalkan_pada ("dijadwalkan jam HH:MM")
```

Status: `draf` -> `menunggu` -> `mengirim` -> `dikirim` | `gagal`; `draf`/`menunggu` -> `dibatalkan`. Transisi lain ditolak trigger; isi pesan, nomor, kunci tidak bisa diubah; tidak bisa dihapus.
Draf berlaku 2 hari (`berlaku_sampai`); sesudah itu dibatalkan "kedaluwarsa" (pengingat basi tidak menumpuk).

## 3. Objek database (migrasi `20261226400000_wa_gerbang_kirim` = PR-1, `20261226500000_wa_antrian_kirim` = PR-2)

| Objek | Fungsi |
|---|---|
| `wa_stop_nomor`, `wa_catat_stop`, `wa_cek_kirim(cust, phone, jalur)` | STOP per nomor (permanen) + gerbang yang dibaca SEMUA jalur (juga `followup_izin` STOP/izin_wajib) |
| policy `wa_log_insert_kasir`, `wa_log_read_kasir`, `wa_log_tandai` | struk kasir/WA duka dokter bisa dicatat tanpa melebarkan hak log |
| `wa_engine_settings.rip_enabled` | saklar WA duka (bawaan mati), kunci `rip:<id>` |
| `wa_antrian_setting` (+ riwayat) | kuota bawaan, jeda min/maks, jam mulai/selesai, hentikan semua |
| `wa_senders.kuota_harian / boleh_kirim_lagi_pada / terakhir_lapor_at` | kuota per nomor, jeda terpasang, denyut pengirim |
| `wa_outbox` | antrian (RLS baca per peran/cabang, tanpa hak tulis langsung) |
| `wa_antrian_siapkan / tekan / tekan_banyak / pratinjau / batal / hentikan / lanjutkan / atur / ringkasan`, `wa_pengirim_atur_kuota`, `wa_nomor_putus` | layar + cron (SECURITY DEFINER, Admin Online ditolak) |
| `wa_pengirim_lapor / wa_antrian_ambil / wa_antrian_selesai` | **hanya service_role** (pengirim VPS) |

Hak: menekan/membatalkan = OWNER, ADMIN (terbatas cabangnya bila `all_branches` dimatikan), ADMIN_UMUM, FINANCE (hanya jalur tagihan). Mengubah angka/kuota = OWNER, ADMIN.
Kasir/dokter tidak melihat antrian dan tidak bisa menekan.

## 4. Pengirim VPS (`scripts/wa-pengirim-vps/pengirim.py`, referensi, belum dipasang)

- Python 3.9+ pustaka standar, satu berkas, satu putaran tiap 60 detik (`POLL_DETIK`). Env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `OPENWA_URL`, `OPENWA_API_KEY`, `WORKER_NAME`.
  Kunci hanya dari env (jangan di repo/log). Pasang oleh Reza/Wowo di VPS yang sama dengan OpenWA; kunci service_role ada di env VPS, bukan Vercel.
- Tidak punya angka jeda/kuota/jam: semua keputusan ada di `wa_antrian_ambil`. Skrip hanya: lapor status sesi, ambil, kirim, selesaikan.
- Cara menjalankan (systemd timer, contoh):
  `ExecStart=/usr/bin/python3 -I /opt/kamo-pengirim/pengirim.py --sekali`, `OnUnitActiveSec=60`, `EnvironmentFile=/etc/kamo-pengirim.env` (izin 600).
- Bila daftar sesi OpenWA tidak terbaca: tidak melapor dan tidak mengirim (denyut basi -> database berhenti memberi pesan setelah 10 menit).
- Log tanpa nomor HP dan tanpa isi pesan. Pesan "tersangkut" (`mengirim` > 15 menit) dipulihkan database sebagai gagal-tidak-pasti.
- Uji: `python3 -I scripts/wa-pengirim-vps/test_pengirim.py` (OpenWA/database palsu).

## 5. Struk kasir dan WA duka (tahap ini)

Tetap jalur langsung (kasir menekan Bayar / dokter menekan Kirim sudah klik manusia), dengan perbaikan hak (PR-1), saklar `is_enabled` (struk) dan `rip_enabled` (duka),
gerbang STOP, dan kunci anti-ganda. Keduanya **belum** lewat jeda/kuota Antrian Kirim: jangan menyalakan `is_enabled` untuk struk di produksi sebelum diputuskan
(lihat keputusan 3 di PLAN-RILIS). Pemicu retensi dan tagihan sudah tidak mengirim langsung sama sekali.

## 6. Yang belum ada / batas

- Webhook balasan pelanggan (STOP otomatis) belum ada: STOP dicatat manual lewat `wa_catat_stop` (UI pencatat STOP: PR berikut).
- Backup volume OpenWA, disk VPS, allowlist: celah 6 audit, urusan Reza di luar PR ini.
- Laporan harian: baris "nomor WA putus" membaca `wa_nomor_putus()` (service_role); layar sudah menampilkan banner yang sama.
