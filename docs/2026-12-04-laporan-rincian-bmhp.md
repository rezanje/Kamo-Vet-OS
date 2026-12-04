# Laporan Rincian BMHP (4 Des 2026; sebelumnya "Anomali BMHP")

Permintaan Mba Anisa (Finance), disetujui Reza. Menu Daftar Laporan > **Rincian BMHP** (`/laporan/jual-bawah-modal/anomali-bmhp`, unduhan `.../unduh`; rute lama dipertahankan, hanya label yang berganti).
Tombol ke laporan ada di halaman Penjualan di Bawah Modal (toolbar), di atas Daftar Laporan, dan tombol kembali di halamannya. Sidebar hanya memuat modul, bukan sub-menu; kotak laporan hanya ada di Daftar Laporan.
Hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE dan sub-menu **Penjualan di Bawah Modal** (`laporan.jual-bawah-modal`) yang diizinkan Akses Grup (gagal tertutup). Tanpa migrasi, tanpa tulis data.

## Definisi
- Baris = `invoice_items` pada invoice klinik tidak batal, `bmhp_components` berisi komponen, `harga > 0` (Kastrasi/Operasi/Tindakan juga baris `obat` ber-BMHP). Bawaan layar = SEMUA baris (Nov 2026: 2.441 baris, 5.185 komponen, termasuk 126 baris vaksin).
- `hpp` baris = HPP TOTAL seluruh qty. Total jual = qty x harga satuan (sebelum diskon). **% HPP = hpp / total jual.**
- Filter (GET): `dari`, `sampai` (bawaan bulan ini), `cabang`, `cari` (nama item), `dokter`, `min` (0 = Semua, 50-100; bawaan 0), `vaksin=1|0` (bawaan ikut; hanya `0` mengecualikan), `kelompok=semua|rugi` (rugi: HPP >= harga, selisih < Rp 1 dianggap sama), `urut`, `mode`, `hal`.
- `urut`: `hpp_tinggi` (bawaan), `hpp_rendah`, `persen_tinggi`, `persen_rendah`, `tanggal` (terbaru), `nama` (A-Z). Seri dipecah tanggal terbaru, nomor invoice, id. Tampilan per item mengurutkan menurut rata-rata HPP / rata-rata % / tanggal terakhir / nama. Excel memakai urutan yang sama.
- `mode=baris` (bawaan): satu blok per baris nota dengan daftar komponen selalu terbuka; `mode=item`: per item tindakan (jumlah, rata/min/maks HPP, rata/rentang %, komposisi lazim = median qty komponen per 1 qty baris). Layar memakai halaman (100 baris / 50 item); kartu ringkasan dan Excel mencakup seluruh hasil filter.
- Excel (`rincian-bmhp-<dari>-<sampai>.xlsx`): lembar **Rincian BMHP** (satu baris per komponen, induk diulang), **Per baris nota** (termasuk kolom "Hasil cek dokter"), **Per item**, **Ringkasan**.
- Rentang maksimal 93 hari; pembacaan lengkap (hitungan pasti per halaman 500) dan gagal keras bila terpotong.

## Penanda (dugaan, bukan kesimpulan salah) — `src/lib/anomali-bmhp.ts`
1. **Satu botol/kemasan utuh**: satuan komponen BTL/BOX/PACK/Liter dst. dengan biaya >= 20% total jual, atau barang habis pakai (alkohol, micropore, kapas, ...) dengan biaya >= 60% total jual.
2. **Komponen tidak lazim untuk item**: komponen muncul di < 5% baris item yang sama (butuh >= 10 baris) dan porsinya >= 40% dari jumlah komponen. Pembanding = semua baris BMHP pada rentang/cabang terpilih sebelum filter (sorotan, bukan filter).
3. **Jumlah komponen jauh di atas biasanya**: qty per unit >= 2x median item yang sama (butuh >= 5 baris), hanya komponen berporsi >= 15%.
4. **HPP tersimpan beda dari jumlah komponen** (> Rp 1): `hpp` baris tidak sama dengan jumlah biaya komponen. Temuan data Nov 2026: 20 dari 97 baris >= 50% begitu.

Porsi "komponen terbesar" dihitung terhadap jumlah biaya komponen.
