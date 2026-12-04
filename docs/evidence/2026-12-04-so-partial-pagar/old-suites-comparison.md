# Suite SQL lama yang memposting SO SEBAGIAN (jalur lama) — dibandingkan di klon native, pagar ON (4 Des 2026)

Cara: klon dari `tpl_base` (rantai main f7436bbf TANPA kandidat) dan `tpl_cand` (+ migrasi pagar), satu klon BARU per proses. "orig" = berkas `origin/main`, "patched" = berkas di cabang ini
(tambahan satu blok `do $$ ... update opname_partial_gate set enabled=false ...` bila tabelnya ada; OFF = perilaku lama, jadi suite tetap menguji jalur lama dan tetap lulus di rantai tanpa kandidat).

| Suite | base+orig | cand+orig | cand+patched | Catatan |
|---|---|---|---|---|
| opname_price_report.sql | lulus | GAGAL: OPNAME_PARTIAL_LAPORAN (menguji kuitansi/laporan harga SO sebagian) | lulus | RED tanpa tambalan, GREEN dengan tambalan |
| so_surplus_hpp.sql (151 pernyataan) | lulus | GAGAL di S10 (SO sebagian memposting) | lulus (151) | idem |
| cegah_selisih_so.sql (196 pernyataan) | lulus (196) | GAGAL di S16 "barang dalam lingkup diterima" (137 lulus sebelum gagal) | lulus (196) | idem; runner resmi `test-cegah-selisih-so-postgres.py` hijau dengan kandidat (196) |
| opname_posting_atomic.sql, segmen `i02-guards` (diekstrak + prelude + reject_post) | lulus | GAGAL (insert langsung hasil lama untuk SO bersilsilah daftar) | lulus | sisa berkas gagal di base juga pada "mixed two distinct balanced journals" (suite lama yang tidak dirawat; keterbatasan harness, tidak terkait pagar) |
| opname_draft_cancel.sql | gagal (FK gudang: prelude milik runner Docker) | sama | sama | tidak dapat diverifikasi di sini; baris 53 memakai `reject` generik (pesan apa pun lolos) |
| stock_document_corrections.sql, sales_opname_access.sql, so_kasbon_neto.sql | lulus | lulus | lulus | tidak terpengaruh |
| activity_audit_inventory.sql, rekap_setoran(.regresi).sql | gagal di base | sama | sama | gagal di base juga (prelude/fixture lama), tidak terkait pagar |

Runner neighbour (`--neighbours`, `ship-so-pagar-partial/neighbours.log`): test-so-kasbon-neto, test-cegah-selisih-so, test-koreksi-so-per-baris hijau dengan kandidat (121 / 196 / 188 pernyataan);
test-opname-posting, test-opname-posting-native, test-opname-cancel, test-f1-opname-akun-selisih, test-so-surplus-hpp memerlukan Docker (`Cannot connect to the Docker daemon`): gagal SAMA di tree murni dan di tree kandidat
(harness limit, TIDAK diverifikasi lewat runner; suite SQL-nya diverifikasi manual di klon native seperti tabel di atas).
