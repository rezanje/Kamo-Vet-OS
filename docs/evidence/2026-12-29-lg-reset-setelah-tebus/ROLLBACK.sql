-- ROLLBACK migrasi 20261231500000_lg_reset_setelah_tebus.sql (Grooming Loyalti: kartu mulai dari 0 setelah tebus).
-- Memulihkan lg_kolam dan lg_segmen_kartu ke definisi sebelum migrasi (balikan persis dari dua penggantian berjangkar), lalu membuang pemicu, fungsi, dan tabel penanda.
-- AKIBAT: setelah rollback, stempel sisa yang tadinya tertutup HIDUP LAGI di kartu (aturan lama). Tidak ada event/voucher/ikatan yang disentuh.
-- Gagal tertutup bila definisi sekarang bukan hasil migrasi ini (potongan baru harus muncul persis satu kali).
begin;
set local lock_timeout = '5s';
do $rb$
declare v_k text := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure); v_s text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure); n text;
  k_decl_new text := $b$declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer; c_dok_sama_dihitung constant boolean := true;$b$;
  k_decl_old text := $a$declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer;$a$;
  s_decl_new text := $b$declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false; c_dok_sama_dihitung constant boolean := true;$b$;
  s_decl_old text := $a$declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false;$a$;
  where_old text := $a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$;
  k_where_new text := $b$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i)
         and (not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.id)
              or (c_dok_sama_dihitung and e.dokumen_id is not null and exists (select 1 from public.loyalti_grooming_event ev where ev.id = a.i and ev.dokumen_id = e.dokumen_id))
              or exists (select 1 from public.loyalti_grooming_event ev join public.loyalti_grooming_reset z on z.tebus_event_id = e.id where ev.id = a.i and ev.created_at > z.batas_at)
              or exists (select 1 from public.loyalti_grooming_voucher_stempel s2 where s2.event_id = a.i and s2.aktif and s2.voucher_id <> e.voucher_id));$b$;
  s_where_new text := $b$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i)
           and (not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.eid)
                or (c_dok_sama_dihitung and exists (select 1 from public.loyalti_grooming_event ev join public.loyalti_grooming_event te on te.id = e.eid where ev.id = a.i and te.dokumen_id is not null and ev.dokumen_id = te.dokumen_id))
                or a.i is null
                or exists (select 1 from public.loyalti_grooming_event ev join public.loyalti_grooming_reset z on z.tebus_event_id = e.eid where ev.id = a.i and ev.created_at > z.batas_at)
                or exists (select 1 from public.loyalti_grooming_voucher_stempel s2 where s2.event_id = a.i and s2.aktif and s2.voucher_id <> e.voucher_id));$b$;
begin
  if (length(v_k) - length(replace(v_k, k_decl_new, ''))) <> length(k_decl_new) or (length(v_k) - length(replace(v_k, k_where_new, ''))) <> length(k_where_new)
     or (length(v_s) - length(replace(v_s, s_decl_new, ''))) <> length(s_decl_new) or (length(v_s) - length(replace(v_s, s_where_new, ''))) <> length(s_where_new) then
    raise exception 'LG_RESET_ROLLBACK: definisi sekarang bukan hasil migrasi reset-setelah-tebus (potongan tidak muncul tepat satu kali); rollback dihentikan';
  end if;
  execute replace(replace(v_k, k_decl_new, k_decl_old), k_where_new, where_old);
  execute replace(replace(v_s, s_decl_new, s_decl_old), s_where_new, where_old);
end $rb$;
drop trigger lg_reset_tebus on public.loyalti_grooming_event;
drop function clinic_private.lg_reset_tebus();
drop table public.loyalti_grooming_reset;   -- pemicu jejak, pemicu pagar, kebijakan, indeks ikut hilang
drop function clinic_private.lg_reset_jejak();
do $post$
begin
  if position('loyalti_grooming_reset' in pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure)) > 0 or position('loyalti_grooming_reset' in pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure)) > 0
     or to_regclass('public.loyalti_grooming_reset') is not null then raise exception 'LG_RESET_ROLLBACK: sisa objek'; end if;
end $post$;
commit;
