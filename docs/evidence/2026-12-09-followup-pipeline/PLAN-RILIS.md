# Rencana rilis (BELUM dijalankan; butuh GO terpisah dari Owner)

Kalimat GO yang dibutuhkan: **"GO rilis Pipeline Follow-up Tahap 1: terapkan migrasi ke hosted, merge PR, menu tetap MATI sampai saya nyalakan."**
Menyalakan menu untuk pilot adalah keputusan TERPISAH: **"Nyalakan menu Pipeline Follow-up untuk pilot Cimanggu + Ciawi."**

## 0. Sebelum apa pun
1. PR sudah *ready for review* dan CI exact-head HIJAU (cek `/commits/<sha>/check-runs` pada SHA persis kepala PR).
2. Reviewer independen menyatakan tidak ada temuan terbuka (BRIEF-REVIEW.md).
3. Cek ulang nomor migrasi: `select max(version) from supabase_migrations.schema_migrations` (saat ini 20261225600000) dan daftar PR terbuka; bila ada migrasi lain lebih besar dari 20261225700000, ganti nama file + tes + dokumen.
4. Pastikan migrasi prasyarat sudah live di hosted: 20261225500000 (Segmen Grooming) dan Follow up pelanggan, Komplain, penjaga Admin Online (migrasi akan berhenti dengan FU_PRECONDITION bila tidak).

## 1. Database dulu (satu transaksi)
1. Ambil kunci: `/opt/data/kamo-ship.lock` lalu `/opt/data/kamo-prod-apply.lock` (tahan sampai deploy terverifikasi).
2. Cadangan: `/opt/data/kamo-prod-backups/followup-<UTC-timestamp>/` (skema + isi tabel yang disentuh: tidak ada tabel lama yang ditulis; tetap simpan `schema_migrations`, daftar fungsi, `promo_release_flags`, `wa_engine_settings`, `whatsapp_message_log` hitungan).
3. Bukti rollback: jalankan `ROLLBACK.sql` pada klon (sudah dibuktikan di runner `--rollback`); simpan hasilnya.
4. Probe hosted dalam SATU transaksi yang dibatalkan: terapkan teks migrasi lalu cek 53 fungsi, 12 tabel, flag `aktif=false`, `api_wa_aktif=false`, 0 kasus, 17 segmen, 16 naskah, cabang pilot terbaca (CMGG, VET_CMGG, CIAW, VET_CIAW), lalu `raise exception` untuk membatalkan.
5. Terapkan migrasi asli (atomik, `lock_timeout` 5 dtk). Catat durasi.
6. Readback: bandingkan digest fungsi/tabel lama dengan sebelum; jumlah objek baru; `followup_status()` sebagai Owner (aktif=false); `followup_konfigurasi()` memuat 4 cabang pilot; WA Engine masih mati dan `whatsapp_message_log` = 0.
7. Bila ada yang merah: jalankan `ROLLBACK.sql` (hanya menjatuhkan objek `followup_*`/`fu_*`), baca hasil, perbaiki pemeriksa dulu sebelum mengulang.

## 2. Merge dan deploy (menu tetap MATI)
1. Merge PR (SHA dipin). Verifikasi deployment Vercel untuk SHA itu `READY` dan rute publik (login) normal; alias tidak bisa diverifikasi lewat API (SAML), katakan begitu.
2. Cek sebagai Owner: `/crm/pipeline-follow-up` memuat dan menyatakan "belum dinyalakan"; `/crm/pipeline-follow-up/template` dan `/pengaturan` bisa dibuka (Owner merapikan naskah dulu).
3. Cek halaman lama `/crm/follow-up`: tombol WhatsApp memakai naskah baru; matikan sementara naskah `L_*` bila ingin teks lama (cadangan otomatis).

## 3. Persiapan pilot (Owner/Admin Umum, sebelum 14 Des)
1. Pengaturan > Cabang: Cimanggu dan Ciawi ikut; kelompok pembanding 20% aktif.
2. Pengaturan > Petugas: tambahkan kepala toko/admin cabang (peran ADMIN/STAFF/DOCTOR, cabangnya benar di Pengguna). Mereka hanya melihat cabang sendiri.
3. Akses Grup: beri sub-menu "Follow up pelanggan" (CRM) pada peran/akun petugas supaya halaman terbuka (hak rute mengikuti sub-menu itu). Finance dan Admin Online jangan diberi.
4. Template pesan: tinjau 12 naskah; isi `promo_teks` hanya bila ada promo resmi.
5. Keputusan Owner yang membuka segmen: interval vaksin (V2/V3) dan syarat Feeder Club (C3); selama kosong segmen itu mati.
6. Setelan > "Wajib ada izin pelanggan": tetap TIDAK (bawaan) selama belum ada catatan izin; STOP selalu dihormati.

## 4. Menyalakan menu (keputusan terpisah)
Owner: Pengaturan > "Nyalakan menu". Lalu Owner/Admin Umum "Hitung dulu" lalu "Buat daftar" per cabang, tugaskan ke petugas (lihat RUNBOOK-PILOT.md).

## 5. Rollback produk (bila perlu setelah live)
- Cepat tanpa DB: Owner "Matikan menu" (data tetap tersimpan, petugas langsung kehilangan akses fungsi).
- Penuh: `ROLLBACK.sql` (menghapus tabel dan fungsi pipeline beserta datanya) lalu revert PR.

## 6. Catatan keamanan rilis
- Tidak ada penulisan ke tabel uang/loyalti. Tidak ada pemanggilan pengirim WhatsApp. Tidak ada kirim massal.
- Setelah rilis, tinjau tab Audit (Owner) pada hari pertama: pembukaan kartu hanya oleh petugas yang ditugaskan, Owner, atau Admin Umum.
