-- Promo campur varian Bolt 800gr / Cat Choize Adult: izinkan bentuk KEDUA, hanya "2 PCS Rp38.000".
--
-- Permintaan Andri (29 Des 2026): tingkat 6 PCS Rp110.000 berhenti 31 Des 2026, tingkat 2 PCS Rp38.000 lanjut mulai 1 Jan 2027.
-- Migrasi ini TIDAK membuat, mengubah, atau mematikan promo apa pun. Baris promo 2027 adalah langkah data terpisah
-- (docs/rilis/2027-01-01-promo-2pcs), dijalankan SETELAH aplikasi yang mengenal bentuk ini terpasang.
--
-- Yang berubah:
--   1. promos_discount_mode_valid  : rule.quantity_pool boleh bentuk lama [6:110000, 2:38000] ATAU bentuk baru [2:38000].
--   2. quantity_pool_active_scope_unique (satu pool aktif per scope, tanpa melihat tanggal) diganti kendala eksklusi: dalam satu
--      scope, dua pool aktif tidak boleh TUMPANG TINDIH tanggal. Dengan begitu pool 2027 bisa disiapkan selagi pool 2026 masih jalan.
--      Jaminan terhadap dua aktivasi bersamaan tetap ada (kendala eksklusi menunggu transaksi lain, sama seperti indeks unik).
--   3. quantity_pool_target_guard  : pemeriksaan "overlapping active pools" ikut melihat tanggal.
--   4. quantity_pool_finalize_guard: menerima dua bentuk itu; potongan dihitung dari bentuk milik promo yang dipakai. Rumus lama tidak diubah.
-- Yang TIDAK berubah: scope/kode barang, harga normal, satuan, klaim, snapshot, retur, ubah struk, lantai HPP, ACL.
-- Semua tambalan memakai jangkar eksak di atas definisi berjalan dan gagal tertutup bila definisinya sudah berubah.
begin;
set local lock_timeout = '5s';

do $mig$
declare
 lama constant text := '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000},{"qty":2,"total":38000}]}';
 baru constant text := '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000}]}';
 definisi text; jangkar text; p record; acl_sebelum text; acl_sesudah text;
begin
 -- 1. CHECK: ambil definisi berjalan, ganti tepat satu perbandingan bentuk.
 select pg_get_constraintdef(oid) into definisi from pg_constraint
  where conrelid = 'public.promos'::regclass and conname = 'promos_discount_mode_valid';
 jangkar := format('((rule -> ''quantity_pool''::text) = %L::jsonb)', lama::jsonb::text);
 if definisi is null or (length(definisi) - length(replace(definisi, jangkar, ''))) / length(jangkar) <> 1 then
  raise exception 'POOL2_DRIFT: promos_discount_mode_valid berubah; tinjau sebelum rilis';
 end if;
 definisi := replace(definisi, jangkar, format('((rule -> ''quantity_pool''::text) in (%L::jsonb, %L::jsonb))', lama::jsonb::text, baru::jsonb::text));
 alter table public.promos drop constraint promos_discount_mode_valid;
 execute 'alter table public.promos add constraint promos_discount_mode_valid ' || definisi;

 -- 2. Satu pool aktif per scope PER TANGGAL. Tanggal kosong = tanpa batas, jadi tumpang tindih dengan semuanya.
 if to_regclass('public.quantity_pool_active_scope_unique') is null then
  raise exception 'POOL2_DRIFT: indeks quantity_pool_active_scope_unique tidak ada';
 end if;
 alter table public.promos add constraint quantity_pool_active_scope_period
  exclude using gist ((rule->>'quantity_pool_scope') with =, daterange(valid_from, valid_until, '[]') with &&)
  where (is_active and rule->>'discount_mode' = 'quantity_pool');
 drop index public.quantity_pool_active_scope_unique;

 -- 3 dan 4. Fungsi: jangkar eksak, tepat satu kali, hak akses tidak berubah.
 for p in select * from (values
  (1, 'public.quantity_pool_target_guard()',
   $a$where a.promo_id=p.id and other.is_active and other.rule->>'discount_mode'='quantity_pool') then$a$,
   $b$where a.promo_id=p.id and other.is_active and other.rule->>'discount_mode'='quantity_pool'
     and daterange(p.valid_from,p.valid_until,'[]') && daterange(other.valid_from,other.valid_until,'[]')) then -- POOL2_PERIODE$b$),
  (2, 'public.quantity_pool_finalize_guard()',
   format($a$if p.rule->'quantity_pool' is distinct from '%s'::jsonb then$a$, lama),
   format($b$if p.rule->'quantity_pool' is distinct from '%s'::jsonb
   and p.rule->'quantity_pool' is distinct from '%s'::jsonb then -- POOL2_BENTUK$b$, lama, baru)),
  (3, 'public.quantity_pool_finalize_guard()',
   $a$discount:=floor(q/6)*10000+floor(mod(q,6)/2)*2000;$a$,
   $b$discount:=case when jsonb_array_length(p.rule->'quantity_pool'->'tiers')=1 then floor(q/2)*2000 -- POOL2_HITUNG: hanya 2 PCS Rp38.000
   else floor(q/6)*10000+floor(mod(q,6)/2)*2000 end;$b$)
 ) x(urut, sig, old_text, new_text) order by urut loop
  definisi := pg_get_functiondef(p.sig::regprocedure);
  if (length(definisi) - length(replace(definisi, p.old_text, ''))) / length(p.old_text) <> 1 then
   raise exception 'POOL2_DRIFT: % berubah; tinjau sebelum rilis (jangkar %)', p.sig, p.urut;
  end if;
  select proacl::text into acl_sebelum from pg_proc where oid = p.sig::regprocedure;
  execute replace(definisi, p.old_text, p.new_text);
  select proacl::text into acl_sesudah from pg_proc where oid = p.sig::regprocedure;
  if acl_sebelum is distinct from acl_sesudah then raise exception 'POOL2_DRIFT: hak akses % berubah', p.sig; end if;
 end loop;
end $mig$;
commit;
