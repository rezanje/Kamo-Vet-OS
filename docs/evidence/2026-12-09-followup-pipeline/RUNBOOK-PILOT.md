# Runbook pilot Cimanggu + Ciawi (14 Des 2026 sampai 12 Jan 2027)

Prinsip (dari Andri): tidak ada "kirim semua"; satu klik = satu pelanggan; follow-up dikerjakan admin cabang; pesan dikirim dari WhatsApp admin sendiri (jalur manual) sampai pengirim sistem siap (Tahap 2).
WA Engine tetap MATI. 20% pelanggan dipilih acak sebagai kelompok pembanding dan TIDAK dihubungi.

## Aturan kontak yang dijaga sistem
- Maksimal 1 pesan per minggu (jeda 7 hari) dan 3 kontak per 30 hari per pelanggan.
- Jam kirim 09:00-19:00 WIB. Jalur manual hanya memberi peringatan di luar jam; sistem tidak mengirim apa pun.
- Pelanggan yang membalas STOP tidak pernah dihubungi lagi (permanen).
- 3 kali tidak dibalas: kasus ditutup. "Tidak berminat" atau "Nomor salah": 90 hari tidak dihubungi.
- Setelah pelanggan datang (transaksi lunas setelah kontak, dalam 14 hari): kasus jadi Datang, 14 hari tenang.
- Pelanggan dengan komplain terbuka, nomor tidak sah, atau data disembunyikan tidak dimasukkan.

## Sebelum 14 Des (Owner / Admin Umum)
1. Lihat PLAN-RILIS.md bagian 3 (cabang, petugas, Akses Grup, naskah).
2. Pastikan tiap admin cabang tahu: hanya pelanggan cabangnya yang tampil; nomor penuh hanya di kartu pelanggan yang ditugaskan padanya.

## Hari 1 (Senin 14 Des) - Owner / Admin Umum, 30 menit
1. CRM > Pipeline follow-up > Daftar kerja. Pilih cabang, segmen kosong (semua segmen aktif), klik **Hitung dulu**. Catat angka kandidat dan perkiraan kelompok pembanding.
2. Klik **Buat daftar** untuk Cimanggu, lalu untuk Ciawi (batas 500 per klik; ulangi bila perlu). Idempoten: klik ulang tidak membuat dobel.
3. Pilih kasus (kotak centang, bukan yang kontrol) dan **Tugaskan** ke admin cabang. Kasus kontrol tidak bisa ditugaskan.
4. Segmen minggu 1 sesuai rencana: G1 (berhak gratis), G2/G3 (tinggal 1-2 stempel), G5a (telat 30+ hari), V1 (jadwal vaksin dari dokter, bila ada). Segmen lain menyusul minggu 2 dan 4 sesuai Rencana Follow-up 8 Des.

## Harian - admin cabang (Senin-Sabtu, 20-30 kontak baru per hari)
1. Buka **Daftar kerja** (saringan "Hanya tugas saya"). Urutan: prioritas segmen, lalu jatuh tempo.
2. Klik **Buka kartu** pada satu pelanggan. Baca alasan masuk daftar (mis. "41 hari sejak terakhir grooming").
3. Klik **Salin naskah**, tempel di WhatsApp Anda, periksa, kirim sendiri. Atau klik **Buka WhatsApp** (pesan sudah terisi) lalu tekan kirim. Tombol **Hubungi** sengaja mati ("Pengiriman WhatsApp belum aktif").
4. Kembali ke kartu, **Catat hasil**: Pesan sudah saya kirim / Tidak dibalas / Tertarik / Janji datang (isi tanggal) / Nanti / Tidak berminat / Nomor salah / Minta STOP. Pelanggan yang membalas: catat sebagai balasan lewat hasil yang sesuai.
5. Bila pelanggan membalas STOP: pilih "Minta STOP". Kasus langsung ditutup dan pelanggan tidak pernah muncul lagi.
6. Bila sistem menolak (mis. "baru dihubungi 2 hari lalu"), jangan dipaksa; pesan menjelaskan alasannya.
7. Minggu: tidak ada kontak baru.

## Mingguan - Senin (Owner / Admin Umum)
1. Tab **Ringkasan**: corong Terdeteksi, Ditugaskan, Dihubungi, Tertarik/Janji, Datang, Ulang per cabang dan segmen; bandingkan "Dihubungi datang" dengan "Pembanding datang" (hanya kasus matang, 14 hari terlewati).
2. Klik **Hitung ulang Datang** bila ingin angka terbaru (aman diulang).
3. Tinjau tab **STOP / Izin** (jumlah STOP; target <= 2%) dan tab **Audit** (Owner).
4. Rapikan naskah di **Template pesan** bila perlu (riwayat versi tersimpan).
5. Unduh Excel/CSV (Owner/Admin Umum; nomor penuh hanya Owner) bila perlu laporan.

## Cara kelompok pembanding (20%) dikeluarkan
- Saat **Buat daftar**, tiap kandidat segmen besar (yang diizinkan kontrol) dihitung `hash(id pelanggan + seed) % 100`; yang < 20 ditandai kontrol. Hasil sama setiap kali (deterministik) dan tidak bisa diubah belakangan.
- Kasus kontrol tidak bisa ditugaskan, tidak bisa dihubungi (database menolak), dan tidak tampil bagi admin cabang. Segmen kecil/medis (G1, V1, V3, dst) tidak punya kontrol: semua dihubungi.
- Perbandingan adil: kontrol diukur dari saat dibuat; dihubungi diukur dari kontak pertama.

## Naskah per segmen (bawaan, dapat disunting; semua ada baris STOP)
- **G1** berhak gratis: "Halo Kak {nama}, kami dari {cabang} 🐾 Stempel grooming {nama_hewan} sudah penuh, jadi ada 1x grooming GRATIS menunggu. Mau kami bantu pilih jadwalnya? Cukup balas pesan ini, atau langsung datang ke {alamat} (telepon {telepon}). Balas STOP bila tidak ingin menerima pesan."
- **G2/G3** tinggal 1-2: "... Stempel grooming {nama_hewan} tinggal {sisa} lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? ..."
- **G5a** telat 30+ hari: "... Terakhir {nama_hewan} grooming sekitar {n_hari} hari lalu, sudah waktunya dimandikan dan dirapikan lagi. Mau kami carikan jadwalnya? ..."
- **G6** pembeli petshop 3x+ belum grooming, **G8** pasien klinik belum grooming, **V1** jadwal vaksin dokter, **C4** pembeli baru, **C1** langganan berhenti: lihat layar Template pesan (naskah lengkap + pratinjau).
- **V2/V3** (booster/lanjutan, perkiraan) dan **C3** (Feeder Club) MATI sampai Owner menetapkan aturannya; jangan menyebut syarat/jumlah minggu sebelum itu.
- Tanpa janji harga/promo kecuali Owner mengisi `promo_teks`; variabel `{promo}` kosong bila belum diisi.

## Akhir pilot (12 Jan)
Owner membaca Ringkasan (Datang 14 hari: dihubungi vs pembanding), STOP, nomor salah, lalu memutuskan lanjut / ubah / berhenti. Tahap 2 (tombol Hubungi) menunggu pengirim OpenWA (PR #616, Reza).
