# Brief review: Pipeline Follow-up Pelanggan Tahap 1 (draft PR, 9 Des 2026)

Ditulis sebagai bahan reviewer independen. Penulis tidak menilai kode sendiri sebagai "aman"; bagian "Titik yang paling perlu dicurigai" adalah tempat mencari dulu.

## Ringkasan untuk Owner (tanpa istilah teknis)
- Yang dibangun: daftar pelanggan yang perlu dihubungi per cabang, penugasan ke admin cabang, naskah pesan siap salin, pencatatan hasil, catatan izin/STOP, perbandingan dengan kelompok yang sengaja tidak dihubungi (20%), dan penghitungan otomatis "pelanggan datang dalam 14 hari".
- Yang sengaja TIDAK ada: pengiriman WhatsApp dari sistem. Tombol "Hubungi" ada tetapi mati dengan tulisan "Pengiriman WhatsApp belum aktif". Admin memakai "Salin naskah" atau "Buka WhatsApp" (WhatsApp milik admin sendiri), mengirim satu per satu, lalu mencatat hasil. Tidak ada "kirim semua".
- WA Engine (kirim otomatis) tidak disentuh: tetap MATI, tabel log pesan tetap kosong. Tidak ada kode yang memanggil pengirim WhatsApp mana pun.
- Menu tersembunyi sampai Owner menyalakannya (bawaan MATI).
- Nomor HP lengkap hanya untuk admin yang ditugaskan pada pelanggan itu (cabangnya sendiri), Owner, dan Admin Umum. Finance dan Admin Online ditolak. Setiap pembukaan kartu tercatat.

## Cakupan perubahan
| Area | Isi |
|---|---|
| Migrasi `20261225700000_followup_pipeline.sql` | 12 tabel baru, 53 fungsi baru (24 publik untuk `authenticated`, sisanya internal), tanpa mengubah objek lama (dibuktikan digest) |
| Tes PG17 | `supabase/tests/followup_pipeline.sql` (178 asersi), `followup_pipeline_perf.sql` (12), runner `scripts/test-followup-pipeline-postgres.py` (green, baseline RED, digest, rollback, perf, 83 mutan) |
| Aplikasi | `/crm/pipeline-follow-up/*` (daftar kerja, kartu, ringkasan, segmen, STOP/Izin, Template pesan, Pengaturan, Audit, unduhan), 7 komponen, aksi server |
| Halaman lama | CRM > Follow up pelanggan: tombol WhatsApp kini memakai naskah dari Template pesan (`L_*`) dengan teks lama sebagai cadangan |
| Hak rute | `rute-pindah.ts`: `/crm/pipeline-follow-up` dinilai persis seperti `/crm/follow-up` (sub-menu `crm.follow-up-pelanggan`); snapshot Admin Online hanya menambah rute baru untuk OWNER/ADMIN/DOCTOR |

## Keputusan desain yang perlu dinilai
1. Flag rilis = `followup_setting.aktif` (tabel baru), BUKAN `promo_release_flags`, supaya CHECK flag bersama tidak diubah.
2. Petugas = daftar `followup_petugas` + peran ADMIN/STAFF/DOCTOR + `user_can_access_branch`. Peran lain (FINANCE, ADMIN_ONLINE) ditolak lewat `admin_online_private.deny_admin_online()` dan `fu_level()`.
3. `api_wa` ditolak database (`FU_API_BELUM_AKTIF`) selama `api_wa_aktif=false`. Tahap 2 cukup menyalakan satu kondisi plus fungsi pengirim.
4. "Datang" dihitung malas dari struk petshop final tidak batal dan invoice klinik Lunas tidak batal; TIDAK ada trigger di tabel uang. Disimpan permanen lewat `followup_sinkron_datang` (idempoten).
5. Kelompok kontrol: `hashtextextended(customer_id || seed) % 100 < 20`, deterministik, hanya segmen yang `kontrol_boleh` dan cabang yang `kontrol=true`.
6. Satu pelanggan = satu kasus terbuka (indeks unik parsial) dan satu segmen teratas; kasus belum disentuh berprioritas lebih rendah boleh diganti.
7. Segmen vaksin V2/V3 dan Feeder C3 MATI sampai Owner mengisi aturan (nilai NULL; tidak ada angka karangan).
8. Template: 16 naskah (12 pipeline + 4 halaman lama), disunting Owner/Admin Umum, riwayat versi, variabel dibatasi daftar putih, wajib memuat STOP, `{promo}` kosong kecuali diisi admin.

## Titik yang paling perlu dicurigai (mulai dari sini)
1. `clinic_private.fu_nomor_penuh` dan `followup_buka_kartu`: satu-satunya jalan ke nomor lengkap. Cek tidak ada jalan lain (daftar kerja, ekspor, izin, cari pelanggan hanya tersamar; ekspor penuh hanya Owner).
2. `clinic_private.fu_cek`: urutan aturan (STOP, kontrol, status tutup, izin wajib, jeda 7 hari, 3/30 hari, jam 09-19 WIB hanya untuk api_wa, kelayakan pelanggan). Perhatikan batas inklusif/eksklusif (mutan M07-M10 membuktikan batasnya diuji).
3. `followup_catat_kontak`: idempotensi lewat `request_key` (UNIQUE) dan transisi status; 3 tidak dibalas menutup kasus.
4. `fu_pilih`/`followup_buat_kasus`: penggantian kasus prioritas rendah dan kontrol; `statement_timeout 120s`, 16k pelanggan diuji (1,2 dtk).
5. Hak panggil fungsi dan hak tabel: `revoke ... from public, anon, service_role`, `grant execute ... to authenticated`; tabel followup_* RLS aktif dan tertutup dari klien (hanya lewat fungsi SECURITY DEFINER). Di hosted, skema public memberi hak bawaan penuh ke anon/authenticated/service_role pada objek baru; pemeriksaan pasang (`FU_CHECK`) menolak migrasi bila ada yang masih terbuka.
6. `rute-pindah.ts`: hak buka rute baru = hak Follow up pelanggan; STAFF baru dapat membuka jika Akses Grup memberi sub-menu itu (lihat PLAN-RILIS langkah akses).
7. `followup_template_lama` dan `isiNaskah` (TypeScript) harus selaras dengan `fu_render` (SQL): fallback kata netral dan perapihan spasi.

## Bukti (lihat folder bukti)
- GREEN 178/178 (dua kali: klaster polos dan klaster yang meniru hak bawaan Supabase hosted di skema public: tabel, fungsi, dan sequence baru otomatis terbuka ke anon/authenticated/service_role, dibaca dari `pg_default_acl` hosted; REVOKE eksplisit migrasi + pemeriksaan pasang menutupnya); baseline RED: suite gagal total tanpa kandidat (0 lulus).
- Digest 11.827 objek lama identik sebelum/sesudah (fungsi+ACL, trigger, kolom, constraint, policy, index, ACL/RLS); baris data lama tidak berubah; 10 fungsi yang dipakai (mis. `lg_segmen_kartu`, `user_can_access_branch`) identik; `promo_release_flags` tidak disentuh.
- Rollback: digest setelah ROLLBACK == digest sebelum kandidat; 0 objek tersisa; pasang ulang berhasil; rollback berjalan saat tabel berisi data.
- Perf 16.300 pelanggan: hitung kandidat 1,24 dtk, buat kasus 0,9-1,2 dtk, daftar kerja 0,03 dtk, ringkasan <0,01 dtk, ekspor 0,04 dtk.
- Mutan: 83 mutan; 59 dibunuh asersi, 14 membuat suite berhenti dengan galat (perilaku rusak), 7 gagal saat pasang (pemeriksaan pemasangan), 2 EKUIVALEN (M22: `kontrol_persen > 0` berlebih karena hash % 100 selalu >= 0; M48: `payments_finalized_at is not null` berlebih karena NULL > x salah). Tujuh mutan sempat selamat pada putaran pertama; 5 dibunuh dengan asersi baru (J01-J05, B20 diperketat) dan 2 terbukti ekuivalen.
- vitest: lib murni, penjaga statis, komponen (jsdom, Enter tidak menulis), halaman, unduhan, naskah halaman lama (+ fallback); eslint bersih; tsc 0 galat; CI exact-head: lihat PR.

## Yang belum ada / batas
- Pengiriman WhatsApp lewat sistem (Tahap 2, menunggu OpenWA PR #616 milik Reza; `src/lib/wa-provider.ts` tidak disentuh).
- Kasir belum menanyakan izin (hanya model data; butuh keputusan Owner).
- Segmen vaksin V2/V3 dan Feeder C3 mati; interval dan syarat belum ditetapkan.
- Tidak ada pengujian di hosted pada tahap ini (tidak ada apply). Pratinjau layar memakai data CONTOH.
- Hak STAFF ke menu bergantung Akses Grup (sub-menu Follow up pelanggan); DB tetap penentu akhir.
- Belum ada tes browser end-to-end terhadap Supabase sungguhan (hanya jsdom + server render).
