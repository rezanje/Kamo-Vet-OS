-- LANTAI HPP: VOUCHER GROOMING LOYALTI (LYLV-*) HANYA MEMOTONG BARIS GROOMING YANG DITEBUS.
-- MASALAH (kunjungan c20dc881, Panduraya): voucher loyalti Rp90.000 menebus satu baris grooming, tetapi lantai harga (P03) membagi SELURUH diskon nota ke semua baris menurut porsi nilai.
--   Akibatnya obat yang harga jualnya di atas HPP dinilai hanya bernilai sebagian dan ditolak PRICE_BELOW_HPP. Kasir petshop (cashier_post_stock_atomic) punya rumus dan cacat yang sama.
-- ATURAN BARU (hanya bila dokumen membawa kode voucher loyalti DAN ada baris grooming yang layak ditebus):
--   neto baris = (nilai baris - promo baris - potongan voucher bila baris itu yang ditebus) x (neto nota) / (subtotal - promo - potongan voucher)
--   Jumlah potongan seluruh baris tetap = diskon nota (nol-jumlah). Sisa diskon (poin, golongan, voucher biasa, manual, pembulatan) tetap dibagi menurut porsi seperti sebelumnya.
--   Nota tanpa kode loyalti: rumus dan teks pesan persis seperti sebelumnya. HPP, stok, jurnal, total, dan buku besar loyalti TIDAK disentuh.
-- Baris dan nilainya dihitung database dengan pengelompok yang SAMA dengan yang menebus voucher saat komit (lg_norm_baris + lg_klasifikasi), bukan dikirim klien. Sah/tidaknya voucher
--   (pemilik, masa berlaku, sekali pakai, jumlah potongan) tetap diputuskan pemicu komit lg_komit / lg_harus_lunas: bila tidak sah, seluruh posting batal.
-- Apa yang diubah: 1 fungsi privat baru, 2 fungsi lama ditambal lewat jangkar pada definisi yang BERLAKU (pg_get_functiondef), tidak ada tabel/kolom/pemicu/data.
-- Pasang sebagai SATU transaksi (tanpa begin/commit sendiri). ROLLBACK: docs/evidence/2026-12-30-voucher-grooming-lantai-hpp/ROLLBACK.sql.
set local lock_timeout = '5s';

create function clinic_private.lg_baris_voucher(p_sumber text, p_dok uuid) returns table(baris uuid, nilai numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_lv public.loyalti_grooming_voucher; st public.loyalti_grooming_setting; v_lines jsonb; v_tgl date := clinic_private.lg_hari_ini();
begin
  if p_sumber is null or p_sumber not in ('klinik', 'petshop') then raise exception 'LG_SUMBER: sumber dokumen tidak dikenal'; end if;
  v_lv := clinic_private.lg_voucher_dok(p_sumber, p_dok);
  if v_lv.id is null then return; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  -- urutan baris harus sama dengan clinic_private.lg_proses_dok; cabang dan tanggal hanya memengaruhi pengecualian stempel, bukan pilihan baris yang ditebus
  if p_sumber = 'klinik' then
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(null, v_tgl, ii.item_id, ii.qty, ii.harga, ii.diskon_persen, ii.promo_discount, null, null, null)
                              || jsonb_build_object('baris', ii.id) order by ii.created_at, ii.id), '[]'::jsonb) into v_lines
      from public.invoice_items ii where ii.invoice_id = p_dok and ii.item_id = any (st.item_hitung);
  else
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(null, v_tgl, si.item_id, si.qty, si.harga, null, si.promo_discount, si.item_discount_value, si.item_discount_type, si.promo_id)
                              || jsonb_build_object('baris', si.id) order by si.source_position nulls last, si.created_at, si.id), '[]'::jsonb) into v_lines
      from public.sale_items si where si.sale_id = p_dok and si.item_id = any (st.item_hitung);
  end if;
  return query select k.baris::uuid, k.nilai_gratis from clinic_private.lg_klasifikasi(v_lines, v_tgl, true, v_lv.nilai) k where k.jenis = 'tebus';
end $$;
revoke all on function clinic_private.lg_baris_voucher(text, uuid) from public, anon, authenticated, service_role;
comment on function clinic_private.lg_baris_voucher(text, uuid) is
  'Baris grooming yang ditebus voucher loyalti pada satu nota klinik/struk petshop dan nilai potongannya. Kosong bila nota tidak membawa kode loyalti atau tidak ada baris layak. Dipakai lantai HPP (P03).';

do $patch$
declare
  v_def text; v_acl_a text; v_acl_c text; r record;
  c_a constant regprocedure := 'clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)'::regprocedure;
  c_c constant regprocedure := 'public.cashier_post_stock_atomic(uuid,uuid)'::regprocedure;
begin
  select p.proacl::text into v_acl_a from pg_proc p where p.oid = c_a;
  select p.proacl::text into v_acl_c from pg_proc p where p.oid = c_c;
  if position('VOUCHER_GROOMING_BARIS' in pg_get_functiondef(c_a)) > 0 or position('VOUCHER_GROOMING_BARIS' in pg_get_functiondef(c_c)) > 0 then
    raise exception 'VGB_PRECONDITION: lantai HPP sudah memuat aturan voucher grooming per baris';
  end if;

  -- 1. klinik
  v_def := pg_get_functiondef(c_a);
  for r in select * from (values
    (1, $a$  v_use_promo boolean := false;
$a$, $b$  v_use_promo boolean := false;
  v_lg_baris uuid;
  v_lg_nilai numeric := 0;
$b$),
    (2, $a$  if not v_use_promo then v_promo_total := 0; end if;
$a$, $b$  if not v_use_promo then v_promo_total := 0; end if;
  -- VOUCHER_GROOMING_BARIS: potongan voucher grooming loyalti dibebankan ke baris grooming yang ditebusnya (diperlakukan seperti promo baris),
  -- paling banyak sisa diskon nota; diskon lain (poin, golongan, voucher biasa, manual) tetap dibagi menurut porsi.
  select lb.baris, least(greatest(lb.nilai, 0), p_discount - v_promo_total) into v_lg_baris, v_lg_nilai
  from clinic_private.lg_baris_voucher('klinik', p_invoice_id) lb;
  v_lg_nilai := coalesce(v_lg_nilai, 0);
  v_promo_total := v_promo_total + v_lg_nilai;
$b$),
    (3, 'else 0 end as promo,', 'else 0 end + case when ii.id = v_lg_baris then v_lg_nilai else 0 end as promo,'),
    (4, 'else 0 end) as promo,', 'else 0 end + case when ii.id = v_lg_baris then v_lg_nilai else 0 end) as promo,')
  ) as t(n, a, b) order by n loop
    if (length(v_def) - length(replace(v_def, r.a, ''))) <> length(r.a) then
      raise exception 'VGB_JANGKAR: assert_invoice_price_floor yang berlaku berbeda dari yang diuji (jangkar %)', r.n;
    end if;
    v_def := replace(v_def, r.a, r.b);
  end loop;
  execute v_def;

  -- 2. kasir petshop
  v_def := pg_get_functiondef(c_c);
  for r in select * from (values
    (1, $a$ finalized jsonb;
begin$a$, $b$ finalized jsonb;
 lg_baris uuid;
 lg_nilai numeric := 0;
begin$b$),
    (2, $a$ -- P03_GRUP_FLOOR: a package line$a$, $b$ -- VOUCHER_GROOMING_BARIS: the grooming loyalty voucher is charged to the grooming line it redeems (never more than
 -- the receipt-level reduction); every other receipt-level reduction is still shared pro rata over what is left.
 select lb.baris, least(greatest(lb.nilai,0), after_items-net_total) into lg_baris, lg_nilai
  from clinic_private.lg_baris_voucher('petshop', s.id) lb;
 lg_nilai := coalesce(lg_nilai,0);
 after_items := after_items - lg_nilai;

 -- P03_GRUP_FLOOR: a package line$b$),
    (3, $a$  if after_items <= 0 or (gross-item_discount)*net_total/after_items <= 0 then
$a$, $b$  if line.id = lg_baris then item_discount := item_discount + lg_nilai; end if;
  if after_items <= 0 or (gross-item_discount)*net_total/after_items <= 0 then
$b$)
  ) as t(n, a, b) order by n loop
    if (length(v_def) - length(replace(v_def, r.a, ''))) <> length(r.a) then
      raise exception 'VGB_JANGKAR: cashier_post_stock_atomic yang berlaku berbeda dari yang diuji (jangkar %)', r.n;
    end if;
    v_def := replace(v_def, r.a, r.b);
  end loop;
  execute v_def;

  -- pemeriksaan pasang
  if (select p.proacl::text from pg_proc p where p.oid = c_a) is distinct from v_acl_a
     or (select p.proacl::text from pg_proc p where p.oid = c_c) is distinct from v_acl_c
     or exists (select 1 from pg_proc p where p.oid in (c_a, c_c) and not p.prosecdef) then
    raise exception 'VGB_CHECK: hak akses atau SECURITY DEFINER fungsi lantai berubah';
  end if;
  if has_function_privilege('authenticated', 'clinic_private.lg_baris_voucher(text,uuid)', 'execute')
     or has_function_privilege('anon', 'clinic_private.lg_baris_voucher(text,uuid)', 'execute')
     or has_function_privilege('service_role', 'clinic_private.lg_baris_voucher(text,uuid)', 'execute') then
    raise exception 'VGB_CHECK: lg_baris_voucher dapat dipanggil klien';
  end if;
end $patch$;
