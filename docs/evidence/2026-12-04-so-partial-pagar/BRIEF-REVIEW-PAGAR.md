# BRIEF REVIEW INDEPENDEN — Pagar Darurat SO Partial (C0)

Tanggal 4 Des 2026. Repo rezanje/Kamo-Vet-OS, cabang `fix/so-partial-pagar-darurat` (DRAFT PR, dari origin/main f7436bbf). Worktree `/opt/data/kamo-wt-so-pagar`. Folder bukti: `/opt/data/kamo-cost-missing-evidence/ship-so-pagar-partial/`.
Perintah Andri: "GO SO PAGAR PARTIAL DARURAT" (SO partial = laporan saja nanti; SO global tidak berubah). Ini hanya irisan C0: **hentikan posting SO sebagian** sampai mode laporan (PR C) ada.
**Jangan merge, jangan apply ke hosted** (ship terpisah setelah review ini). Tidak ada satu pun tulis ke hosted yang dilakukan pekerjaan ini (hanya `begin transaction read only`).

## 1. Apa yang berubah (hash sha256 berkas final di commit)
| Berkas | sha256 |
|---|---|
| supabase/migrations/20261224200000_so_partial_pagar_darurat.sql | 137221e61789ab8ae735830f293a028089b491ab55ce9b59283aac02e29e15b0 |
| supabase/tests/so_partial_pagar.sql (91 pernyataan) | 8c1855dc5431fba5823e98090ef9db8d778af39d112a437f2272727e14d925db |
| scripts/test-so-partial-pagar-postgres.py (runner: green/baseline/diff/mutations/conc/neighbours) | ceced5b092ec48d1c62fc071ec3ab72fda91c19086a59924b6978f6dd09d95a3 |
| docs/evidence/2026-12-04-so-partial-pagar/rollback.sql | c4672a4e45f68fa334984e5f070b37a2ba0b49be650aff59a2b89d4eb24ddc14 |
| src/lib/opname-partial-gate.ts | 20c2f9d13b8457581a59a6646f26acdcdce15437565eb830ac34af8fcda2b75d |
| src/app/(app)/pos/opname/actions.ts (simpanHasil) | 07f01154fa05e8ff1144492da727ce84aeb70249478546c29c6791f894141617 |
| src/app/kasir/opname/[id]/HitungForm.tsx | 2224d31849f181227e1f3c0d97622c96c0eb6b2e508e61e4e5514cc5806cf026 |
| src/app/kasir/opname/[id]/DaftarHitung.tsx | 1b8f8f528c2d1db11bc6f2381fe905d1d3c2fbe6383d391b6dc40c84546de1d3 |
Juga: 4 suite SQL lama diberi satu blok "sakelar OFF" (cegah_selisih_so, so_surplus_hpp, opname_price_report, opname_posting_atomic) karena memang menguji jalur posting SO sebagian lama (lihat `old-suites-comparison.md`); 4 berkas vitest baru.
Migrasi: 174 baris, **tanpa begin/commit sendiri** (satu transaksi oleh pemasang), `set local lock_timeout='10s'`, nomor 20261224200000 (hosted max = main max = 20261224100000, dibaca 4 Des; cek ulang sebelum apply).

## 2. Desain dan alasannya
- **SO sebagian** = perintah (`opname_orders`) yang PUNYA baris di `opname_order_items` pada saat posting — definisi yang sama dengan `post_opname_atomic` ("Hitungan di luar lingkup") dan seluruh layar. Tidak ada kolom jenis. **Global** = tanpa baris daftar (termasuk gaya OPO.00033: hitungan terkunci tanpa daftar). Daftar kosong = global; daftar diubah = ikut daftar saat posting (diuji S4c/S4d/S4e dan konkurensi C2/C3).
- **Tempat pagar**: trigger `a00_opname_partial_fence` BEFORE INSERT per baris pada `opname_results`. Alasan: `post_opname_atomic` membuat baris hasil (`insert into public.opname_results`) SEBELUM menyentuh stok (`stock_in_fifo`/`issue_stock_document_recorded`), jurnal (`opname_posting_journal`), kuitansi, faktur selisih, tagihan karyawan → satu RAISE membatalkan seluruh transaksi tanpa efek. Migrasi memeriksa urutan itu pada definisi yang terpasang dan menolak dipasang bila berubah. Nomor OPR (`opname_posting_number` = max+1 dari `opname_results`, kunci advisory per transaksi, tanpa sequence) tidak terpakai.
  `post_opname_atomic` TIDAK diedit: md5 hosted `0043c6c343ed5c0dc6e7fc07c1cc1ce9` = md5 rantai native main (dicek 4 Des via baca-saja). Nama `a00_` berjalan paling awal di antara trigger BEFORE per-baris (urutan trigger = alfabet), jadi pesan pagar mengalahkan `opname_posted_result_fence` dll.
- **Kenapa tidak di dalam post_opname_atomic**: fungsi uang berjangkar di rantai 20261023..20261217 (+ hosted); mengeditnya menambah risiko regresi global. Konsekuensi yang disengaja: pemeriksaan yang di dalam fungsi dan berjalan SEBELUM insert hasil (akses/peran, validasi hitungan, "belum dikunci dan stok bergerak", "perlu diulang", periode tutup) tetap memberi pesan lamanya; pesan pagar muncul sesudah semuanya lolos. Satu pesan lama yang ada SESUDAH insert ("Harga modal barang X belum ada") kini digantikan pesan pagar (tetap penolakan bersih; dibuktikan diferensial, dihitung di bawah).
- **Pesan**: `OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.` SQLSTATE `P0001` + HINT (supaya `simpanHasil` lama pun meneruskannya karena ia meneruskan P0001/42501).
- **Sakelar darurat**: `public.opname_partial_gate` (satu baris, `id boolean pk check(id)`, `enabled default true`, `note`, `changed_at`, `changed_by`) + `opname_partial_gate_log` (append-only). RLS aktif, `revoke all` dari semua peran klien. Trigger audit: ubah `enabled` wajib `note` ≥3 karakter, jam/aktor diisi server (`now()`, `auth.uid()`), setiap UPDATE tercatat (aktor, `current_user`, `session_user`, lama→baru, alasan); DELETE/TRUNCATE ditolak; id tidak bisa diubah. **Baris sakelar hilang = pagar TETAP menyala** (`coalesce(...,true)`, gagal tertutup).
  Matikan (Owner via SQL): `update public.opname_partial_gate set enabled=false, note='alasan';` Nyalakan lagi: `... enabled=true, note='...'`.
- **Pembaca untuk aplikasi**: `opname_partial_gate_aktif()` (plpgsql DEFINER, `deny_admin_online`, EXECUTE hanya authenticated). Gagal baca / fungsi belum ada / bukan boolean = aplikasi menganggap pagar MENYALA.
- **Pagar Admin Online** (#549): tidak menjalankan `fence_all()/guard_all()` (menyentuh objek milik orang lain di hosted); memasang trigger `zz_admin_online_write_fence` + policy `admin_online_fence_r` hanya pada 2 tabel baru (kode salinan dari fence_all). Diuji: `guard_all()/fence_all()` pada rantai kandidat → 0/0.

## 3. Perilaku (ringkas)
| Keadaan | Hasil |
|---|---|
| SO global, pagar ON atau OFF | persis seperti hari ini (diferensial byte-identik, 240 kasus × 2) |
| SO sebagian (ada daftar), pagar ON (bawaan) | `post_opname_atomic` → `OPNAME_PARTIAL_LAPORAN`; stok/lapisan/mutasi/jurnal/hasil/kuitansi/faktur/tagihan/nomor OPR TIDAK berubah; coba ulang = galat sama |
| SO sebagian, sakelar OFF | perilaku lama persis (diferensial 240 kasus identik) |
| baris sakelar hilang / tak terbaca | pagar ON |
| insert langsung ke `opname_results` (API/SQL, peran apa pun) untuk SO sebagian | ditolak (deny-by-default); untuk SO global tidak berubah |
| Kunci / Buka / hitung / buat perintah / tambah daftar | tidak berubah (S5 sebagai peran authenticated) |
| Koreksi SO per baris, pembatalan draf, baca hasil lama, retry hasil lama (already_posted) | tidak berubah (S8/S9; fungsi byte-identik) |
| Aplikasi: SO sebagian + pagar ON | tombol "Simpan semua & sesuaikan stok" nonaktif + keterangan "SO partial hanya laporan, belum bisa disimpan sebagai penyesuaian. Fitur laporan sedang disiapkan."; Kunci tetap jalan; `simpanHasil` menolak ramah SEBELUM memanggil RPC |

## 4. Peta jalur lain yang bisa memposting / membuat hasil SO sebagian
| Jalur | Status |
|---|---|
| `post_opname_atomic` (satu-satunya fungsi di hosted yang meng-insert `opname_results`; diperiksa `pg_proc.prosrc` hosted: 0 fungsi lain, `other_inserters=0`) | **DIBLOKIR** (trigger) |
| Insert langsung `opname_results` oleh klien (RLS `opr_all using(true)`, hak tabel penuh di hosted) atau SQL superuser | **DIBLOKIR** untuk SO sebagian (S11), kecuali sakelar OFF |
| `opname_posting_receipts`, `stock_*` fifo | tidak ada hak klien (relacl hanya postgres); kuitansi baru lahir hanya di post_opname_atomic setelah hasil |
| `correct_stock_document` / `preview_stock_document_correction` / `stock_correction_plan` (Koreksi SO per baris, dipakai agen pembalikan 12 OPR) | **DIKECUALIKAN**: tidak meng-insert hasil; fungsi byte-identik; uji S9 dan runner `test-koreksi-so-per-baris` (188 pernyataan hijau dengan kandidat) |
| `cancel_opname_draft` | **DIKECUALIKAN**, tidak berubah (S9); pembatalan draf dengan hitungan terkunci tetap ditolak seperti dulu |
| `charge_opname_variance_to_employees`, `read_opname_*`, `setoran_so_terakhir`, alert nilai minus | hanya membaca hasil / bukan penulis hasil; tidak berubah |
| `kamo_maintenance.reset_operational_tables`, `reset_simulasi_barang_dan_stok` | menghapus, tidak meng-insert hasil; di luar lingkup |
| `so-surplus-legacy-runner.py` (`/opt/data/kamo-cost-missing-evidence/ship-so-surplus-hpp/legacy/`, di luar repo) | **TIDAK menulis hasil**: skrip koreksi nilai historis OPR yang sudah ada (butuh ACC + plan-sha); tidak memanggil post_opname_atomic; `exempt` |
| Skrip impor/repo (`scripts/`, `src/`) | grep: tidak ada insert `opname_results` selain 2 migrasi sejarah post_opname_atomic (runner menegaskannya) |
| Lubang yang TIDAK ditutup (lihat 5.1): menghapus daftar barang lalu memposting sebagai global | masih mungkin untuk peminta berhak lewat API (RLS `using(true)` pada `opname_order_items`); desain PR C menutupnya |

## 5. Cara menyerang (urutan saran)
1. **Hapus/ubah daftar lalu posting**: staf dengan akses API menghapus baris `opname_order_items` dari perintah sebagian Terbuka (RLS `using(true)`; aplikasi tidak punya UI itu) → perintah itu dianggap global → posting jalan seperti dulu. Ini konsekuensi dari ketentuan "penentuan berdasarkan daftar saat posting" (permintaan tertulis) dan C0 sengaja minimal; PR C (design 2.2 butir 3) menambah trigger BEFORE DELETE. Putuskan apakah C0 perlu trigger hapus (usul: tidak; risiko = penyalahgunaan sengaja, bukan salah klik; tidak ada UI).
2. **Buat perintah global baru dan hitung hanya sebagian barang** → diposting sebagai global (hanya barang yang dihitung diproses). Itu justru jalur resmi "pakai SO global untuk penyesuaian"; bukan kebocoran, tapi tahu bahwa ini yang akan dipakai staf.
3. **Kondisi lomba**: tambah barang ke daftar saat posting menunggu / kosongkan daftar saat posting menunggu / flip sakelar saat posting berjalan (konkurensi C1–C5, dua sesi nyata; semua pada kunci baris perintah yang sudah dipakai trigger `guard_completed_opname_counts` pada `opname_order_items`).
4. **Sakelar**: coba ubah/hapus/truncate lewat peran klien, owner via API, `session_replication_role=replica` (superuser: bisa lewat; itu sama seperti semua trigger lain di repo — pagar bukan pertahanan terhadap superuser), baris dihapus dengan trigger dimatikan (tetap ON).
5. **Pesan**: pastikan tidak ada jalur di mana galat lain dibungkus lalu menelan kode (`simpanHasil` meneruskan P0001/42501 dan menghapus awalan kode).
6. **Urutan trigger**: tambahkan trigger BEFORE bernama `a00_*`/`a000_*` lain pada `opname_results`? (hanya memengaruhi urutan pesan).
7. **Admin Online**: panggil `opname_partial_gate_aktif()` sebagai ADMIN_ONLINE (ditolak), tulis tabel baru (fence + tanpa hak).
8. **Idempotensi hasil lama**: SO sebagian yang SUDAH diposting + retry payload sama → kuitansi lama (pagar tidak terlibat karena `already_posted` kembali sebelum insert).

## 6. Gerbang untuk dijalankan ulang (semua pada rantai native PG17 milik sendiri, tanpa URL DB; heavy lock `flock /opt/data/kamo-heavy-test.lock`)
```
cd /opt/data/kamo-wt-so-pagar
export SP_BASE_TREE=/opt/data/kamo-wt-so-pagar-base   # worktree murni origin/main f7436bbf
for m in "" --baseline --diff --conc --mutations --neighbours; do
  flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-so-partial-pagar-postgres.py --pg-bin /opt/data/kamo-pg-harness/bin $m --json /tmp/sp$m.json; done
```
Hasil saya (dijalankan 4 Des pada berkas final di atas; `green.json baseline.json diff.json conc.json mutations.json neighbours.json` di folder bukti):
- `green`: 18/18 — identitas (TIDAK ada fungsi/trigger/policy/kolom/constraint/indeks lama yang berubah; fungsi baru tepat 4; `post_opname_atomic` dst byte-identik), suite SQL 91 pernyataan hijau, pemasangan kedua gagal tertutup, **ROLLBACK native** (digest fungsi+ACL, trigger, policy, kolom, constraint, indeks = rantai sebelum kandidat; sesudah rollback SO sebagian memposting lagi), Admin Online 0/0, survei insert hasil.
- `baseline` (RED, tanpa kandidat): suite gagal 48 pernyataan (semua kasus inti pagar), 42 pernyataan regresi tetap lulus di rantai lama; **cacat ditunjukkan**: SO sebagian 2 barang di rantai lama memposting (stok 10→7 dan 10→12, 2 mutasi, 1 jurnal neto 720010 Rp5.000, status Selesai).
- `diff`: 240 kasus acak (160 tanpa gerakan + 80 dengan penjualan/penerimaan sesudah kunci; barang kurang/lebih/lapisan Rp0/habis/Buka-kunci-ulang): GLOBAL identik byte (ON dan OFF) dengan rantai tanpa kandidat (203 diposting, 37 ditolak aturan lama); SEBAGIAN + OFF identik dengan perilaku lama (203 diposting); SEBAGIAN + ON: 203 yang akan diposting kini ditolak `OPNAME_PARTIAL_LAPORAN` dengan snapshot (stok, lapisan, mutasi, jurnal, hasil, kuitansi, item hasil) dan nomor OPR berikutnya tidak berubah; yang ditolak aturan lama lebih awal tetap memberi pesan lama; yang ditolak "Harga modal belum ada" (setelah insert) kini mendapat pesan pagar.
- `conc` 7/7 (dua sesi memposting bersamaan; daftar dikosongkan saat posting menunggu → diposting sebagai global; barang ditambah saat posting menunggu → ditolak; sakelar OFF belum commit → posting tidak menunggu dan ditolak, sesudah commit berhasil; penjualan berjalan; neraca nol, stok = lapisan).
- `mutations` 38 mutan + kontrol: **38/38 terbunuh** (beberapa mati saat `apply` oleh blok cek pemasangan; sisanya mati oleh suite; 3 yang sempat selamat — truncate log, ubah id, ubah post_opname_atomic — diperbaiki dengan test baru lalu dibunuh). Daftar + alasan di `mutants-detail.json`. Tidak ada mutan setara yang dibiarkan.
- `neighbours` (pohon murni vs kandidat): `test-so-kasbon-neto` 121, `test-cegah-selisih-so` 196 (dengan tambalan OFF), `test-koreksi-so-per-baris` 188 hijau; 5 runner lain butuh Docker → gagal SAMA di kedua pohon (tidak terverifikasi lewat runner; suite SQL-nya dibandingkan manual: `old-suites-comparison.md`; 4 suite/segmen (cegah_selisih_so, so_surplus_hpp, opname_price_report, segmen i02-guards dari opname_posting_atomic) menguji jalur lama dan MERAH tanpa tambalan OFF, HIJAU dengan tambalan).
- vitest penuh: 1190 berkas lulus, 12025 tes lulus, 16 dilewati; tambahan: opname-partial-gate (4), opname-partial-pagar-action (8), opname-partial-pagar-ui (6), opname-partial-daftar-hitung (4). `tsc --noEmit` (heap 6 GB) bersih; eslint berkas berubah bersih. CI "Technical checks" pada head persis adalah bukti build.

## 7. Penilaian risiko apply-ke-hosted (belum dilakukan)
Rendah. Aditif: 2 tabel kecil, 4 fungsi, 1 trigger pada `opname_results`; tidak mengubah fungsi/data lama; `CREATE TRIGGER` mengambil kunci SHARE ROW EXCLUSIVE pada `opname_results` (tabel kecil; `lock_timeout 10s`; migrasi gagal bersih bila terlambat). Cek baca-saja hosted (4 Des): hosted max 20261224100000; tepat 1 `post_opname_atomic` (tidak ada overload); 0 fungsi lain meng-insert `opname_results`; objek pagar belum ada; `deny_admin_online/write_fence/is_admin_online` ada; md5 definisi `post_opname_atomic` hosted = rantai native; OPO Terbuka = 0 (OPO.00033 sudah dibatalkan agen pembalikan); 1378 baris daftar pada 32 perintah sebagian (semua sudah Selesai/Batal). **Dampak operasional segera setelah apply**: SO sebagian baru tidak bisa disimpan sebagai penyesuaian (itu tujuannya); SO global dan semua yang lain tidak terpengaruh. Pembalikan 12 OPR oleh agen lain memakai Koreksi SO per baris + `cancel_opname_draft`: tidak terpengaruh (diuji).
Saran prosedur ship (di luar tugas ini): urutan DB dulu → app. App lama + DB baru: `simpanHasil` lama meneruskan pesan `OPNAME_PARTIAL_LAPORAN: ...` apa adanya (tombol belum nonaktif sampai app baru live). App baru + DB lama: `opname_partial_gate_aktif` tidak ada → app menganggap pagar menyala (tombol nonaktif) padahal DB masih mengizinkan → karena itu DB harus diterapkan lebih dulu. Wajib: pra-cek baca-saja ulang (max migrasi, anchor, overload), cadangan definisi, probe kompilasi dalam transaksi hosted yang di-rollback (migrasi + ROLLBACK.sql + digest) — **belum dilakukan di sini**, apply atomik, readback (trigger ada & aktif, sakelar 1 baris enabled=true, ACL, md5 `post_opname_atomic` tidak berubah, `guard_all/fence_all` 0/0, buat SO sebagian uji dalam transaksi rollback: ditolak), baru merge/deploy.

## 8. Tidak diverifikasi
- Layar nyata (tanpa login): tombol nonaktif/keterangan hanya dibuktikan lewat jsdom + mock; pesan server action lewat mock Supabase. PostgREST meneruskan `error.code='P0001'` dan `message` (dipakai kode lama sebelum ini), tidak diuji ulang ke hosted.
- Apply/rollback di hosted (tidak dilakukan, sesuai perintah).
- 5 runner neighbour berbasis Docker; sisa suite lama (`opname_draft_cancel`, `activity_audit_inventory`, `rekap_setoran*`) gagal di rantai dasar juga karena prelude runner Docker.
- Perilaku sesudah PR C (mode laporan): di luar C0; sakelar C0 tidak bergantung padanya.
- `session_replication_role=replica` atau superuser melewati trigger (seperti semua pagar trigger lain).
