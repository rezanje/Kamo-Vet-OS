# Layar Transfer Bank, Kas Keluar, Pembayaran Hutang lambat — 3 Des 2026

Laporan klinik: "transfer kas, kas keluar, dan pembayaran hutang loadingnya lama sekali".

## Temuan (diukur di database produksi, peran FINANCE lewat RLS)

| # | Penyebab | Dampak |
|---|----------|--------|
| 1 | Penomoran dokumen (`urutanBerikutnya`) memakai `LIKE 'awalan%' ORDER BY ... DESC LIMIT 1`. `textlike` tidak *leakproof*, jadi di bawah RLS LIKE baru dicek setelah `user_can_access_branch()` dijalankan untuk tiap baris. Untuk bulan yang bukan bulan terbaru (input mundur, mis. mengejar transaksi November di Desember) Postgres memindai seluruh `journal_entries` (38 rb baris). | `EXPLAIN ANALYZE` 1.222 ms per nomor jurnal; pg_stat_statements rata-rata 434 ms, maks 2,1 dtk. Kena setiap simpan Kas Keluar/Masuk dan semua posting jurnal lewat `postJournal`. |
| 2 | Setiap baris riwayat Kas Keluar memasang form koreksi tersembunyi (pilihan 177 akun + 37 rekening + cabang, draf sessionStorage). November: 189 kas keluar. | Puluhan ribu elemen tersembunyi + ratusan form dihidrasi tiap buka/simpan. |
| 3 | Setiap faktur belum lunas (167) memasang form Bayar tersembunyi lengkap. | Sama — layar Hutang berat. |
| 4 | Bacaan data di tiga layar berjalan berurutan (sesi, peran, profil, rekening, cabang, faktur, uang muka, baris faktur, …). | Waktu tunggu server menumpuk per bacaan. |

## Perbaikan

1. `src/lib/no-dokumen.ts` — `batasAtasAwalan()` + filter rentang `>= awalan` dan `< batas atas` (operator *leakproof*, jadi jadi `Index Cond` di indeks unik yang sudah ada). LIKE tetap dipakai, hasil identik. Uji: 1.222 ms → 3 ms. Tidak perlu migrasi database.
2. `src/components/LazyDetails.tsx` — `<details>` yang memasang isinya saat pertama dibuka. Form dengan draf / kunci kirim tersimpan di tab tetap langsung dipasang supaya pemulihan "simpan belum pasti" tidak hilang. Dipakai di `KasCorrectionForm` (Kas Keluar/Masuk) dan tombol Bayar di Hutang.
3. `KasEntryScreen`, `kas-bank/transfer/page.tsx`, `keuangan/hutang/page.tsx` — bacaan yang tidak saling bergantung digabung ke `Promise.all`.

## Tes

- `src/lib/__tests__/no-dokumen-rentang.test.ts`, `src/components/__tests__/lazy-details.test.tsx`.
- Seluruh suite vitest, typecheck, lint berkas yang diubah, `next build` lulus.

## Belum dikerjakan / catatan

- Layar Hutang masih membaca seluruh faktur (termasuk yang lunas) lalu menyaring di aplikasi; dengan 233 faktur masih wajar.
- Belum diukur waktu muat layar di Production setelah rilis — cek setelah deploy.
