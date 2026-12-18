-- USULAN DAFTAR BAHAN OPERASIONAL MEDIS — 51 barang dari Usulan-Daftar-Bahan-Operasional-Medis-18Des.xlsx (sheet "Usulan daftar").
-- *** BELUM DIJALANKAN. Bukan migrasi. Hanya Reza/Andri yang boleh ACC daftar ini, lalu Owner menjalankannya di SQL editor. ***
--
-- Isi: 51 barang = 31 "hanya Bahan Operasional" + 20 "juga boleh di BMHP" (DUAL; kebutuhan nomor 10, 15, 16, 17 sesuai keputusan Andri 18 Des).
-- Mengisi tabel bahan_ops_medis_item (daftar putih). TIDAK menyalakan fitur dan TIDAK memilih akun beban: itu tetap di layar Pengaturan Owner.
-- Begitu fitur dinyalakan, barang "hanya Bahan Operasional" tidak bisa dipilih lagi sebagai BMHP BARU (riwayat BMHP lama tidak diubah).
--
-- Cara pakai (aman, bisa diulang):
--   1. Isi v_owner dengan id profil OWNER (select id, full_name from public.profiles where role='OWNER' and is_active).
--   2. Jalankan apa adanya = DRY-RUN: memeriksa semua baris (kode ada, nama+satuan sama persis, barang aktif & Persediaan, belum terdaftar)
--      dan mengeluarkan NOTICE per baris. Tidak menulis apa pun.
--   3. Setelah daftar di-ACC (hapus/ubah baris yang tidak jadi, ubah true/false dual bila perlu), ganti v_terapkan := true dan jalankan lagi.
--      Semua-atau-tidak-sama-sekali: satu kesalahan = galat yang memuat SEMUA masalah, tidak ada yang tertulis.
-- Pelaku di log = v_owner (ketikan manual, bukan sesi login: SQL editor tidak punya auth.uid()).
-- Kode barang diperiksa persis; kalau di sistem ada barang lain dengan kode sama, baris ditolak (tidak ada pencocokan mirip-mirip).
do $seed$
declare
  v_owner uuid := '00000000-0000-0000-0000-000000000000';  -- <== ISI id profil Owner
  v_terapkan boolean := false;                                 -- <== false = dry-run; true = tulis
  r record; it public.items%rowtype; v_masalah text[] := '{}'; v_n int := 0; v_dual int := 0; v_ids uuid[] := '{}';
begin
  if to_regclass('public.bahan_ops_medis_item') is null then raise exception 'SEED: migrasi bahan_operasional_medis belum terpasang'; end if;
  if not exists(select 1 from public.profiles p where p.id=v_owner and p.role::text='OWNER' and p.is_active) then
    raise exception 'SEED: v_owner bukan profil OWNER aktif'; end if;
  for r in select * from (values
  ('ALK-00099','Kasa Gulung','PCS',false), -- #1 Kasa · hanya Bahan Operasional · sudah dipakai BMHP 2x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00100','Kasa Potong','PCS',false), -- #1 Kasa · hanya Bahan Operasional · Usul masuk
  ('ALK-00061','Gloves','BOX_10',false), -- #2 Glove · hanya Bahan Operasional · sudah dipakai BMHP 7x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00162','Sarung Tangan Tanos','PCS',false), -- #2 Glove · hanya Bahan Operasional · Usul masuk
  ('OBT-00260','Micropore 3M Kecil','PCS',false), -- #3 Micropore · hanya Bahan Operasional · Usul masuk
  ('ALK-00114','Micropore 3M Sedang','PCS',false), -- #3 Micropore · hanya Bahan Operasional · sudah dipakai BMHP 1x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00058','Elastis bandage 5cmx4,5m','PCS',false), -- #4 Elastic bandage · hanya Bahan Operasional · sudah dipakai BMHP 4x (riwayat tidak diubah) · Perlu keputusan
  ('100905','alkohol 100ml','1ML',false), -- #5 Alkohol · hanya Bahan Operasional · sudah dipakai BMHP 1x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00004','Alkohol 5 Liter','BTL',false), -- #5 Alkohol · hanya Bahan Operasional · sudah dipakai BMHP 2x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00031','Cairan H2O2','1ML',false), -- #6 H2O2 · hanya Bahan Operasional · sudah dipakai BMHP 4x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00105','Leukoplas Roll Coklat','PCS',false), -- #7 Leukoplast · hanya Bahan Operasional · Usul masuk
  ('ALK-00106','Leukoplas Roll S','PCS',false), -- #7 Leukoplast · hanya Bahan Operasional · Usul masuk
  ('ALK-00199','Ultrafix 10x5','PCS',false), -- #8 Ultrafix · hanya Bahan Operasional · Usul masuk
  ('ALK-00109','Masker Altamed','PCS',false), -- #9 Masker · hanya Bahan Operasional · sudah dipakai BMHP 4x (riwayat tidak diubah) · Perlu keputusan
  ('ACC0001','Felis Underpad','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('UND001','Underpad 40x60','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('100454','Underpad Deo Sheet 44x32','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('100363','Underpad Deo Sheet 60x45','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('100364','Underpad Deo Sheet 60x90','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('U01','Underpad DR.J','LEMBAR',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('100220','Underpad Flower Garden 60x45','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('UNDR003','Underpad Otto','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('UNDR001','Underpad Sensi','PACK',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('UNDR002','Underpad Sensi PCS','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('UNDR004','Underpadku','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('100034','Underpadku Klinik','PCS',true), -- #10 Underpad (opsional, biasanya BMHP/ranap) · DUAL (juga boleh di BMHP) · sudah dipakai BMHP 54x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00192','TH4 Disinfektan','1L',false), -- #11 TH4 · hanya Bahan Operasional · sudah dipakai BMHP 1x (riwayat tidak diubah) · Perlu keputusan
  ('100525','Kapsul No 0','PAK',false), -- #12 Kapsul 0 sampai 3 · hanya Bahan Operasional · Usul masuk
  ('ALK-00096','Kapsul No 1','PAK',false), -- #12 Kapsul 0 sampai 3 · hanya Bahan Operasional · Usul masuk
  ('ALK-00097','Kapsul No 2','PAK',false), -- #12 Kapsul 0 sampai 3 · hanya Bahan Operasional · Usul masuk
  ('ALK-00098','Kapsul No 3','PAK',false), -- #12 Kapsul 0 sampai 3 · hanya Bahan Operasional · Usul masuk
  ('ALK-00102','Kertas Perkamen','PACK',false), -- #13 Perkamen · hanya Bahan Operasional · Usul masuk
  ('ALK-00028','Botol Spray 10ml','PCS',false), -- #14 Botol spray · hanya Bahan Operasional · Usul masuk
  ('ALK-00029','Botol Spray 20ml','PCS',false), -- #14 Botol spray · hanya Bahan Operasional · Usul masuk
  ('ALK-00030','Botol Spray 60ml','PCS',false), -- #14 Botol spray · hanya Bahan Operasional · Usul masuk
  ('ALK-00152','Pot Salep 10cc','PCS',true), -- #15 Pot salep 10 mg (kadang repack Peru Balsam) · DUAL (juga boleh di BMHP) · sudah dipakai BMHP 33x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00153','Pot Salep 20cc','PCS',true), -- #15 Pot salep 10 mg (kadang repack Peru Balsam) · DUAL (juga boleh di BMHP) · sudah dipakai BMHP 13x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00155','Pot Salep 30cc','PCS',true), -- #15 Pot salep 10 mg (kadang repack Peru Balsam) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('ALK-00156','Pot Salep 5gr','PCS',true), -- #15 Pot salep 10 mg (kadang repack Peru Balsam) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('ALK-00025','Botol Flip 30ml','PCS',true), -- #16 Botol plastik 30 ml (kadang repack lysine/ipakitin) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('ALK-00208','Botol Plastik 10ml','PCS',true), -- #16 Botol plastik 30 ml (kadang repack lysine/ipakitin) · DUAL (juga boleh di BMHP) · Perlu keputusan
  ('ALK-00026','Botol Plastik 30ml','BTL',true), -- #16 Botol plastik 30 ml (kadang repack lysine/ipakitin) · DUAL (juga boleh di BMHP) · sudah dipakai BMHP 17x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00207','Chlorhexidine 4%','1ML',true), -- #17 Chlorhexidine (opsional) · DUAL (juga boleh di BMHP) · sudah dipakai BMHP 14x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00157','Rivanol 100Ml','PCS',false), -- #18 Rivanol · hanya Bahan Operasional · Usul masuk
  ('ALK-00158','Rivanol 300ml','BTL',false), -- #18 Rivanol · hanya Bahan Operasional · sudah dipakai BMHP 1x (riwayat tidak diubah) · Perlu keputusan
  ('ALK-00020','Betadine 1liter','BTL',false), -- #19 Betadine dan Betadine Cina · hanya Bahan Operasional · Usul masuk
  ('ALK-00021','Betadine Tieh Ta Yao Gin','PCS',false), -- #19 Betadine dan Betadine Cina · hanya Bahan Operasional · Usul masuk
  ('ALK-00198','Ultrasound Gel ( Gel usg)','BTL',false), -- #20 Gel USG · hanya Bahan Operasional · sudah dipakai BMHP 4x (riwayat tidak diubah) · Perlu keputusan
  ('OBT-00168','Gusanex','BTL',false), -- #21 Gusanex · hanya Bahan Operasional · Usul masuk
  ('ALK-00094','Kapas','PCS',false), -- #22 Kapas · hanya Bahan Operasional · Usul masuk
  ('ALK-00093','Kapas 1kg','KG',false) -- #22 Kapas · hanya Bahan Operasional · Usul masuk
  ) as v(kode,nama,satuan,dual) loop
    select count(*) into v_n from public.items x where x.code=r.kode;
    if v_n<>1 then v_masalah:=v_masalah||format('%s: kode ditemukan %s kali (harus 1)',r.kode,v_n); continue; end if;
    select * into it from public.items x where x.code=r.kode;
    if it.name is distinct from r.nama or it.unit is distinct from r.satuan then
      v_masalah:=v_masalah||format('%s: nama/satuan di sistem "%s"/"%s", bukan "%s"/"%s"',r.kode,it.name,it.unit,r.nama,r.satuan); continue; end if;
    if not it.is_active or coalesce(it.item_type,'')<>'Persediaan' then v_masalah:=v_masalah||format('%s: tidak aktif / bukan Persediaan',r.kode); continue; end if;
    if exists(select 1 from public.bahan_ops_medis_item k where k.item_id=it.id) then v_masalah:=v_masalah||format('%s: sudah ada di daftar',r.kode); continue; end if;
    if it.id=any(v_ids) then v_masalah:=v_masalah||format('%s: baris ganda di skrip',r.kode); continue; end if;
    v_ids:=v_ids||it.id;
    raise notice '% | % | %', r.kode, rpad(r.nama,34), case when r.dual then 'DUAL (juga BMHP)' else 'hanya Bahan Operasional' end;
    if r.dual then v_dual:=v_dual+1; end if;
    if v_terapkan then
      insert into public.bahan_ops_medis_item(item_id,dual_bmhp,dibuat_oleh) values(it.id,r.dual,v_owner);
      insert into public.bahan_ops_medis_log(jenis,detail,actor_id)
        values('item_tambah',jsonb_build_object('item_id',it.id,'kode',it.code,'nama',it.name,'dual_bmhp',r.dual,'sebelumnya_dual_bmhp',null,'sumber','skrip seed 18 Des'),v_owner);
    end if;
  end loop;
  if cardinality(v_masalah)>0 then raise exception 'SEED_DITOLAK (% masalah, tidak ada yang ditulis): %',cardinality(v_masalah),array_to_string(v_masalah,' | '); end if;
  raise notice 'SEED % : % barang (% dual)', case when v_terapkan then 'DITULIS' else 'DRY-RUN (tidak ada yang ditulis)' end, cardinality(v_ids), v_dual;
end $seed$;
