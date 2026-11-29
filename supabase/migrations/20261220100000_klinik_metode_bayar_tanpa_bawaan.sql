-- Metode bayar klinik tanpa bawaan "Tunai" (Mas Aldi, grup WA Kamo ERP Dev, 29 Nov 2026):
-- "di klinik payment defaultnya masih tunai ... minta semua payment metode defaultnya kosong biar ga pada salah ke default tunai."
--
-- Layar klinik sekarang mulai tanpa metode (kasir wajib memilih). Di database, invoice_payments.metode punya DEFAULT 'Tunai':
-- baris yang lupa menyebut metode diam-diam tercatat tunai (uang laci). Bawaannya dicabut; kolom tetap NOT NULL, jadi penulisan
-- tanpa metode sekarang DITOLAK, bukan ditebak. Keenam fungsi database klinik yang menulis invoice_payments (terima pembayaran
-- kunjungan/invoice, terbit ulang, lepas uang muka, batal kwitansi, batal penerimaan) sudah menyebut metode secara eksplisit
-- (diperiksa di Production 29 Nov 2026), jadi tidak ada yang berubah untuk alur yang sudah benar. Data lama tidak disentuh. Petshop (sales, expenses) tidak diubah.
alter table public.invoice_payments alter column metode drop default;
