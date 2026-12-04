# MERGE-662 — #665 (hitung langsung) bersama #662 (petugas SO)

Keduanya menyentuh `src/app/kasir/opname/[id]/HitungForm.tsx` dan `DaftarHitung.tsx`. #662 (head `248d08da`, `feat/so-petugas`) dibangun di atas `origin/main` a17307b1 yang sama.
Percobaan gabung (`git merge origin/feat/so-petugas` di atas head PR ini) menghasilkan **2 berkas konflik**, semuanya konflik berdampingan (dua sisi sama-sama menambah baris di tempat yang sama), TANPA perubahan makna.
Hasil gabungan yang sudah dicoba tersedia di cabang `merge-check/so-selisih-plus-petugas` (bukan PR; hanya untuk diperiksa/di-cherry-pick oleh siapa pun yang merge yang kedua).

## Aturan penyelesaian (union)
1. `DaftarHitung.tsx`: kedua baris impor dipertahankan (`bacaHitungLangsung`, `muatHitungLangsung` dan `bacaPetugas`, `dikunciOleh`); `return` memuat SEMUA props:
   `<HitungForm ... modeLaporan={modeLaporan} dikunciOleh={pengunci} wajibPetugas={petugasInfo?.wajib === true} langsungAwal={langsungAwal} muatLangsung={langsungAwal ? muatHitungLangsung.bind(null, orderId) : undefined} />`
   dan kedua blok pembacaan (RPC hitung langsung; `Promise.all([dikunciOleh, bacaPetugas])`) tetap.
2. `HitungForm.tsx`: daftar props = union (`langsungAwal`, `muatLangsung`, `infoBarang`, `dikunciOleh`, `wajibPetugas`); `bukaSatu` (prompt alasan, `kunciSaya`) dari #662 tidak disentuh PR ini.
3. **Satu tambahan** supaya "Dikunci oleh ..." (milik #662) tampil juga di tabel/kartu langsung (tabel lama yang memuatnya hanya dipakai bila data langsung tidak ada). PR ini menyediakan titik sambung `infoBarang` pada `HitungTabelLangsung` (kosong bila tak diisi). Saat gabung, `HitungForm` meneruskannya:

```tsx
<HitungTabelLangsung ... orderId={orderId} infoBarang={(id, terkunciBaris) => (
  <>
    {infoBarang?.(id, terkunciBaris)}
    {terkunciBaris && (kunciSaya[id] || dikunciOleh[id]) && (
      <div data-dikunci-oleh style={{ fontSize: 9.5, color: "var(--tm)", marginTop: 1 }}>Dikunci oleh {kunciSaya[id] ? "kamu" : dikunciOleh[id]}</div>
    )}
  </>
)} />
```

## Bukti pada pohon gabungan (cabang `merge-check/so-selisih-plus-petugas`)
- eslint bersih pada kedua berkas; vitest: seluruh tes #662 (`opname-petugas-*`, `petugas-panel*`), `HitungLangsung.test`, `opname-partial-daftar-hitung` lulus, ditambah `HitungLangsungPetugas.test.tsx` (2 tes: "Dikunci oleh Sari" tampil di tabel langsung; Buka kunci di tabel langsung memakai prompt alasan >= 3 huruf pada SO wajib-petugas, alasan pendek membatalkan).
- Basis data: migrasi PR ini TIDAK bergantung pada #662 (membaca tabelnya lewat `to_regclass`); uji native dijalankan pada rantai tanpa #662 dan dengan #662 dipasang SESUDAH kandidat (sakelar wajib petugas ON/OFF, paritas dengan penegak penyimpanan).
- Gerbang yang menyatu: bila sakelar wajib petugas MENYALA, hanya OWNER / petugas aktif yang ditugaskan (dan hanya barang kategori tugasnya) yang menerima data hitung langsung; yang lain 42501 -> layar lama tanpa stok sistem. Sakelar mati = semua yang boleh menghitung.

## Urutan merge
Tidak ada urutan wajib di sisi basis data (nomor `20261224500000` lalu `20261224600000`). Di sisi aplikasi, siapa pun yang merge kedua memakai penyelesaian di atas (beberapa baris).
