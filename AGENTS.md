<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Laporan rilis KAMO (wajib untuk setiap pekerjaan)

Berlaku untuk semua agen (Claude, Codex, dll.) yang mengerjakan ID checklist KAMO.

1. **Sebelum merge** — laporan ringkas ada di **PR yang sama dengan kodenya** (deskripsi PR), bukan di branch
   atau PR terpisah tanpa alasan. Isi:
   - ID checklist (dan apakah selesai penuh atau sebagian);
   - perubahan;
   - hasil tes (acceptance, regresi, lint, typecheck, build, `Technical checks` di head final);
   - sisa kendala / kebutuhan yang belum dikerjakan.
2. **Setelah merge dan deploy** — tambahkan **satu komentar di PR tersebut** berisi: SHA main hasil merge,
   URL deployment, environment (Production), hasil pemeriksaan live, dan hal yang belum diuji.
   Jangan membuat commit atau deploy tambahan hanya untuk memperbarui laporan.
3. **Ke pemilik (Reza)** — satu ringkasan per batch: link PR, SHA, bukti deploy, untuk dipakai Wowo meng-update
   Google Sheet. Bedakan **batch yang berhasil dirilis** dari **ID yang selesai seluruhnya**.
   Jangan mengklaim simulasi/UAT pengguna lulus bila belum dilakukan.
4. Google Sheet dipegang Wowo — agen tidak mengubahnya.

# Aturan rilis & biaya Vercel (wajib, berlaku 9 Des 2026)

Setiap merge ke `main` = satu build Vercel berbayar (tagihan Nov 2026 $81 karena 145 rilis/bulan).
Arsip lengkap: `docs/2026-12-08-hemat-biaya-vercel.md`.

1. **Rilis terjadwal**: perubahan aplikasi non-darurat digabung dan di-merge ke `main` hanya pukul
   13.00 dan 21.00 WIB, satu merge per jadwal. Di luar jadwal hanya **darurat**: kasir tidak bisa
   transaksi, pendaftaran/pembayaran klinik macet, tidak bisa login, aplikasi terus menyimpan data salah.
2. **Fitur baru** (kolom/laporan/alur/tombol baru, perubahan skema) hanya setelah Reza menyetujui.
3. **Koreksi data tanpa jatah**: PR yang hanya mengubah `supabase/`, `docs/`, `scripts/` atau `*.md`
   tidak memicu build (`ignoreCommand` di `vercel.json`). Jangan campur koreksi data dengan perubahan
   `src/` dalam satu PR. Koreksi keuangan ≥ Rp5 juta, periode tutup buku, hapus data, atau >100 baris
   harus izin Reza; koreksi besar dijalankan setelah 21.00.
4. **Dilarang tanpa izin Reza**: mengubah pengaturan Vercel/Supabase (paket, mesin build, add-on
   berbayar, Observability, domain, anggota, ukuran database), menambah cron, polling, atau interval
   penyegaran otomatis yang lebih sering.
5. Build Vercel melewati lint & typecheck (`next.config.ts`) karena `Technical checks` wajib lulus di
   setiap PR ke `main`; jangan menonaktifkan atau melewati check itu.
6. Lebih dari 3 rilis dalam sehari (termasuk darurat) → lapor ke Reza hari itu juga.
