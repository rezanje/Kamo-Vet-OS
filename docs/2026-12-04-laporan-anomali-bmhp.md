# Laporan Anomali BMHP (4 Des 2026)

Permintaan Mba Anisa (Finance), disetujui Reza. Menu Laporan > **Anomali BMHP** (`/laporan/jual-bawah-modal/anomali-bmhp`, unduhan `.../unduh`).
Hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE dan sub-menu **Penjualan di Bawah Modal** (`laporan.jual-bawah-modal`) yang diizinkan Akses Grup (gagal tertutup). Rute sengaja di bawah awalan itu supaya tidak perlu migrasi katalog sub-menu (pola Insentif Dokter di /laporan/gaji). Bila nanti perlu toggle Akses Grup sendiri: tambah satu baris katalog (`role_settings_private.submenu_catalog`) + entri di `submenu-access.ts`. Tanpa migrasi, tanpa tulis data.

## Definisi
- Baris = `invoice_items` pada invoice klinik tidak batal, `bmhp_components` berisi komponen, `harga > 0` (Kastrasi/Operasi/Tindakan juga baris `obat` ber-BMHP).
- `hpp` baris = HPP TOTAL seluruh qty. Total jual = qty x harga satuan (sebelum diskon). **% HPP = hpp / total jual.**
- Filter (GET): `dari`, `sampai` (bawaan bulan ini), `cabang`, `min` (50-100, bawaan 70), `vaksin=1` (bawaan mati; nama mengandung vaksin/vaccine), `kelompok=semua|rugi` (rugi: HPP >= harga, selisih < Rp 1 dianggap sama).
- Ambang memakai angka asli dengan toleransi pembulatan Rp 1; rentang maksimal 93 hari; pembacaan lengkap (hitungan pasti per halaman 500) dan gagal keras bila terpotong.

## Penanda (dugaan, bukan kesimpulan salah) — `src/lib/anomali-bmhp.ts`
1. **Satu botol/kemasan utuh**: satuan komponen BTL/BOX/PACK/Liter dst. dengan biaya >= 20% total jual, atau barang habis pakai (alkohol, micropore, kapas, ...) dengan biaya >= 60% total jual.
2. **Komponen tidak lazim untuk item**: komponen muncul di < 5% baris item yang sama (butuh >= 10 baris) dan porsinya >= 40% dari jumlah komponen. Pembanding = semua baris BMHP pada rentang/cabang terpilih sebelum filter % dan vaksin.
3. **Jumlah komponen jauh di atas biasanya**: qty per unit >= 2x median item yang sama (butuh >= 5 baris), hanya komponen berporsi >= 15%.
4. **HPP tersimpan beda dari jumlah komponen** (> Rp 1): `hpp` baris tidak sama dengan jumlah biaya komponen. Temuan data Nov 2026: 20 dari 97 baris >= 50% begitu.

Porsi "komponen terbesar" dihitung terhadap jumlah biaya komponen.
