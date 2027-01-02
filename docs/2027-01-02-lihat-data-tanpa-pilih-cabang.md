# Melihat data tanpa pilih cabang / masuk shift (2 Jan 2027)

Permintaan grup Kamo ERP Dev: dari dashboard, mengecek invoice, rekam medis, dan rawat inap sering mentok di layar
"Pilih cabang" atau "Mulai shift", lalu harus mengulang dari awal.

## Aturan cabang di `/klinik` dan `/kasir` (middleware)
Urutan penentuan cabang:
1. **Halaman detail** (pembayaran, rekam medis, antrian, rawat inap, pet hotel, racikan, consent, struk kasir): cabang dokumen
   itu, untuk membuka maupun menyimpan. `branch_id` dibaca lewat RLS akun tanpa header cabang, lalu dicek lagi dengan
   `resolveOperationalBranch`. Dokumen di luar akses tidak memberi cabang. Banner menulis "Cabang data ini".
2. **Shift berjalan**: halaman lain mengikuti cabang shift dan pilihan disimpan. Form yang dikirim dari cabang lain ditolak.
3. **Cabang yang dipilih** (cookie), seperti sebelumnya.
4. **Bawaan akun**: satu cabang akses = cabang itu; lebih dari satu = "Semua cabang" aksesnya (klinik saja).
5. Selain itu (kasir petshop banyak cabang, registrasi/mulai shift dari "Semua cabang") tetap memilih; sesudahnya kembali ke
   halaman yang dibuka (`next`, hanya jalur internal di mode yang sama).

"Semua cabang" sekarang boleh dipilih akun dengan lebih dari satu cabang; artinya semua cabang *aksesnya* (RLS).

## Pembayaran rawat jalan belum lunas tanpa shift
Dulu dialihkan ke Mulai Shift. Sekarang semua peran yang bisa membuka layar itu melihat tagihan "lihat saja" (diambil dari
PR #401, yang dulu hanya Owner/Admin). Form penerima uang disembunyikan. "Mulai shift" membuka shift di cabang tagihan itu,
lalu kembali ke tagihannya.

## Yang tidak berubah
- Menerima uang tetap wajib shift milik sendiri di cabang kunjungan (aksi server dan fungsi database mencocokkan cabangnya).
- Tidak ada migrasi, tidak ada perubahan hak akses database.

## Bukti akses (PostgreSQL 16 lokal, semua migrasi diputar ulang, data fiktif)
STAFF cabang A tanpa header cabang hanya melihat A; STAFF A+B melihat keduanya; STAFF A dengan header B melihat nol.
Dua migrasi data Production (`20261123084004`, `20261123085116`) memang gagal di database kosong; tidak menyentuh kebijakan akses.
