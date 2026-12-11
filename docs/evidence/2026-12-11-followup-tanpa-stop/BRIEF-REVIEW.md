# Naskah Follow-up tanpa kewajiban "Balas STOP" (DB-only, migrasi 20261225800000)

## Ringkas untuk Andri / Reza (bahasa awam)
- **Permintaan (Andri, 11 Des 2026):** kalimat "Balas STOP bila tidak ingin menerima pesan." tidak perlu ada di pesan follow-up (tujuannya ajakan bertindak; pelanggan sudah ada di database Kamo).
- **Hasil:** admin sekarang boleh menyimpan naskah **tanpa** kalimat itu (dengan kalimat itu juga tetap boleh). 16 naskah bawaan diganti jadi naskah yang sama **tanpa** kalimat STOP; kata lain dan isian `{nama}`, `{cabang}` dst tidak berubah. Naskah yang sudah pernah disunting orang **tidak ditimpa**.
- **Yang sengaja tidak diubah:** kalau pelanggan membalas STOP, admin tetap mencatatnya di Catat hasil -> pelanggan itu tidak pernah dihubungi lagi (permanen), kasusnya ditutup, dan sistem menolak kontak berikutnya. Itu semua utuh.
- **Layar:** peringatan merah "Naskah wajib memuat baris STOP" di layar Template pesan dihapus di PR terpisah #689 (hanya `src/`), rilis 21.00 WIB. Sampai itu rilis, layar lama masih menampilkan peringatan merah itu, tetapi **tidak menghalangi** simpan.
- **Keamanan perubahan:** ada backup sebelum dipasang, ada file pembatalan (`ROLLBACK.sql`) yang sudah dicoba, dan semua uji lulus (daftar di bawah).

## Isi perubahan
1. `public.followup_template_simpan(text,text,boolean)`: **tepat satu baris dibuang** (aturan `if p_teks !~* 'STOP' ... FU_NASKAH`). Terbukti byte demi byte: isi baru = isi lama dikurangi satu baris itu. Tanda tangan, hak akses (hanya `authenticated`), SECURITY DEFINER, `search_path=""`, VOLATILE, peran Owner/Admin Umum, pagar Admin Online, 30-1200 huruf, daftar putih variabel, versi+1, riwayat dan audit tidak berubah.
2. 16 naskah bawaan: baris yang teksnya **masih persis** bawaan -> teks tanpa kalimat STOP (dipotong tepat di spasi sebelum "Balas STOP"; semua berakhir titik), `versi`+1, `diubah_oleh` NULL (sistem), satu baris `followup_template_riwayat` dan satu baris `followup_audit` (`ubah_naskah`, sumber migrasi) per naskah. Pasangan sebelum/sesudah: `NASKAH-SEBELUM-SESUDAH.md`.
3. Gerbang pasang: hanya isi fungsi asli (md5 `5660163d6b9be3c4d3a8de52501e5a09`) atau isi baru (`4f4e43aaea018e99c1daa652f70ca295`) yang boleh diganti; selain itu berhenti `FU_PRECONDITION` tanpa mengubah apa pun. Pemeriksaan sesudah pasang (`do $check$`) menjaga: tanpa STOP di fungsi, pemeriksaan lain masih ada, ACL sama, 16 naskah, tidak ada naskah bawaan yang masih memuat STOP.
4. Idempotent: dijalankan 3 kali -> hasil identik (hanya yang pertama menulis).

## Bukti (native PostgreSQL 17, rantai penuh 516 migrasi, run resmi pada head `9f4d0fec`)
| Pemeriksaan | Hasil |
|---|---|
| RED (tanpa kandidat) | suite baru GAGAL (6 lulus, 19 gagal); suite lama tetap hijau 178 |
| GREEN suite baru `followup_template_tanpa_stop.sql` | 25/25, juga dengan hak bawaan Supabase hosted |
| GREEN suite lama `followup_pipeline.sql` (dibuat sadar-tahap) | 178/178 SESUDAH migrasi dan 178/178 SEBELUM migrasi |
| Skenario | naskah disunting tidak disentuh (Admin Umum; selisih 1 spasi; ubah kata; simpan ulang identik = dimigrasi; nonaktif tetap nonaktif); balapan: penyuntingan terbuka saat migrasi jalan -> migrasi menunggu lalu tidak menimpa; idempotent x3; fungsi diubah pihak lain / hilang / tabel hilang -> berhenti `FU_PRECONDITION` tanpa mengubah apa pun |
| DIGEST (12.117 objek) | tepat SATU objek berubah (`followup_template_simpan`); ACL/DEFINER/VOLATILE/search_path sama; hanya 3 tabel followup_* berubah (template, riwayat, audit); fungsi + trigger STOP identik (fu_cek, fu_set_izin, fu_tutup_karena_stop, fu_guard_izin/kasus/jejak, followup_izin_set, followup_catat_kontak, fu_pelanggan_ok, fu_pilih, followup_buat_kasus); data uang/pelanggan/loyalti/WA tidak berubah; `guard_all()/fence_all()` = 0/0 |
| ROLLBACK | fungsi + ACL kembali sama (md5), digest skema semua objek kembali sama, 16 naskah kembali persis bawaan (v3), naskah disunting sesudah migrasi tidak ditimpa, kandidat bisa dipasang ulang |
| Mutan (26 aturan x variasi) | 39 varian: 33 dibunuh asersi, 4 dibunuh pemeriksaan pasang, 2 EKUIVALEN (M07: `fu_gerbang()` memanggil `deny_admin_online()` sendiri, panggilan langsung di fungsi simpan adalah lapisan kedua; dijaga digest byte-demi-byte), 0 selamat |

Berkas hasil: `hasil-*.json|log` di folder ini. Pelari: `scripts/test-followup-tanpa-stop-postgres.py` (mode `--baseline`, default, `--digest`, `--rollback`, `--mutations`); suite: `supabase/tests/followup_template_tanpa_stop.sql`; suite lama `supabase/tests/followup_pipeline.sql` kini bercabang tahap (asersi F04, E10, H04, H05, H06, H08, H10, H19 berubah sengaja: versi naskah +1 dan "baris STOP ada" menjadi "tidak ada"; H06 tidak lagi menolak naskah tanpa STOP).

## Lampiran teknis
- Pasang hosted: satu transaksi (`lock_timeout 5s`, advisory lock, migrasi, `insert supabase_migrations.schema_migrations`), di bawah `kamo-ship.lock` + `kamo-prod-apply.lock`. Backup: `/opt/data/kamo-prod-backups/followup-tanpa-stop-<ts>/` (definisi fungsi, 16 naskah, riwayat, audit, digest semua fungsi + objek, `ROLLBACK.sql`, `ROLLBACK-WITH-TRACKING.sql`). `ROLLBACK.sql` hosted memeriksa dulu bahwa teks lama sama dengan riwayat v1.
- Riwayat dan audit bersifat hanya-tambah (trigger `FU_JEJAK_TETAP`): rollback menambah versi baru (v3) dan baris audit, tidak menghapus apa pun.
- Pembuktian sebelum pasang (hosted, satu transaksi yang selalu dibatalkan): migrasi + ROLLBACK -> definisi fungsi sama dengan sebelum, 16 naskah kembali; migrasi + perilaku sebagai Owner/Admin Umum/Admin/Finance/Staff sungguhan: Owner dan Admin Umum menyimpan tanpa STOP berhasil; variabel asing dan teks terlalu pendek ditolak `FU_NASKAH`; Admin pusat, Finance, Staff ditolak `FU_AKSES`.
- Tidak dilakukan: uji di browser asli dengan login (tidak ada akun); `tsc`/build penuh lokal (bukti = `Technical checks` pada head di PR); mutasi penuh pelari lama `test-followup-pipeline-postgres.py` (hanya GREEN-nya dijalankan ulang: lulus; asersi lama berubah hanya bercabang pada tahap baru).
- Nomor migrasi `20261225800000` > hosted max `20261225700000`; PR #686 membawa `20261226100000` (di atas nomor ini; tidak menghalangi).
