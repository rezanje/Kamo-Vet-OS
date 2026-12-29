-- ROLLBACK migrasi 20261231500000_lg_reset_setelah_tebus.sql (Grooming Loyalti: kartu mulai dari 0 setelah tebus).
-- Memulihkan lg_kolam dan lg_segmen_kartu ke definisi sebelum migrasi (balikan persis dari penggantian berjangkar), lalu membuang pemicu, fungsi, dan tabel penanda.
-- AKIBAT: setelah rollback, stempel sisa yang tadinya tertutup HIDUP LAGI di kartu (aturan lama). Tidak ada event/voucher/ikatan yang disentuh.
-- Gagal tertutup bila definisi sekarang bukan hasil migrasi ini (potongan baru harus muncul persis satu kali).
begin;
set local lock_timeout = '5s';
do $rb$
declare v_k text := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure); v_s text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure); i integer;
  k_new text := $b$for e in with tutup as materialized (select unnest(l.tutup) as id from clinic_private.lg_tutup(p_customer) l)
           select x.* from clinic_private.lg_events_sah(p_customer) x where not exists (select 1 from tutup where tutup.id = x.id) order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop$b$;
  k_old text := $a$for e in select x.* from clinic_private.lg_events_sah(p_customer) x order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop$a$;
  s_new text[] := array[$b$(ev.sumber = 'impor' or ev.tanggal >= st.tanggal_mulai) and clinic_private.lg_sah(ev)
               and not exists (select 1 from tutup where tutup.id = ev.id)
$b$, $b$from clinic_private.lg_segmen_virtual_sisa() v) x$b$, $b$  for e in
    with tutup as materialized (select unnest(l.tutup) as id from clinic_private.lg_tutup(null) l)
    select x.customer_id as cid, x.id as eid, x.jenis, x.voucher_id, x.tanggal
$b$];
  s_old text[] := array[$a$(ev.sumber = 'impor' or ev.tanggal >= st.tanggal_mulai) and clinic_private.lg_sah(ev)
$a$, $a$from clinic_private.lg_segmen_virtual() v) x$a$, $a$  for e in
    select x.customer_id as cid, x.id as eid, x.jenis, x.voucher_id, x.tanggal
$a$];
begin
  if length(v_k) - length(replace(v_k, k_new, '')) <> length(k_new) then raise exception 'LG_RESET_ROLLBACK: definisi lg_kolam sekarang bukan hasil migrasi reset-setelah-tebus; rollback dihentikan'; end if;
  for i in 1..3 loop
    if length(v_s) - length(replace(v_s, s_new[i], '')) <> length(s_new[i]) then raise exception 'LG_RESET_ROLLBACK: definisi lg_segmen_kartu sekarang bukan hasil migrasi reset-setelah-tebus; rollback dihentikan'; end if;
    v_s := replace(v_s, s_new[i], s_old[i]);
  end loop;
  execute replace(v_k, k_new, k_old);
  execute v_s;
end $rb$;
drop trigger lg_reset_tebus on public.loyalti_grooming_event;
drop function clinic_private.lg_reset_tebus();
drop function clinic_private.lg_segmen_virtual_sisa();
drop function clinic_private.lg_tutup(uuid);
drop function clinic_private.lg_potret_tutup(uuid, uuid, uuid, timestamptz);
drop function clinic_private.lg_stempel_mati(public.loyalti_grooming_event);
drop function clinic_private.lg_dok_hidup(uuid);
drop function clinic_private.lg_akar_dok(uuid);
drop table public.loyalti_grooming_reset;   -- pemicu jejak, pemicu pagar, kebijakan, indeks ikut hilang
drop function clinic_private.lg_reset_jejak();
do $post$
begin
  if position('lg_tutup' in pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure)) > 0 or position('lg_tutup' in pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure)) > 0
     or position('virtual_sisa' in pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure)) > 0 or to_regclass('public.loyalti_grooming_reset') is not null then raise exception 'LG_RESET_ROLLBACK: sisa objek'; end if;
end $post$;
commit;
