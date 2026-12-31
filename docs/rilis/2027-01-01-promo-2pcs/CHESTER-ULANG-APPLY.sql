-- PILIHAN B Chester: 2 PCS potongan Rp2.000 BERLAKU KELIPATAN (4 PCS = Rp72.000, 6 PCS = Rp108.000) mulai 1 Jan 2027.
-- Pilih SALAH SATU: berkas ini ATAU CHESTER-APPLY.sql (pilihan A, satu potongan per struk seperti sekarang). BELUM DIJALANKAN; butuh ACC.
-- Baris BARU, bukan mengubah kelipatan baris lama: mengubah baris lama akan langsung mengubah harga Desember.
-- Tidak perlu perubahan aplikasi atau migrasi. Promo Chester lama (2 PCS dan 6 PCS) tidak disentuh dan berakhir sendiri 31 Des 2026.
do $chester$
declare
 v_sampai date := '2027-12-31';                  -- SATU-SATUNYA parameter tanggal akhir
 v_id constant uuid := 'b0270101-0000-4000-8000-000000000021';
 k_lama constant uuid := 'd086b412-830e-474a-9b5d-f8d134ed943b';
 v_n integer;
begin
 perform set_config('lock_timeout', '5s', true);
 if v_sampai is null or v_sampai < '2027-01-01' then raise exception 'CHESTER: tanggal akhir tidak sah'; end if;
 if exists (select 1 from public.promos where id = v_id) then raise exception 'CHESTER: promo berulang 2027 sudah ada'; end if;
 perform 1 from public.promos where id = k_lama and valid_until = '2026-12-31' and not kelipatan and auto_apply
  and rule->>'discount_mode' = 'package_total' and discount_type = 'nominal' and discount_value = 2000 and min_qty = 2 and cardinality(branch_ids) = 10 for update;
 if not found then raise exception 'CHESTER: promo 2 PCS tidak seperti yang diperiksa atau sudah diperpanjang; jalankan CHESTER-BATAL.sql dulu'; end if;
 if not exists (select 1 from public.promos where id = 'f2aee086-3c44-4c42-8fed-a022efc51d5c' and valid_until = '2026-12-31') then
  raise exception 'CHESTER: promo 6 PCS tidak lagi berakhir 31 Des 2026; periksa dulu';
 end if;
 insert into public.promos(id, name, promo_type, rule, is_active, branch_ids, valid_from, valid_until, min_qty, max_qty, kelipatan, auto_apply, discount_type, discount_value)
 select v_id, 'Chester Tuna 800gr — 2 Rp36.000', promo_type, rule || '{"suggest":"CHESTER 2 LEBIH HEMAT, berlaku kelipatan"}', true, branch_ids, '2027-01-01', v_sampai,
  min_qty, max_qty, true, true, discount_type, discount_value from public.promos where id = k_lama;
 insert into public.promo_items(promo_id, item_id) select v_id, t.item_id from public.promo_items t join public.items i on i.id = t.item_id
  where t.promo_id = k_lama and i.code = 'DRC8993374326703' and i.is_active and i.unit = 'PCS' and i.sell_price = 19000;
 get diagnostics v_n = row_count;
 if v_n <> 1 or (select count(*) from public.promo_items where promo_id = k_lama) <> 1 then raise exception 'CHESTER: barang atau harga normal Rp19.000 berubah'; end if;
end $chester$;
select id, name, min_qty, kelipatan, discount_value, valid_from, valid_until, is_active, cardinality(branch_ids) as cabang from public.promos
where id in ('b0270101-0000-4000-8000-000000000021', 'd086b412-830e-474a-9b5d-f8d134ed943b') order by valid_from;
