-- ROLLBACK migrasi 20261231650000_voucher_grooming_lantai_hpp.sql: membalik tambalan dua fungsi lantai HPP lalu membuang fungsi pembantunya.
-- Tidak ada tabel/kolom/data yang perlu dipulihkan. Sesudah ini nota bervoucher loyalti kembali memakai rumus lama (obat bisa tertolak PRICE_BELOW_HPP).
begin;
set local lock_timeout = '5s';
do $rb$
declare v_def text; r record; f regprocedure;
begin
  for f in select unnest(array['clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)', 'public.cashier_post_stock_atomic(uuid,uuid)']::regprocedure[]) loop
    v_def := pg_get_functiondef(f);
    for r in select * from (values
      ('assert_invoice_price_floor', 1, $a$  v_use_promo boolean := false;
  v_lg_baris uuid;
  v_lg_nilai numeric := 0;
$a$, $b$  v_use_promo boolean := false;
$b$),
      ('assert_invoice_price_floor', 2, $a$  if not v_use_promo then v_promo_total := 0; end if;
  -- VOUCHER_GROOMING_BARIS: potongan voucher grooming loyalti dibebankan ke baris grooming yang ditebusnya (diperlakukan seperti promo baris),
  -- paling banyak sisa diskon nota; diskon lain (poin, golongan, voucher biasa, manual) tetap dibagi menurut porsi.
  select lb.baris, least(greatest(lb.nilai, 0), p_discount - v_promo_total) into v_lg_baris, v_lg_nilai
  from clinic_private.lg_baris_voucher('klinik', p_invoice_id) lb;
  v_lg_nilai := coalesce(v_lg_nilai, 0);
  v_promo_total := v_promo_total + v_lg_nilai;
$a$, $b$  if not v_use_promo then v_promo_total := 0; end if;
$b$),
      ('assert_invoice_price_floor', 3, $a$else 0 end + case when ii.id = v_lg_baris then v_lg_nilai else 0 end as promo,$a$, $b$else 0 end as promo,$b$),
      ('assert_invoice_price_floor', 4, $a$else 0 end + case when ii.id = v_lg_baris then v_lg_nilai else 0 end) as promo,$a$, $b$else 0 end) as promo,$b$),
      ('cashier_post_stock_atomic', 1, $a$ finalized jsonb;
 lg_baris uuid;
 lg_nilai numeric := 0;
begin$a$, $b$ finalized jsonb;
begin$b$),
      ('cashier_post_stock_atomic', 2, $a$ -- VOUCHER_GROOMING_BARIS: the grooming loyalty voucher is charged to the grooming line it redeems (never more than
 -- the receipt-level reduction); every other receipt-level reduction is still shared pro rata over what is left.
 select lb.baris, least(greatest(lb.nilai,0), after_items-net_total) into lg_baris, lg_nilai
  from clinic_private.lg_baris_voucher('petshop', s.id) lb;
 lg_nilai := coalesce(lg_nilai,0);
 after_items := after_items - lg_nilai;

 -- P03_GRUP_FLOOR: a package line$a$, $b$ -- P03_GRUP_FLOOR: a package line$b$),
      ('cashier_post_stock_atomic', 3, $a$  if line.id = lg_baris then item_discount := item_discount + lg_nilai; end if;
  if after_items <= 0 or (gross-item_discount)*net_total/after_items <= 0 then
$a$, $b$  if after_items <= 0 or (gross-item_discount)*net_total/after_items <= 0 then
$b$)
    ) as t(fn, n, a, b) where t.fn = split_part(split_part(f::text, '(', 1), '.', case when f::text like '%.%' then 2 else 1 end) order by n loop
      if (length(v_def) - length(replace(v_def, r.a, ''))) <> length(r.a) then raise exception 'VGB_ROLLBACK: % berbeda dari hasil migrasi (jangkar %)', f, r.n; end if;
      v_def := replace(v_def, r.a, r.b);
    end loop;
    execute v_def;
  end loop;
end $rb$;
drop function clinic_private.lg_baris_voucher(text, uuid);
commit;
