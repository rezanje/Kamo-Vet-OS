-- VOUCHER GROOMING LOYALTI BERDIRI SENDIRI (keputusan Andri 8 Des 2026, opsi 1: "Voucher berdiri sendiri. Tidak ada potongan lain di baris grooming gratisnya.").
-- ATURAN (tingkat BARIS, bukan tingkat nota): pada baris grooming yang ditebus kode LYL TIDAK BOLEH ada potongan lain: bukan promo grooming (otomatis/pilihan/kode), bukan diskon golongan,
-- bukan poin, bukan diskon persen/barang/manual. Baris lain pada nota yang sama (produk) tetap mendapat promo, diskon golongan, dan poin seperti biasa.
-- Apa yang diubah (3 fungsi privat; tidak ada tabel/kolom/trigger/RPC publik baru; tidak ada data diubah; flag loyalti_grooming TIDAK disentuh):
--  1. clinic_private.lg_klasifikasi: baris yang ditebus dipilih dari HARGA KOTOR termurah di antara baris BERSIH (net = qty x harga; tanpa promo/diskon persen/diskon barang). Baris yang membawa potongan lain
--     tidak layak ditebus. Potongan voucher = min(nilai voucher, harga kotor satu unit).
--  2. clinic_private.lg_tebus_nilai_cek (+ parameter p_baris): (a) LANTAI untuk SEMUA peran: yang dibayar nota (subtotal - diskon) >= harga kotor baris tebus - potongan voucher, sehingga promo/golongan/poin/diskon
--     manual nota tidak dapat memakan baris itu (LG_VOUCHER_DISKON_LAIN); (b) batas atas peran tanpa izin diskon manual dihitung TANPA baris tebus (dasar golongan dan promo master tidak memuat baris itu).
--  3. clinic_private.lg_proses_dok meneruskan id baris tebus ke pemeriksaan itu.
-- boleh_gabung_promo tetap TRUE pada voucher loyalti (artinya: promo PRODUK lain tidak membatalkan voucher); larangan gabung berlaku di baris tebus dan ditegakkan fungsi di atas.
-- Apply as ONE transaction (tanpa begin/commit sendiri). ROLLBACK: ROLLBACK.sql memulihkan teks lama ketiga fungsi (disimpan dari migrasi 20261224100000).
set local lock_timeout = '5s';

do $guard$
declare v_f text;
begin
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)') is null
     or to_regprocedure('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)') is null
     or to_regprocedure('clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)') is null then
    raise exception 'LG_GABUNG_PRECONDITION: fungsi grooming loyalti (migrasi 20261224100000) belum terpasang atau sudah diganti';
  end if;
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)') is not null then
    raise exception 'LG_GABUNG_PRECONDITION: migrasi ini sudah terpasang';
  end if;
  -- jangkar teks: setiap kalimat yang diganti harus ada (gagal tertutup bila definisi hosted tidak sama dengan yang diuji)
  v_f := pg_get_functiondef('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)'::regprocedure);
  if position('order by u.unet, u.bord, u.uunit limit 1)' in v_f) = 0 then raise exception 'LG_GABUNG_PRECONDITION: lg_klasifikasi berbeda dari yang diuji'; end if;
  v_f := pg_get_functiondef('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)'::regprocedure);
  if position('if v_h < p_dv - v_n - 1 then' in v_f) = 0 or position('LG_VOUCHER_POTONGAN_LEBIH' in v_f) = 0 then raise exception 'LG_GABUNG_PRECONDITION: lg_tebus_nilai_cek berbeda dari yang diuji'; end if;
  v_f := pg_get_functiondef('clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)'::regprocedure);
  if position('lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv)' in v_f) = 0 then raise exception 'LG_GABUNG_PRECONDITION: lg_proses_dok berbeda dari yang diuji'; end if;
end $guard$;

create function clinic_private.lg_tebus_nilai_cek(p_lv public.loyalti_grooming_voucher, p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_dv numeric, p_baris uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_h numeric; v_sub numeric; v_vc text; v_cc text; v_lines jsonb; v_n integer; v_cap numeric; v_poin numeric; v_kotor numeric;
begin
  if p_sumber = 'klinik' then
    select i.discount, i.subtotal, i.voucher_code, i.campaign_code into v_h, v_sub, v_vc, v_cc from public.invoices i where i.id = p_dok;
    select coalesce(jsonb_agg(jsonb_build_object('item_id', ii.item_id, 'qty', ii.qty, 'price', ii.harga, 'claim', null, 'package_item_id', ii.package_item_id, 'kind', ii.jenis)), '[]'::jsonb), count(*)
      into v_lines, v_n from public.invoice_items ii where ii.invoice_id = p_dok and ii.id <> p_baris;
    select coalesce(sum(ii.qty * ii.harga), 0) into v_kotor from public.invoice_items ii where ii.id = p_baris and ii.invoice_id = p_dok;
    v_poin := coalesce((select c.points from public.customers c where c.id = p_customer), 0);
  else
    select s.discount, s.subtotal, s.voucher_code, s.campaign_code, coalesce(s.poin_digunakan, 0) into v_h, v_sub, v_vc, v_cc, v_poin from public.sales s where s.id = p_dok;
    select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'qty', l.qty, 'price', l.harga,
             'claim', case when l.promo_claim_id is not null or coalesce(l.quantity_pool_claim, false) then least(coalesce(l.promo_discount, 0), l.qty * l.harga)
                           when coalesce(l.item_discount_value, 0) > 0 then ceil(l.qty * l.harga * l.item_discount_value / 100) else null end)), '[]'::jsonb), count(*)
      into v_lines, v_n from public.sale_items l where l.sale_id = p_dok and l.id <> p_baris;
    select coalesce(sum(l.qty * l.harga), 0) into v_kotor from public.sale_items l where l.id = p_baris and l.sale_id = p_dok;
  end if;
  v_h := coalesce(v_h, 0);
  if p_baris is null or v_kotor <= 0 then raise exception 'LG_VOUCHER_TANPA_BARIS: baris grooming yang ditebus voucher loyalti % tidak ditemukan pada dokumen.', p_lv.kode using errcode = 'P0001'; end if;
  if v_h < p_dv - v_n - 1 then
    raise exception 'LG_VOUCHER_POTONGAN_KURANG: diskon nota Rp% lebih kecil dari potongan voucher loyalti % (Rp%).', round(v_h), p_lv.kode, round(p_dv) using errcode = 'P0001';
  end if;
  if auth.uid() is not null and not public.manual_discount_allowed() then
    v_cap := clinic_private.discount_explained_cap(p_branch, p_customer, v_vc, v_cc, greatest(coalesce(v_sub, 0) - v_kotor, 0), v_poin, v_lines, case when p_sumber = 'klinik' then 'all' else 'noncategory' end);
    if v_h > v_cap - p_lv.nilai + p_dv + v_n + 1 then
      raise exception 'LG_VOUCHER_POTONGAN_LEBIH: diskon nota Rp% melebihi yang dibenarkan (batas Rp% dengan potongan voucher loyalti % hanya Rp%).', round(v_h), round(v_cap - p_lv.nilai + p_dv), p_lv.kode, round(p_dv) using errcode = 'P0001';
    end if;
  end if;
  -- BERDIRI SENDIRI (Andri 8 Des 2026): tidak ada potongan lain (promo, golongan, poin, diskon manual) pada baris grooming yang ditebus. Yang harus dibayar nota (subtotal - diskon, sebelum pajak)
  -- tidak boleh lebih kecil dari sisa baris itu (harga kotor baris - potongan voucher): potongan nota lain hanya boleh habis di baris lain. Berlaku untuk SEMUA peran (juga yang boleh diskon manual).
  if coalesce(v_sub, 0) - v_h < (v_kotor - p_dv) - v_n - 1 then
    raise exception 'LG_VOUCHER_DISKON_LAIN: voucher loyalti % berdiri sendiri: potongan lain (promo, golongan, poin, diskon) tidak boleh mengenai baris grooming yang ditebus (dibayar nota Rp%, sisa baris itu Rp%).', p_lv.kode, round(coalesce(v_sub, 0) - v_h), round(v_kotor - p_dv) using errcode = 'P0001';
  end if;
end $$;

create or replace function clinic_private.lg_proses_dok(p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_pet uuid, p_waktu timestamptz, p_ketat boolean default false) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_w timestamptz; v_tgl date; v_lines jsonb; v_k jsonb; v_ins integer := 0; v_lv public.loyalti_grooming_voucher; v_tebus boolean := false; v_dv numeric; v_baris uuid;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  -- Dokumen yang membawa DUA voucher loyalti (mustahil lewat jalur resmi: komit menolak) tidak boleh meracuni sinkron malas: pada jalur tidak ketat dokumen dihitung biasa.
  begin
    v_lv := clinic_private.lg_voucher_dok(p_sumber, p_dok);
  exception when others then
    if p_ketat then raise; end if;
    v_lv := null;
  end;
  -- Putaran 6 (M1): yang menghalangi pemeriksaan hanya tebus yang MASIH SAH. Event tebus yatim (baris tagihan sudah diganti oleh koreksi, atau tagihan sempat dibatalkan penerimaannya) TIDAK boleh melewatkan
  -- pemeriksaan; pada jalur ketat (setiap kali dokumen berkode menjadi Lunas) pemeriksaan tebus + jumlah SELALU dijalankan lagi (tebus sah milik dokumen ini sendiri lolos: idempoten).
  if v_lv.id is not null and (p_ketat or not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = p_dok and t.jenis = 'tebus' and clinic_private.lg_sah(t))) then
    if p_ketat then
      perform clinic_private.lg_tebus_cek(v_lv, p_customer, p_waktu, p_dok);
      v_tebus := true;
    else
      begin perform clinic_private.lg_tebus_cek(v_lv, p_customer, p_waktu, p_dok); v_tebus := true;
      exception when others then v_tebus := false; end;
    end if;
  end if;
  v_w := greatest(p_waktu, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = p_customer), '-infinity'::timestamptz));
  v_tgl := (v_w at time zone 'Asia/Jakarta')::date;
  if p_sumber = 'klinik' then
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, v_tgl, ii.item_id, ii.qty, ii.harga, ii.diskon_persen, ii.promo_discount, null, null, null)
                              || jsonb_build_object('baris', ii.id) order by ii.created_at, ii.id), '[]'::jsonb) into v_lines
      from public.invoice_items ii where ii.invoice_id = p_dok and ii.item_id = any (st.item_hitung);
  else
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, v_tgl, si.item_id, si.qty, si.harga, null, si.promo_discount, si.item_discount_value, si.item_discount_type, si.promo_id)
                              || jsonb_build_object('baris', si.id) order by si.source_position nulls last, si.created_at, si.id), '[]'::jsonb) into v_lines
      from public.sale_items si where si.sale_id = p_dok and si.item_id = any (st.item_hitung);
  end if;
  if jsonb_array_length(v_lines) = 0 then
    if v_tebus and p_ketat then raise exception 'LG_VOUCHER_TANPA_BARIS: dokumen ini tidak memuat baris grooming yang layak (TANPA promo atau diskon lain: voucher berdiri sendiri) untuk voucher loyalti %.', v_lv.kode using errcode = 'P0001'; end if;
    return 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(k)), '[]'::jsonb) into v_k from clinic_private.lg_klasifikasi(v_lines, v_tgl, v_tebus, coalesce(v_lv.nilai, 0)) k;
  if v_tebus then
    select (x ->> 'nilai_gratis')::numeric, (x ->> 'baris')::uuid into v_dv, v_baris from jsonb_array_elements(v_k) x where x ->> 'jenis' = 'tebus';
    if v_dv is null then
      if p_ketat then raise exception 'LG_VOUCHER_TANPA_BARIS: dokumen ini tidak memuat baris grooming yang layak (item daftar gratis, harga > 0, TANPA promo atau diskon lain: voucher berdiri sendiri) untuk voucher loyalti %.', v_lv.kode using errcode = 'P0001'; end if;
      v_tebus := false;
    elsif p_ketat then
      perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, v_baris);
    else
      begin perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, v_baris);
      exception when others then
        v_tebus := false;
        select coalesce(jsonb_agg(to_jsonb(k)), '[]'::jsonb) into v_k from clinic_private.lg_klasifikasi(v_lines, v_tgl, false, 0) k;
      end;
    end if;
  end if;
  -- Tebus yatim milik dokumen ini (tidak lagi sah) ditandai batal sebelum menulis ulang: indeks unik (voucher, dokumen) hanya memuat yang tidak batal, dan buku besar tidak menyimpan tebus hantu.
  update public.loyalti_grooming_event ey set batal_at = clock_timestamp(), batal_oleh = auth.uid(), batal_alasan = 'tagihan dikoreksi / dibayar ulang: baris yang ditebus sudah tidak ada'
   where ey.dokumen_id = p_dok and ey.jenis = 'tebus' and ey.batal_at is null and not clinic_private.lg_sah(ey);
  insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, unit_ke, branch_id, pet_id, item_id, tanggal, waktu, jenis, alasan, harga, nilai_gratis, voucher_id, dibuat_oleh)
  select p_customer, p_sumber, p_dok, k.baris::uuid, k.unit, p_branch, p_pet, k.item, v_tgl, v_w, k.jenis, k.alasan, k.harga, k.nilai_gratis, case when k.jenis = 'tebus' then v_lv.id end, auth.uid()
    from jsonb_to_recordset(v_k) as k(ord integer, baris text, item uuid, unit integer, harga numeric, jenis text, alasan text, nilai_gratis numeric)
  on conflict (sumber, baris_id, unit_ke) where baris_id is not null do nothing;
  get diagnostics v_ins = row_count;
  return v_ins;
end $$;

create or replace function clinic_private.lg_klasifikasi(p_lines jsonb, p_tgl date, p_tebus boolean default false, p_nilai numeric default 0)
returns table(ord integer, baris text, item uuid, unit integer, harga numeric, jenis text, alasan text, nilai_gratis numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare st public.loyalti_grooming_setting; v_periode boolean;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_periode := clinic_private.lg_dalam_periode(p_tgl);
  return query
  with b as (
    select coalesce((l.value ->> 'ord')::integer, l.ord::integer) as bord, l.value ->> 'baris' as bbaris, (l.value ->> 'item')::uuid as bitem,
           (l.value ->> 'harga')::numeric as bharga, (l.value ->> 'qty')::numeric as bqty, (l.value ->> 'net')::numeric as bnet,
           coalesce((l.value ->> 'kecuali')::boolean, false) as bkec, least(20, floor(coalesce((l.value ->> 'qty')::numeric, 0)))::integer as bq
      from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(value, ord)
     where (l.value ->> 'item')::uuid = any (st.item_hitung)),
  u as (
    select b.*, g.unit as uunit, case when b.bq >= 1 then b.bnet / b.bqty else 0 end as unet
      from b cross join lateral generate_series(1, greatest(1, b.bq)) as g(unit)),
  pilih as (
    select u.bord as pord, u.uunit as punit from u
     where p_tebus and u.bq >= 1 and u.bitem = any (st.item_gratis) and u.bharga > 0 and u.unet > 0.005
       and abs(u.bnet - u.bqty * u.bharga) <= 0.01   -- BERDIRI SENDIRI: baris yang ditebus tidak boleh membawa potongan lain (promo, diskon persen/barang)
     order by u.bharga, u.bord, u.uunit limit 1)
  select u.bord, u.bbaris, u.bitem, u.uunit, u.bharga,
         case when p.pord is not null then 'tebus'
              when v_periode or u.bkec or u.bq < 1 then 'abaikan'
              when u.bnet > 0.005 and u.unet >= st.nilai_min_stempel then 'stempel'
              else 'abaikan' end,
         case when p.pord is not null then null
              when v_periode then 'periode' when u.bkec then 'promo_dikecualikan' when u.bq < 1 then 'qty_di_bawah_1'
              when u.bnet > 0.005 then case when u.unet >= st.nilai_min_stempel then null else 'di_bawah_minimum' end
              else 'gratis_lain' end,
         case when p.pord is not null then round(least(p_nilai, u.unet), 2) else 0::numeric end
    from u left join pilih p on p.pord = u.bord and p.punit = u.uunit
   order by u.bord, u.uunit;
end $$;

-- fungsi lama (6 argumen) diganti: hanya lg_proses_dok memanggilnya (plpgsql: tanpa ketergantungan katalog). Dibuang SESUDAH lg_proses_dok memakai tanda tangan baru.
drop function clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric);
revoke all on function clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric, uuid) from public, anon, authenticated, service_role;

do $check$
begin
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)') is not null then raise exception 'LG_GABUNG_CHECK: tanda tangan lama masih ada'; end if;
  if position('LG_VOUCHER_DISKON_LAIN' in pg_get_functiondef('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)'::regprocedure)) = 0 then raise exception 'LG_GABUNG_CHECK: lantai berdiri sendiri tidak terpasang'; end if;
  if position('abs(u.bnet - u.bqty * u.bharga)' in pg_get_functiondef('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)'::regprocedure)) = 0 then raise exception 'LG_GABUNG_CHECK: penggolong tidak memilih baris bersih'; end if;
  if position('v_dv, v_baris)' in pg_get_functiondef('clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)'::regprocedure)) = 0 then raise exception 'LG_GABUNG_CHECK: lg_proses_dok tidak meneruskan baris'; end if;
  if has_function_privilege('authenticated', 'clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)', 'execute')
     or has_function_privilege('anon', 'clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)', 'execute') then raise exception 'LG_GABUNG_CHECK: hak fungsi privat salah'; end if;
end $check$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
