# Snapshot Nilai Stok Harian — DESIGN

Status: rancangan + PR DB draf (migrasi BELUM dipasang). Dibuat 17 Des 2026. Tidak ada tulis ke Production.

---------------------------------------------------------------------
## BAGIAN 1 — Untuk Andri (1 halaman)

**Apa yang dibangun.** Tiap malam (sekitar pukul 23:00–23:59 WIB) sistem "memotret" jumlah stok dan nilai HPP (FIFO) setiap barang di setiap gudang, lalu menyimpannya. Dari foto-foto itu dibuat laporan **Nilai Persediaan per Tanggal** (Excel): pilih tanggal → nilai persediaan per cabang, rincian per barang per gudang, dan dicocokkan dengan saldo akun Persediaan (170xxx) di buku besar. Stok Transit (#694) dan laporan lain kelak bisa menjawab "berapa nilai HPP-nya pada tanggal X".

**Kenapa harus dipotret.** Hari ini nilai stok hanya ada sebagai lapisan FIFO *saat ini*. Riwayatnya tidak disimpan (tabel riwayat nilai `inventory_cost_events` = 0 baris, closing HPP bulanan = 0 baris karena butuh mode moving average yang belum dinyalakan). Jadi nilai stok tanggal lampau tidak bisa dihitung ulang — hanya bisa dipotret ke depan.

**Temuan penting (angka hari ini, baca-saja):**
- **Total semua cabang cocok:** nilai stok FIFO Rp 1.651.316.635 vs saldo buku besar Persediaan (170xxx) Rp 1.651.464.231 → selisih Rp 147.596 (0,009%). Dibaca ulang beberapa jam kemudian (angka bergerak karena transaksi): 1.650.940.839 vs 1.651.088.436 → selisih Rp 147.597 — jadi sisa ini TETAP (warisan lama), bukan gerakan harian.
- **Per cabang TIDAK cocok, dan itu bukan salah hitung stok.** Contoh: DC buku Rp 1,70 miliar vs stok Rp 322 juta; Granada buku −Rp 130 juta vs stok Rp 108 juta; Cimanggu buku −Rp 78 juta vs stok Rp 88 juta; kantor (gudang Transit) buku Rp 0 vs stok Rp 61,8 juta.
- **Penyebabnya:** perpindahan barang antar gudang/cabang (Kirim Barang, Permintaan Barang → kirim/terima) memindahkan lapisan FIFO tetapi **tidak membuat jurnal**. Akun "Persediaan Terkirim" (170002) tidak pernah dipakai. Jadi buku besar menahan barang di cabang tempat barang *dibeli* (DC), sementara cabang penerima menjual barangnya sehingga bukunya jadi minus. Kalau digabung semua cabang, selisihnya hilang — itu sebabnya total cocok.
- **Akibat untuk laporan baru:** per cabang akan tampil selisih besar. Laporan menampilkan kedua angka apa adanya (snapshot vs buku) plus total semua cabang sebagai pegangan; selisih per cabang baru hilang bila pemindahan antar cabang dijurnal (keputusan terpisah, lihat Pertanyaan 3).

**Bisa tidaknya ke belakang.**
- *Tidak mungkin:* nilai asli sebelum snapshot pertama. Hanya bisa dipotret mulai hari pemasangan.
- *Bisa ditaksir* untuk 31 Okt 2026 (awal catatan mutasi) sampai kemarin: jumlah stok per tanggal PASTI (dihitung mundur dari seluruh mutasi stok; cocok 100% dengan stok sekarang), nilainya = jumlah × HPP rata-rata lapisan sekarang. Uji terhadap buku besar (total semua cabang): 10 Nov +0,37%, 30 Nov +0,30%, 10 Des +0,03%. Per gudang tidak ada pembanding, jadi tidak bisa dijamin. Baris taksiran **selalu ditandai "ESTIMASI"** di laporan dan tidak pernah menimpa snapshot asli.

**Besar & biaya.** ±5.600 baris per hari (barang × gudang yang punya stok). Perkiraan ukuran: lihat Lampiran C (diukur di PostgreSQL asli). Database sekarang 2,07 GB dari disk 8 GB (gp3). Rincian harian disimpan 400 hari, sesudah itu hanya snapshot terakhir tiap bulan. Tanpa biaya langganan baru.

**Siapa yang melihat.** Owner, Admin, Finance (hanya cabang yang boleh mereka buka). Tombol "Ambil snapshot sekarang": Owner/Finance.

**Rencana pemasangan (perlu izin Reza, uang/stok):**
1. PR DB draf (siap, migrasi belum dipasang) → review → pasang database dulu (tambahan saja, tidak mengubah apa pun yang sudah ada).
2. PR aplikasi (jadwal harian + halaman laporan + Excel) menyusul, bertumpuk di atas PR DB.
3. Taksiran 31 Okt–kemarin dijalankan sekali oleh operator setelah snapshot pertama berhasil.

### Pertanyaan terbuka (maks 5, dengan usulan)
1. **Jadwal.** Cron Vercel 23:00–23:59 WIB (usulan) vs skrip harian Hermes. *Usulan: cron Vercel + tombol manual + skrip Hermes hanya memantau (alarm bila hari terlewat).* Perlu dicek: paket Vercel mengizinkan cron ketiga (token Hermes tidak bisa membaca paket; `vercel.json` sudah punya 2 cron).
2. **Admin boleh melihat nilai HPP?** Brief menyebut Owner/Admin/Finance; laporan HPP lain hanya Owner+Finance. *Usulan: ikuti brief (Admin boleh), satu konstanta mudah dibalik.*
3. **Selisih per cabang (jurnal pemindahan antar cabang).** *Usulan: PR ini hanya melaporkan, tidak mengubah jurnal; keputusan jurnal pemindahan (170002 Persediaan Terkirim atau jurnal per cabang) ditangani terpisah oleh Finance.*
4. **Retensi.** *Usulan: harian 400 hari, lalu akhir-bulan selamanya.*
5. **Taksiran ke belakang 31 Okt–kemarin.** Jalankan atau tidak? *Usulan: jalankan sekali, ditandai ESTIMASI, supaya laporan Stok Transit punya pembanding Nov–Des.*

---------------------------------------------------------------------
## LAMPIRAN TEKNIS

### A. Keadaan sekarang (dibaca dari Production, baca-saja, 17 Des 2026)
| Objek | Fakta |
|---|---|
| `stock` | 7.573 baris, unik (warehouse_id,item_id); `average_cost` kosong/0 di semua baris (mode FIFO tidak mengisinya) |
| `stock_layers` | 24.815 baris (15.887 sudah habis qty_left=0; 8.928 terbuka); id, warehouse_id, item_id, tanggal, qty_in, qty_left, unit_cost, source, source_ref, created_at, exp_date, batch_no. Nilai = Σ qty_left×unit_cost |
| `stock_moves` | 94.284 baris sejak 2026-10-31 (qty bertanda, unit_cost, source, fifo_takes jsonb, tanggal); Σqty per (gudang,barang) = stock.qty untuk SEMUA 7.573 pasangan; `fifo_takes` hanya terisi untuk penjualan kasir (35.616 baris) — kosong untuk klinik/racik/transfer/opname → lapisan tidak bisa direkonstruksi mundur; `unit_cost`=0 untuk transfer/kirim/terima |
| `inventory_cost_events` / `inventory_month_values` / `inventory_month_closes` | 0 / 0 / 0 baris. Hanya diisi mode moving average (`inventory_costing_settings.method='fifo'`, belum diaktifkan); `close_inventory_month()` menolak tanpa moving average → TIDAK dipakai ulang |
| `warehouses` | 29 (RETAIL 10, VET 11, DC 3, ONLINE 3, TRANSIT 1, EXPIRED 1) |
| Akun GL | 170000 Persediaan (header), 170001 Persediaan, 170002 Persediaan Terkirim, 170003 Persediaan Dalam Proses. Cabang: `journal_entries.branch_id` (tidak ada jurnal akun 170 tanpa cabang; 34 jurnal batal, tidak menyentuh akun 170) |
| Ukuran DB | 2.074 MB (PostgreSQL 17.6, Supabase aarch64), disk 8 GB gp3 (`/config/disk`) |
| Ekstensi | `pg_cron` dan `pg_net` tersedia tapi TIDAK terpasang |
| Cron | `vercel.json`: `/api/cron/akhir-bulan` (bulanan), `/api/cron/wa-engine` (harian 02:00 UTC), pola: `Authorization: Bearer CRON_SECRET` + service-role client |

### B. Rekonsiliasi hari ini (baca-saja)
Nilai layer per cabang (via `warehouses.branch_id`) vs saldo 170001+170002+170003 per `journal_entries.branch_id` (tidak batal), Rp:

| Cabang | Layer FIFO | GL Persediaan | Selisih |
|---|---:|---:|---:|
| DC | 322.516.780 | 1.698.868.660 | −1.376.351.880 |
| B2C | 95.999.327 | 97.799.327 | −1.800.000 |
| OFFICE (gudang Transit) | 61.764.433 | 0 | +61.764.433 |
| GRND | 108.145.410 | −130.143.832 | +238.289.242 |
| PDRY | 108.162.183 | −96.385.216 | +204.547.399 |
| CMGG | 87.790.627 | −78.393.578 | +166.184.205 |
| BTKM | 68.069.052 | −17.410.856 | +85.479.908 |
| CIAW | 78.870.495 | −11.209.737 | +90.080.232 |
| (cabang lain) | … | … | lihat `recon-today.json` |
| **TOTAL** | **1.651.316.635** | **1.651.464.231** | **−147.596** |

Penjelasan selisih per cabang (terbukti dari kode DB):
- `post_stock_transfer_atomic`, `ship_stock_request_atomic`, `receive_stock_request_atomic`, `cancel_stock_*` : tidak menulis `journal_entries/lines` (prosrc tidak memuat jurnal). Hanya memindah lapisan (source `transfer`, `kirim-permintaan`, `terima-permintaan`, di gudang Transit lalu tujuan). 170002 tidak punya satu pun baris jurnal.
- Pembelian (`purchase-invoice` Rp 1,32 miliar) dan saldo awal Accurate dijurnal ke cabang/DC tempat dicatat; penjualan (`sale-hpp`, `klinik-hpp`) dijurnal ke cabang penjual → cabang penjual minus, DC menggembung. Gudang Transit milik cabang OFFICE: nilai ada, jurnal tidak ada.
- Total cocok → tidak ada barang/nilai "hilang" secara konsolidasi; sisa Rp 147.596–147.597 (0,009%, tetap di dua pembacaan): belum dijelaskan baris per baris (kandidat: 6 pasangan stok≠lapis dengan stok minus, 12 mutasi `fifo_shortfall` 21 unit, pembulatan, koreksi modal lapis). Akan terlihat harian begitu snapshot berjalan.
- Dampak desain: laporan tidak "memaksa cocok" — menampilkan snapshot, saldo GL, selisih, total konsolidasi, dan kolom nilai gudang Transit per cabang.

### C. Ukuran & pertumbuhan
- Baris per hari = pasangan (gudang,barang) dengan qty≠0 atau lapis≠0 = **5.608** hari ini.
- Hasil ukur (native PG17, 5.600 baris/hari, termasuk indeks PK): lihat `UKURAN` di `test-green.log` (ringkasan diisi di bagian bawah dokumen).
- Retensi: 400 hari penuh + 1 snapshot/bulan sesudahnya. Tabel `runs` kecil (1 baris/hari) disimpan selamanya.
- Partisi: **tidak dipakai** (2 juta baris/tahun; retensi = satu `DELETE` rentang tanggal di indeks PK, murah). Bila kelak >10 juta baris: partisi bulanan + `DROP PARTITION` (catatan: tiap partisi baru butuh RLS + `fence_all()`; itu alasan menunda).

### D. Skema (migrasi `20261226150000_snapshot_nilai_stok_harian.sql`)
```
stock_value_snapshot_runs(snapshot_date date PK, taken_at timestamptz, taken_by uuid null,
   source in ('cron','manual','script','estimasi'), basis in ('snapshot','estimasi'), row_count int, total_value numeric)
stock_value_snapshots(snapshot_date, warehouse_id, item_id, branch_id, qty numeric, layer_qty numeric, value numeric,
   PRIMARY KEY (snapshot_date, warehouse_id, item_id))
```
`qty` = `stock.qty`; `layer_qty` = Σ`qty_left`; `value` = round(Σ`qty_left × unit_cost`, 4) (HPP FIFO, sama dengan sumber Stok Transit). Pasangan yang hanya punya stok / hanya lapis / stok minus tetap disimpan (selisih qty vs layer_qty terlihat). Baris dengan qty=0, layer_qty=0, nilai=0 tidak disimpan. `branch_id` = cabang gudang saat itu (denormalisasi supaya laporan per cabang tetap benar bila gudang kelak pindah cabang). Tanpa FK (retensi/bukti historis tidak boleh terhapus oleh master).

### E. Fungsi
| Fungsi | Hak | Keterangan |
|---|---|---|
| `snapshot_nilai_stok(p_tanggal default null, p_sumber default 'cron')` | service_role saja | pembungkus `snapshot_nilai_stok_inti(…, now())` |
| `snapshot_nilai_stok_inti(date, text, timestamptz)` | tidak ada (hanya pemilik) | jam diinjeksi supaya aturan tanggal/retensi teruji. Satu pernyataan `INSERT … SELECT` dari `stock FULL JOIN agregat stock_layers` (satu snapshot MVCC; tanpa kunci pada stok) |
| `snapshot_nilai_stok_manual()` | authenticated: OWNER/FINANCE aktif + akses SEMUA cabang | tombol layar; total semua cabang tidak boleh bocor ke akun terbatas; saat memilih satu cabang operasional ditolak |
| `snapshot_nilai_stok_taksir(dari, sampai)` | service_role saja | taksiran mundur, maks 120 hari/panggilan, ≥ tanggal mutasi pertama, < hari ini, tidak menimpa |
| `laporan_nilai_persediaan(tanggal default terbaru, cabang)` | authenticated: OWNER/FINANCE/ADMIN (`c_admin_boleh`) | per cabang: nilai snapshot, nilai gudang Transit, saldo GL (anak 170000, tanggal ≤ snapshot, tidak batal), selisih, GL tanpa cabang (hanya akses semua cabang), total, `daftar_tanggal` |
| `laporan_nilai_persediaan_rinci(tanggal, cabang)` | sama | baris barang×gudang (kode, nama, satuan, gudang, qty, layer_qty, nilai, hpp_rata) sebagai SATU jsonb (hindari `max_rows` PostgREST 1000) |

**Idempoten per tanggal:** kunci advisory `7340211`; snapshot hari berjalan diganti oleh yang terbaru (`DELETE`+`INSERT` satu transaksi), hari yang sudah lewat dibekukan (panggilan ulang tidak mengubah apa pun). **Tanggal = tanggal WIB.** Default: hari ini; pukul 00:00–01:59 WIB tanpa tanggal eksplisit = penutup KEMARIN (cron Vercel boleh meleset lewat tengah malam, tanpa menimpa/menggandakan). Tanggal eksplisit hanya hari ini atau (sebelum 02:00) kemarin; tanggal lampau/depan ditolak `SNAPSHOT_STOK_TANGGAL` — snapshot "sekarang" tidak boleh diberi label tanggal lampau.

### F. RLS / peran
- Kedua tabel: RLS aktif tanpa kebijakan klien, `REVOKE ALL` dari public/anon/authenticated/service_role, trigger penjaga `a00_snapshot_*` (insert/update/delete butuh izin per-transaksi `kamo.snapshot_stok_izin`, TRUNCATE selalu ditolak) → bahkan pemilik tak sengaja tidak bisa mengubah; kebijakan `admin_online_fence_r` + trigger tulis dipasang `fence_all()` (akhir migrasi bersama `guard_all()`).
- Pembaca lewat fungsi DEFINER (`search_path=''`, `deny_admin_online`, cek cabang SEKALI per cabang via `user_can_access_branch`, ikut header cabang operasional). Pola sama laporan struk kasir (#567/#568).
- Admin Online ditolak dengan pesan Admin Online (bukan pesan peran) di ketiga fungsi layar.

### G. Jadwal — opsi dan bobot
| Opsi | Plus | Minus |
|---|---|---|
| **A. Vercel cron** `/api/cron/snapshot-stok` `0 16 * * *` (=23:00 WIB; Hobby boleh meleset dalam jam itu → ≤ 23:59) memanggil `snapshot_nilai_stok` dengan service-role (pola `wa-engine`) | sudah dipakai proyek; satu tempat; tanpa VPS | `vercel.json` sudah 2 cron — paket Vercel harus mengizinkan ≥3 (belum bisa diperiksa: token Hermes 403 untuk API paket); gagal diam-diam kecuali dipantau |
| **B. Malas (lazy)**: snapshot dibuat saat laporan dibuka | tanpa jadwal | tidak ada snapshot di hari tanpa yang membuka; label "hari ini" bukan penutup hari → TIDAK cocok sebagai sumber utama (dipakai hanya sebagai tombol manual) |
| **C. Skrip harian Hermes** (`kamo_laporan_harian.py` via Management API sebagai postgres) | tak perlu kuota cron Vercel | bergantung VPS Hermes; skrip sekarang read-only (sengaja); mengubahnya melanggar aturan "skrip harian hanya baca" |
| **D. pg_cron** | paling andal, dalam DB | ekstensi belum terpasang di Production (audit WA); butuh pemasangan ekstensi = keputusan terpisah |

Rekomendasi: **A** sebagai sumber utama + tombol **B** sebagai cadangan manual (Owner/Finance) + **C** hanya sebagai pemantau read-only (alarm bila `runs` tidak punya tanggal kemarin). Fungsi tidak peduli siapa pemanggilnya (idempoten), jadi mengganti jadwal tidak mengubah DB.

### H. Taksiran ke belakang — yang bisa dan tidak bisa
- Bisa: qty per (gudang,barang) tanggal D = Σ`stock_moves.qty` dengan `tanggal ≤ D` (verifikasi: sama dengan `stock.qty` untuk 7.573/7.573 pasangan hari ini). Nilai = max(qty,0) × HPP rata-rata lapisan terbuka item itu **hari ini** (lintas gudang). Total konsolidasi vs buku besar: +0,37% (10 Nov), +0,30% (30 Nov), +0,03% (10 Des).
- Tidak bisa: (1) sebelum 31 Okt 2026 (tidak ada mutasi stok; saldo awal Accurate masuk 31 Okt); (2) HPP per lapisan tanggal lampau (fifo_takes kosong untuk ±48% pengeluaran: klinik/racik/transfer/opname); (3) nilai per gudang yang akurat bila harga pembelian berubah (dipakai harga rata-rata hari ini); (4) siapa/jam persis (hanya `tanggal` mutasi, termasuk mutasi yang diback-date).
- Karena itu `basis='estimasi'` ditampilkan di laporan dan Excel, dan fungsi tidak menimpa baris `snapshot` asli.

### I. Retensi
`DELETE` di akhir tiap snapshot: baris `snapshot_date < hari ini − 400` kecuali snapshot TERAKHIR tiap bulan (berdasarkan `runs`, bukan tanggal kalender, supaya bulan dengan cron gagal di akhir bulan tetap punya wakil). Baris `runs` tidak dihapus. Diuji di 399/401 hari.

### J. UI laporan (PR aplikasi berikutnya, bertumpuk)
`/laporan/nilai-persediaan` (kartu "Laporan Stok", Owner/Admin/Finance; submenu + `report-catalog`): pilih tanggal (daftar dari `daftar_tanggal`) + cabang; tabel cabang (snapshot | saldo buku | selisih | nilai Transit), baris total, catatan penjelasan selisih antar cabang, badge ESTIMASI, "diambil pukul …", tombol "Ambil snapshot sekarang" (Owner/Finance), Excel (rincian + ringkasan) lewat route handler yang memanggil `laporan_nilai_persediaan_rinci`; tanpa formula (nilai angka). Aplikasi tetap hidup bila fungsi belum ada (PGRST202 → pesan "belum aktif").

### K. Stok Transit (#694)
Stok Transit membaca lapisan di gudang TRANSIT (sumber `transfer`/`kirim-permintaan`) untuk dokumen yang masih terbuka — selalu "hari ini". Dengan snapshot: (1) kolom `nilai_transit` per cabang/tanggal = Σ nilai gudang TRANSIT pada tanggal itu (pembanding total daftar transit pada hari yang sama); (2) grafik umur/tren nilai transit per tanggal; (3) #694 TIDAK berubah (tanpa migrasi, tanpa dependensi); integrasi = PR kecil sesudah kedua PR ini. Hari ini gudang Transit memegang Rp 61,8 juta (153 lapis terbuka) yang tidak ada di buku besar.

### L. Tumpang tindih
- Registri `kamo-external-task-ownership.json`: tidak ada entri snapshot/persediaan. PR terbuka: #694 (Stok Transit, tanpa migrasi) dan #235 (I08 moving average, draf lama) — beda sasaran; #698 migrasi `20261226200000` (nomor di atasnya). Nomor migrasi ini `20261226150000` (> maks Production `20261226100000`, < draf #698) sesuai aturan "di bawah draf agen lain".
- Closing HPP bulanan (`/keuangan/closing-hpp`, `close_inventory_month`) hanya moving average; tidak tersentuh.

### M. Risiko
1. **Selisih per cabang menimbulkan salah paham** → laporan jelas menampilkan dua angka + total + catatan (Pertanyaan 3).
2. **Snapshot jam 23:xx bukan tepat 24:00**; transaksi setelahnya masuk hari berikut. Jurnal bertanggal mundur setelah snapshot mengubah saldo GL tanggal itu (GL dihitung ulang saat laporan dibuka, snapshot tidak).
3. **Cron gagal** → hari kosong (tidak bisa diisi ulang dengan nilai asli). Mitigasi: pemantau, tombol manual, retry cron; taksiran bertanda ESTIMASI untuk menambal.
4. **Beban**: satu `INSERT … SELECT` ±25 ribu lapis (ukur di bagian UKURAN); tanpa kunci baris; jalan di luar jam sibuk.
5. **Hosted**: `guard_all()/fence_all()` di akhir migrasi menyentuh objek agen lain bila ada yang belum terpagari (catatan checklist); `verify_ao_fence` dijalankan setelah apply.
6. **Retensi menghapus** rincian: hanya >400 hari kecuali akhir bulan; diuji.
7. **Admin melihat HPP**: konstanta `c_admin_boleh`.

### N. Uji (native PG17, data fiktif)
`scripts/test-snapshot-nilai-stok-postgres.py`: RED di rantai tanpa migrasi, GREEN dengan migrasi (dua kali pasang), digest "tidak ada objek lain berubah", matriks pengguna × header cabang × tanggal terhadap hitungan tangan, penjaga tulis, retensi batas 399/401, taksiran, mutan (60 varian) + kontrol, pengukuran ukuran. Hasil: `test-red.log`, `test-green.log`, `test-mutan.log`.
