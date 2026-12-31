-- PILIHAN A Chester: perpanjang apa adanya, SATU potongan Rp2.000 per struk (4 PCS = Rp74.000). Pilihan B: CHESTER-ULANG-APPLY.sql. Tidak perlu perubahan aplikasi. BELUM DIJALANKAN; butuh ACC.
-- Promo Chester 6 PCS (f2aee086) tidak disentuh dan berakhir sendiri 31 Des 2026.
-- Jalankan paling lambat 31 Des 2026. Sesudah itu promo dimatikan otomatis dan berkas ini menolak jalan.
do $chester$
declare
 v_sampai date := '2027-12-31';                  -- SATU-SATUNYA parameter tanggal akhir
begin
 perform set_config('lock_timeout', '5s', true);
 if v_sampai is null or v_sampai < '2027-01-01' then raise exception 'CHESTER: tanggal akhir tidak sah'; end if;
 if not exists (select 1 from public.promos where id = 'f2aee086-3c44-4c42-8fed-a022efc51d5c' and valid_until = '2026-12-31') then
  raise exception 'CHESTER: promo 6 PCS tidak lagi berakhir 31 Des 2026; periksa dulu';
 end if;
 if exists (select 1 from public.promos where id = 'b0270101-0000-4000-8000-000000000021' and is_active) then
  raise exception 'CHESTER: promo berulang 2027 (pilihan B) masih aktif; pilih salah satu';
 end if;
 update public.promos set valid_until = v_sampai
 where id = 'd086b412-830e-474a-9b5d-f8d134ed943b' and name = 'CHESTER' and is_active and auto_apply and not kelipatan
  and rule->>'discount_mode' = 'package_total' and discount_type = 'nominal' and discount_value = 2000 and min_qty = 2
  and valid_until = '2026-12-31' and cardinality(branch_ids) = 10;
 if not found then raise exception 'CHESTER: promo 2 PCS tidak seperti yang diperiksa; tidak ada yang diubah'; end if;
end $chester$;
select id, name, min_qty, discount_value, valid_from, valid_until, is_active from public.promos
where id in ('d086b412-830e-474a-9b5d-f8d134ed943b', 'f2aee086-3c44-4c42-8fed-a022efc51d5c') order by min_qty;
