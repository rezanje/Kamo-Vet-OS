-- Koreksi harga faktur pembelian: TOLAK bila barang faktur sudah dikirim lewat Permintaan (kirim-permintaan / retur-permintaan).
--
-- Temuan (Dog Choize Lamb, FB.2026.12.00011, 15 Des 2026): faktur dikoreksi Rp449.500 -> Rp361.500 per sak. 50 kg sudah
-- dikirim DC LOJI -> Transit -> WH TKI lewat Permintaan (sumber mutasi 'kirim-permintaan' lalu 'terima-permintaan').
-- purchase_invoice_line_correction_run menghitung "terjual" = qty faktur - sisa lapisan di gudang faktur, jadi unit yang
-- dikirim dianggap terjual: selisih Rp176.000 masuk sebagai KREDIT HPP Penjualan (600001), persediaan tidak berubah, dan
-- lapisan di WH TKI tetap Rp17.980/kg. HPP terlalu kecil dan persediaan terlalu besar sebesar selisih itu.
--
-- Penjaga lama hanya menolak bila ada pengeluaran bersumber 'transfer%', 'terima-permintaan', 'produksi', 'retur-beli'
-- dari gudang faktur sejak faktur dibukukan. Sumber 'kirim-permintaan' (sisi gudang pengirim) dan 'retur-permintaan' lolos.
-- Perubahan ini HANYA menambah dua sumber itu ke daftar tolak (gagal tertutup). Tidak ada data yang diubah.
-- Perambatan biaya otomatis ke gudang lain = tindak lanjut terpisah (lihat PLAN-RILIS.md).
--
-- Fungsi yang diganti: public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean).
-- Dibuat dari definisi live (md5 dikunci), dua anchor tepat satu kali, ACL tidak berubah.

do $mig$
declare
 c_sig constant regprocedure:='public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)'::regprocedure;
 c_md5 constant text:='652893ad62f1b28b85214050b41d37ea';
 a1 constant text:='(m.source like ''transfer%'' or m.source in (''terima-permintaan'',''produksi'',''retur-beli''))';
 b1 constant text:='(m.source like ''transfer%'' or m.source in (''kirim-permintaan'',''retur-permintaan'',''terima-permintaan'',''produksi'',''retur-beli''))';
 a2 constant text:='Sebagian barang ini sudah dipindah gudang, dipakai produksi, atau diretur sejak faktur dibukukan (bukan terjual). Koreksi otomatis ditolak; rekonsiliasi manual';
 b2 constant text:='Sebagian barang ini sudah dikirim atau dipindah gudang (permintaan/transfer), dipakai produksi, atau diretur sejak faktur dibukukan (bukan terjual). Koreksi otomatis ditolak supaya HPP semua cabang tidak salah; rekonsiliasi manual';
 d text;acl_before text;n int;
begin
 if to_regprocedure('public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)') is null then
  raise exception 'Fungsi koreksi faktur (9 argumen) tidak ditemukan';end if;
 d:=pg_get_functiondef(c_sig);
 if position('kirim-permintaan' in d)>0 then raise notice 'Penjaga kirim-permintaan sudah terpasang; tidak ada perubahan';return;end if;
 if md5(d)<>c_md5 then raise exception 'Definisi koreksi faktur berubah dari yang diperiksa (md5 %). Tinjau ulang sebelum memasang',md5(d);end if;
 select proacl::text into acl_before from pg_proc where oid=c_sig;
 n:=(length(d)-length(replace(d,a1,'')))/length(a1);
 if n<>1 then raise exception 'Anchor daftar sumber ditemukan % kali (harus 1)',n;end if;
 n:=(length(d)-length(replace(d,a2,'')))/length(a2);
 if n<>1 then raise exception 'Anchor pesan ditemukan % kali (harus 1)',n;end if;
 d:=replace(replace(d,a1,b1),a2,b2);
 execute d;
 if position('''kirim-permintaan'',''retur-permintaan'',''terima-permintaan''' in pg_get_functiondef(c_sig))=0 then
  raise exception 'Penjaga kirim-permintaan tidak terpasang';end if;
 if (select proacl::text from pg_proc where oid=c_sig) is distinct from acl_before then raise exception 'ACL fungsi koreksi berubah';end if;
end
$mig$;
