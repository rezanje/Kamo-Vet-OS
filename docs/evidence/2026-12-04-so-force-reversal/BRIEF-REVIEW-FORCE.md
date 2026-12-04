# BRIEF REVIEW INDEPENDEN — SO paksa (`reverse_opname_line_force`)

Untuk reviewer yang TIDAK ikut membangun. Jangan percaya ringkasan ini; ulangi buktinya. Draft PR, **jangan merge, jangan terapkan ke hosted, jangan jalankan di produksi.**
Perintah Owner (Andri, 4 Des 2026): *"SEMUA SO BIAR STOK NYA KEMBALI KE SEBELUM DI HITUNG … walaupun sudah ada penjualan … mau ada penjualan atau tidak"* (kebijakan **P_ALL**).

## 1. Apa yang dibangun (hanya TAMBAHAN)
Migrasi `supabase/migrations/20261224300000_so_force_reversal.sql` (satu transaksi, tanpa begin/commit sendiri; nomor di atas main 20261224100000 dan #660 = 20261224200000, yang sudah merge):
- 1 tabel audit `opname_force_reversal_lines` (hanya-tambah: trigger menolak UPDATE/DELETE/TRUNCATE, RLS menyala, tanpa grant ke anon/authenticated/service_role).
- 5 fungsi: `reverse_opname_line_force` (pintu depan, satu-satunya yang punya EXECUTE, hanya `authenticated`), `opname_force_run` (inti, tanpa EXECUTE klien), `opname_force_eff_diff`, `opname_force_doc_sha` (sidik kanonik), `opname_force_guard_audit` (penjaga trigger).
- **Tidak ada** fungsi/trigger/policy/kolom/constraint/index/ACL lama yang diubah (dibuktikan dengan digest katalog sebelum/sesudah di `scripts/test-so-force-reversal-postgres.py`). Tidak ada sakelar: tanpa dipanggil, tidak ada efek.
- Penjaga pasang: migrasi menolak diri bila md5 definisi `stock_correction_source` / `stock_correction_access` berbeda dari yang ditinjau (`SO_FORCE_SOURCE_CHANGED`).

## 2. Perilaku (periksa terhadap kode, bukan terhadap kalimat ini)
Panggilan: `reverse_opname_line_force(p_result_id, p_lines jsonb, p_reason, p_request_key, p_acc_sha, p_dry default true)`; hanya OWNER aktif (`stock_correction_access`), hanya FIFO (HPP average ditolak), pagar Admin Online.
- `p_lines` = daftar ACC: per baris `item_id, cls (a/b/c/d), selisih, stock_after, value`. `p_acc_sha` = sha256 kanonik daftar itu (dihitung ULANG di server; `p_request_key` wajib `so-force-<no_hasil>-<8 hex sidik>`).
- Baris di luar daftar tidak disentuh. Baris dalam daftar yang berubah sejak dry-run **dilewati dan dilaporkan** (tidak pernah diam-diam): `SELISIH_CHANGED`, `CLASS_CHANGED` (kelas sekarang LEBIH BERAT dari ACC; urutan a<d<b<c), `STOCK_BELOW_FLOOR` (stok sesudah < least(stok ACC, 0)), `VALUE_CHANGED`, `LINE_NOT_HELD`, `NEWER_SO_PENDING` (SO lebih baru untuk barang itu belum dibalik: urutan terbaru→terlama), `EVIDENCE_TAKES`, `TAKES_LAYER`, `SURPLUS_LAYER`, `STOCK_LAYERS`, `ITEM`. Bila tidak ada baris yang bisa ditulis: `SO_FORCE_NONE` (rollback total).
- Kelas: **a** bersih; **d** barang yang sama pada beberapa SO; **b** hasil balik membuat stok minus; **c** biaya nol (biaya SO 0, lapisan Rp0, ambilan Rp0, penjualan kekurangan stok sesudah SO, qty_sistem negatif).
- Selisih LEBIH dibalik: keluarkan x = min(max(stok,0), selisih) unit dari lapisan (lapisan hasil SO dulu, lalu sisa menurut urutan FIFO/FEFO resmi, biaya lapisan masing-masing). Sisa N = selisih − x menjadi **saldo minus** (hanya bila baris itu di-ACC), bernilai biaya SO per unit — representasi yang sudah dikenal mesin (`stock_in_fifo` menutup minus dulu tanpa lapisan; pagar jual membaca minus sebagai 0; `post_opname_atomic` menutupnya). **Tidak ada pagar yang dilonggarkan.**
- Selisih KURANG dibalik: kembalikan qty ke lapisan yang diambil SO (bukti `fifo_takes`/`stock_document_issue_proofs`) pada biaya ambilan asli; bila stok sekarang minus, unit pertama menutup minus tanpa lapisan. Invarian: lapisan = max(stok,0).
- Jurnal: seperti `correct_stock_document`: SCV.* membalik tiap jurnal sumber aktif, SATU SCR.* menggantikan (nilai baris yang tidak dibalik + sisa laba/rugi baris yang dibalik), bertanggal HARI INI, akun hanya `170001/720010/810004`. SO/jurnal/hitungan asli tidak diubah atau dihapus. Satu baris koreksi (revisi +1) dan satu baris audit per baris.
- Dokumen ditolak seluruhnya bila: faktur tagihan, beban karyawan aktif (`SO_FORCE_CHARGE`), periode akuntansi/persediaan terkunci, jurnal sumber tak utuh/void/beda cabang/tak seimbang, mutasi sumber di luar rincian, angka tak konsisten, HPP average.
- Idempotensi: kunci permintaan; panggilan ulang mengembalikan hasil lama; kunci sama dengan isi beda ditolak.
- **OPR.00012 (qty_sistem −1):** baris dengan qty_sistem negatif diklasifikasi `c` (hanya bila di-ACC), lapisan hasil SO yang tidak ada tidak lagi menjadi alasan penolakan untuk qty_sistem < 0; dicakup S3/S16/xcheck.

## 3. Hal yang SENGAJA dilakukan dan perlu dipertanyakan
1. Representasi minus (kelas b/c) = saldo negatif terkendali, ditulis hanya oleh fungsi ini. Akibat: barang itu **tidak bisa dijual** (pagar jual melihat 0) sampai ada penerimaan yang menutup minus; penerimaan berikutnya menutup minus dulu tanpa lapisan; lapisan baru hanya untuk SISA unit dan berharga biaya penerimaan (bukan 0; contoh S4: 10@130 menutup minus 3 → lapisan 7@130). Verifikasi ini dari kode `stock_in_fifo` hosted (`hosted-defs`) dan tes S4/R5.
2. `STOCK_BELOW_FLOOR` memakai `least(stok ACC, 0)`: ACC dengan stok positif tidak melonggarkan batas minus.
3. Jalur resmi `correct_stock_document` sesudah paksa menolak dokumen yang barisnya membawa sisa nilai (S12b) — gagal tertutup yang terdokumentasi; baris tak-paksa tetap bisa dikoreksi resmi (S12a).
4. `OPR.00004` (koreksi satuan 31 unit, nilai 0, bukan SO selisih) dikeluarkan dari rencana oleh script dry-run; fungsi tidak mengenalnya, jadi OPR.00003 · Beauty Premium (−31) ditolak `NEWER_SO_PENDING` selama OPR.00004 masih tertahan. Keputusan Owner.

## 4. Cara memeriksa ulang (semua di PG17 sekali-pakai milik harness, fixture fiktif, tidak pernah hosted)
```
cd <worktree> ; export PG=/opt/data/kamo-pg-harness/bin
flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-so-force-reversal-postgres.py --pg-bin $PG               # hijau: identitas katalog, ACL, suite SQL (218 assert), rollback
flock ... --baseline      # MERAH tanpa migrasi (fungsi tidak ada)
flock ... --concurrency   # 6 skenario balapan sesi nyata + kontrol akhir (klik ganda, jual vs paksa dua arah, ACC basi, urutan terbaru→terlama)
flock ... --neighbours    # suite SQL tetangga dengan/tanpa migrasi: hasil identik
flock ... --mutations     # 104 mutan harus terbunuh semua; 8 mutan ekuivalen dilaporkan terpisah
python3 -I docs/evidence/2026-12-04-so-force-reversal/xcheck.py <socket> <db>   # simulasi python == fungsi SQL pada fixture
```
Yang perlu Anda baca sendiri, urut prioritas: (a) `opname_force_run` baris per baris (kelas, `v_x`, `v_neg`, lapisan, pagar `v_rank`/`STOCK_BELOW_FLOOR`/`VALUE_CHANGED`), (b) pembentukan jurnal SCV/SCR (netting `off`), (c) sidik kanonik `opname_force_doc_sha` vs `sofsha.py`, (d) ACL dan SECURITY DEFINER/search_path, (e) kunci baris (`for update` pada stok & lapisan, urutan kunci sama dengan `correct_stock_document`: dokumen → stok → lapisan).

## 5. Pertanyaan khusus untuk reviewer
- Adakah jalur di mana baris di luar daftar ACC tersentuh (mis. barang sama di gudang lain, dokumen lain)?
- Adakah jalur di mana stok minus tertulis untuk baris yang kelasnya di-ACC `a` atau `d`? (Seharusnya tidak: kelas sekarang lebih berat → `CLASS_CHANGED`.)
- Apakah sisa nilai (`value_residual`) selalu tercatat di audit dan di SCR? Apakah ada pembulatan yang bisa membuat jurnal tidak seimbang?
- Apakah ada deadlock antara penjualan (`stock_out_fifo`) dan fungsi ini (urutan kunci)? (R2–R5 menguji; baca urutan kunci.)
- Apakah ada hal pada kebijakan P_ALL yang menurut Anda sebaiknya DITOLAK fungsi walau di-ACC (mis. stok minus > N unit per barang)? Usulkan, jangan implementasi.

## 6. Yang BELUM terbukti
- Tidak dijalankan di hosted (sesuai perintah). Dry-run hosted hanya SELECT read-only, snapshot bisa bergeser karena toko menjual terus (±480 gerakan stok/jam); eksekusi memeriksa ulang tiap baris dan MELEWATI yang berubah.
- Perilaku penerimaan barang yang menutup minus pada data hosted nyata (hanya fixture + kode).
- Tampilan aplikasi (layar koreksi dokumen) untuk dokumen terkoreksi paksa: pembaca resmi `get_stock_document_correction` diuji, UI tidak.
- Dampak laporan (laba rugi, neraca) setelah jurnal koreksi: hanya jumlah akun (170001/720010/810004) yang dihitung, tidak diperiksa lewat laporan aplikasi.
