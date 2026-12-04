# SO paksa (P_ALL) — alat dry-run, sidik, kalimat ACC, rollback

**Status: DRAFT. Belum diterapkan ke hosted. Belum ada eksekusi produksi.** Eksekusi hanya setelah (1) review independen lulus, (2) merge, (3) migrasi diterapkan oleh Owner/operator, (4) Andri meng-ACC kalimat di bawah dengan sidik yang dicetak dry-run pada saat itu.

## Berkas
| berkas | fungsi |
|---|---|
| `BRIEF-REVIEW-FORCE.md` | brief untuk reviewer independen |
| `dryrun-so-force-all.py` | dry-run P_ALL: baca-saja (hanya SELECT dalam `begin transaction read only`), simulasi per baris terbaru→terlama dengan aritmetika yang sama dengan fungsi, hasil per kelas, jurnal, dampak rak, sidik |
| `sofsha.py` | sidik kanonik (harus sama dengan `public.opname_force_doc_sha`; ada tes jawaban pasti di SQL dan Python) |
| `xcheck.py`, `xcheck-fixture.sql` | uji silang simulasi python vs fungsi SQL pada fixture fiktif (PG native) |
| `ROLLBACK.sql` | menghapus fungsi (dan tabel audit bila kosong). Koreksi yang sudah tersimpan adalah data dan tidak dibatalkan |

## Menjalankan dry-run (hosted, baca-saja; tidak mencetak rahasia)
```
python3 -I docs/evidence/2026-12-04-so-force-reversal/dryrun-so-force-all.py --out <folder-hasil>
```
Keluaran di folder itu: `so-force-plan-<ts>.json` (semua baris, kelas, nilai, takes), `plan-sha-force.json`, `SUMMARY.md` (angka per kelas dan kalimat ACC), `apply-calls-<ts>.json` (argumen persis tiap panggilan, urut terbaru→terlama; **tidak dijalankan oleh script**).
Argumen `--exclude-docs OPR.00004` adalah bawaan hosted (koreksi satuan 31 unit bernilai 0, bukan selisih SO).

## Sidik
- `doc_sha` per dokumen = sha256(`so-force-v1|<result_id>\n` + baris `item_id|cls|selisih|stock_after|value` urut `item_id`, angka dinormalkan tanpa nol di belakang). Dihitung ulang oleh fungsi di server (`p_acc_sha` harus sama; kunci permintaan `so-force-<no_hasil>-<8 hex>`).
- `plan_sha` = sha256(`so-force-plan-v1\n` + baris `no_hasil|doc_sha` urut `no_hasil`, hanya dokumen tanpa penahan faktur/beban). Kalimat ACC memuat 16 hex pertama.
- Sidik hanya berlaku untuk keadaan saat dry-run. Toko menjual terus, jadi saat eksekusi fungsi memeriksa ulang tiap baris dan **melewati** yang kelas/stok/nilai/selisihnya berubah (dilaporkan, tidak pernah diam-diam); lakukan dry-run ulang tepat sebelum eksekusi dan bandingkan angka.

## Templat kalimat ACC (Andri menyalin; isi dari `SUMMARY.md` terbaru)
> ACC balik paksa SO tertahan kebijakan P_ALL: **{N} baris, {D} dokumen** (kelas a {a}, d {d}, b {b}, c {c}), persediaan berubah **Rp{X}** (laba berubah Rp{X}), stok minus **{U} unit pada {L} baris** (nilai HPP Rp{V}; barang itu tidak bisa dijual sampai ada penerimaan), baris yang berubah kelas lebih berat/stok di bawah batas/nilai sejak dry-run dilewati dan dilaporkan, tidak ada baris di luar sidik, fungsi migrasi sha **{8 hex berkas migrasi}** lulus uji native + review independen, sidik rencana **{16 hex}**. SEMUA SO BIAR STOK NYA KEMBALI KE SEBELUM DI HITUNG.

`SUMMARY.md` mencetak kalimat itu dengan angka terisi (kecuali sha berkas migrasi: `sha256sum supabase/migrations/20261224300000_so_force_reversal.sql | cut -c1-8`).

## Urutan eksekusi (BUKAN untuk dijalankan sekarang)
1. Dry-run ulang → angka sama dengan ACC (kelas/baris/dokumen) atau selisih dijelaskan ke Andri.
2. Untuk tiap panggilan di `apply-calls`, urut terbaru→terlama, sebagai OWNER: pertama `p_dry := true` (kunci/sidik sama), periksa `skipped` kosong atau hanya yang diperkirakan; lalu `p_dry := false`. Berhenti di dokumen pertama yang hasilnya tak terduga.
3. Setelah semuanya: dry-run lagi (harus 0 baris tertahan di rencana kecuali yang dilewati), cek invarian (lapisan = max(stok,0), jurnal seimbang, neraca).
4. Barang bersaldo minus: daftar dari `plan-so-force-*.json` (baris dengan `neg_qty > 0`) → Owner memutuskan penerimaan/SO untuk menutupnya.
