-- GROOMING LOYALTI: SETELAH GRATIS DITEBUS, KARTU MULAI LAGI DARI 0 (Andri 29 Des 2026: "harusnya dimulai lagi dari 0 aja, biar ga pusing lihat nya").
--
-- MASALAH: kartu pemilik dihitung dari buku besar (lg_kolam). Tebus voucher hanya MENGELUARKAN lima stempel yang terikat pada voucher itu. Stempel bebas lain yang lebih tua
-- (mis. grooming ke-6 s.d. ke-9 yang dibayar sebelum tebus) tetap hidup dan terbawa: layar kembali menampilkan "4/5" dan stempel berbayar berikutnya langsung menerbitkan voucher baru.
--
-- ATURAN BARU (hanya untuk tebus yang DICATAT SESUDAH migrasi ini):
--   * saat voucher loyalti ditebus, SEMUA nota pemilik yang sudah ada di buku besar tergolong kartu lama dan ditutup PERMANEN. Batal penerimaan, bayar ulang, koreksi baris, atau terbit ulang
--     nota lama sesudahnya tidak menghidupkan stempelnya lagi;
--   * KECUALI jatah voucher LAIN yang sudah terbit: jumlah stempel yang menopangnya, per nota, dicatat saat tebus. Nota penopang yang dikoreksi / dibayar ulang tetap membawa jatahnya, jadi voucher
--     penggantinya terbit seperti biasa. Bila satu nota penopang benar-benar di-void, empat stempel lain tetap di kartu;
--   * hewan lain yang DIBAYAR di nota gratis yang sama, dan semua grooming yang dibayar SESUDAH tebus, menghitung untuk kartu berikutnya (juga bila nota gratisnya dikoreksi atau diterbitkan ulang);
--   * selama nota gratis (atau penggantinya) belum di-void, penutupan tetap berlaku, juga saat penerimaannya dibatalkan dan belum dibayar ulang. Void nota gratis membebaskan kode DAN mengembalikan
--     stempelnya. (Kode kampanye tidak bisa dilepas dari nota lewat koreksi, jadi void satu-satunya jalan.)
--
-- CARA: saat tebus dicatat, POTRET penutupan disimpan di tabel public.loyalti_grooming_reset (hanya-tambah), satu baris per (voucher, nota ASAL). Kuncinya nota ASAL: ujung rantai terbit ulang klinik
-- (invoices.reissued_from) atau rantai "Ubah transaksi" petshop (sale_edits: struk lama -> struk baru), bukan id peristiwa / id baris / jam pencatatan: ketiganya berubah saat nota dikoreksi atau diterbitkan ulang. Dua simulasi kartu (lg_kolam, lg_segmen_kartu) ditambal berjangkar agar melewati stempel yang
-- tertutup menurut SATU fungsi bersama, lg_tutup. Jangkar berubah = migrasi berhenti.
-- Tebus yang SUDAH ADA tidak punya potret -> perilaku lama tidak berubah, juga bila nota gratisnya dikoreksi sesudah migrasi (migrasi ini TIDAK menulis data lama, TIDAK mengubah event/voucher/ikatan).
-- Membersihkan sisa stempel lama = menambah potret untuk tebus tertentu (berkas terpisah, hanya sesudah ACC tersendiri).
-- Tidak ada fungsi RPC publik, ACL, atau tanda tangan yang berubah. voucher.status tetap 'aktif'/'batal' (ditebus = turunan dari peristiwa tebus yang sah; tidak diubah).
-- Apply sebagai SATU transaksi (tanpa begin/commit sendiri). ROLLBACK: docs/evidence/2026-12-29-lg-reset-setelah-tebus/ROLLBACK.sql.
set local lock_timeout = '5s';

-- ───────────────────────── 0. Pagar prasyarat (gagal tertutup) ─────────────────────────
do $pre$
declare v_k text; v_s text; j text;
begin
  if to_regclass('public.loyalti_grooming_reset') is not null or exists (select 1 from pg_trigger where tgname = 'lg_reset_tebus' and not tgisinternal) or to_regprocedure('clinic_private.lg_reset_tebus()') is not null then
    raise exception 'LG_RESET_PRECONDITION: pagar reset setelah tebus sudah terpasang';
  end if;
  if to_regclass('public.loyalti_grooming_event') is null or to_regclass('public.loyalti_grooming_voucher') is null or to_regclass('public.loyalti_grooming_voucher_stempel') is null
     or to_regprocedure('clinic_private.lg_kolam(uuid,date)') is null or to_regprocedure('clinic_private.lg_segmen_kartu(date)') is null or to_regprocedure('clinic_private.lg_segmen_virtual()') is null
     or to_regprocedure('clinic_private.lg_sah(public.loyalti_grooming_event)') is null or to_regprocedure('admin_online_private.write_fence()') is null or to_regprocedure('admin_online_private.is_admin_online()') is null then
    raise exception 'LG_RESET_PRECONDITION: migrasi Grooming Loyalti (20261224100000 dan 20261225500000) belum lengkap';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('sale_edits', 'old_sale_id'), ('sale_edits', 'new_sale_id'), ('invoices', 'reissued_from'))) <> 3 then
    raise exception 'LG_RESET_PRECONDITION: rantai dokumen (sale_edits / invoices.reissued_from) belum ada';
  end if;
  v_k := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure);
  v_s := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure);
  -- jangkar: setiap potongan teks yang akan diganti harus muncul PERSIS satu kali di definisi yang berlaku (drift = berhenti, tidak menimpa diam-diam)
  j := $a$for e in select x.* from clinic_private.lg_events_sah(p_customer) x order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop$a$;
  if length(v_k) - length(replace(v_k, j, '')) <> length(j) then
    raise exception 'LG_RESET_JANGKAR: definisi lg_kolam yang berlaku berbeda dari yang diharapkan (jangkar tidak muncul tepat satu kali); migrasi dihentikan';
  end if;
  foreach j in array array[$a$(ev.sumber = 'impor' or ev.tanggal >= st.tanggal_mulai) and clinic_private.lg_sah(ev)
$a$, $a$from clinic_private.lg_segmen_virtual() v) x$a$, $a$  for e in
    select x.customer_id as cid, x.id as eid, x.jenis, x.voucher_id, x.tanggal
$a$] loop
    if length(v_s) - length(replace(v_s, j, '')) <> length(j) then
      raise exception 'LG_RESET_JANGKAR: definisi lg_segmen_kartu yang berlaku berbeda dari yang diharapkan (jangkar tidak muncul tepat satu kali); migrasi dihentikan';
    end if;
  end loop;
  -- ACL awal dicatat untuk dibandingkan sesudah tambalan (create or replace tidak boleh mengubahnya)
  perform set_config('lg_reset.acl', (select string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(array_to_string(p.proconfig, ','), '-'), '|' order by p.oid::regprocedure::text)
      from pg_proc p where p.oid in ('clinic_private.lg_kolam(uuid,date)'::regprocedure, 'clinic_private.lg_segmen_kartu(date)'::regprocedure)), true);
end $pre$;

-- ───────────────────────── 1. Tabel potret (hanya-tambah; tidak ada hak klien) ─────────────────────────
-- nota = [{"a": nota asal, "v": null, "n": 0}, ...] satu isi per nota kartu lama, ditambah {"a": nota asal, "v": voucher lain, "n": jumlah stempel nota itu yang menopang voucher tersebut}.
-- Nota kosong (tidak ada di daftar) = nota baru = tidak pernah ditutup oleh tebus ini.
create table public.loyalti_grooming_reset (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  voucher_id uuid not null references public.loyalti_grooming_voucher(id) on delete restrict,
  akar_dok uuid not null,
  tebus_event_id uuid not null references public.loyalti_grooming_event(id) on delete restrict,
  nota jsonb not null check (jsonb_typeof(nota) = 'array'),
  sebab text not null check (sebab in ('tebus', 'pembersihan')),
  catatan text,
  dibuat_at timestamptz not null default clock_timestamp(),
  dibuat_oleh uuid,
  unique (voucher_id, akar_dok)
);
create index loyalti_grooming_reset_cust_idx on public.loyalti_grooming_reset (customer_id);
alter table public.loyalti_grooming_reset enable row level security;
revoke all on public.loyalti_grooming_reset from public, anon, authenticated, service_role;

create function clinic_private.lg_reset_jejak() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'LG_JEJAK: penanda reset kartu grooming loyalti hanya-tambah; tidak dapat diubah atau dihapus.' using errcode = '42501';
end $$;
create trigger lg_reset_jejak before update or delete on public.loyalti_grooming_reset for each row execute function clinic_private.lg_reset_jejak();

-- Pagar Admin Online (#549) hanya untuk tabel baru ini (salinan dua pernyataan fence_all; tidak memanggil guard_all/fence_all agar objek orang lain tidak tersentuh).
create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.loyalti_grooming_reset for each statement execute function admin_online_private.write_fence();
create policy admin_online_fence_r on public.loyalti_grooming_reset as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()));

-- ───────────────────────── 2. Fungsi pembantu ─────────────────────────
-- Nota ASAL sebuah dokumen. Klinik: ujung rantai invoices.reissued_from (terbit ulang berlapis). Petshop: ujung rantai sale_edits (RPC edit_posted_pos_sale, tombol "Ubah transaksi", membuat struk ber-id baru).
-- Hanya dua jalur itu yang mengganti id dokumen; batal penerimaan, bayar ulang, koreksi baris, dan retur memakai id yang sama.
create function clinic_private.lg_akar_dok(p_dok uuid) returns uuid language sql stable security definer set search_path = '' as $$
  with recursive r as (
    select p_dok as id, 0 as d
    union all
    select q.asal, r.d + 1 from r cross join lateral (
      select i.reissued_from as asal from public.invoices i where i.id = r.id and i.reissued_from is not null
      union all select se.old_sale_id from public.sale_edits se where se.new_sale_id = r.id) q where r.d < 50)
  select r.id from r order by r.d desc limit 1 $$;

-- Dokumen yang masih hidup (belum di-void) dari satu nota asal. Klinik: terbit ulang selalu di kunjungan yang sama. Petshop: ditelusuri maju lewat sale_edits (tiap struk paling banyak punya satu pengganti).
create function clinic_private.lg_dok_hidup(p_akar uuid) returns table(dok uuid, lunas boolean) language sql stable security definer set search_path = '' as $$
  select i.id, i.paid_status = 'Lunas' from public.invoices i
   where i.visit_id = (select a.visit_id from public.invoices a where a.id = p_akar) and i.voided_at is null and clinic_private.lg_akar_dok(i.id) = p_akar
  union all
  select s.id, s.payments_finalized_at is not null from public.sales s
   where s.voided_at is null and s.id in (
     with recursive g as (
       select p_akar as id, 0 as d
       union all
       select se.new_sale_id, g.d + 1 from g join public.sale_edits se on se.old_sale_id = g.id where g.d < 50)
     select g.id from g) $$;

-- Stempel GUGUR PERMANEN: dibatalkan, di-refund/diretur, atau tidak ada lagi dokumen hidup dari nota asalnya. Nota yang sedang dikoreksi / menunggu dibayar ulang TIDAK termasuk.
create function clinic_private.lg_stempel_mati(e public.loyalti_grooming_event) returns boolean language sql stable security definer set search_path = '' as $$
  select not clinic_private.lg_sah(e) and (e.batal_at is not null
    or exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id)
    or exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id where r.source_line_id = e.baris_id and sr.voided_at is null)
    or not exists (select 1 from clinic_private.lg_dok_hidup(clinic_private.lg_akar_dok(e.dokumen_id)))) $$;

-- POTRET penutupan untuk satu tebus. p_batas null = semua yang sudah ada di buku besar (tebus baru); pembersihan tebus lama memberi waktu tebus aslinya.
-- Voucher lain yang jatahnya dijaga: (1) sudah ditebus (hanya berarti bila nota gratisnya kelak di-void); (2) aktif dan semua penopangnya belum gugur permanen;
-- (3) dibatalkan otomatis karena nota penopangnya sedang dikoreksi (belum lunas lagi) dan belum ada penggantinya.
create function clinic_private.lg_potret_tutup(p_customer uuid, p_voucher uuid, p_akar uuid, p_batas timestamptz) returns jsonb language sql stable security definer set search_path = '' as $$
  with l as materialized (
    select distinct coalesce(clinic_private.lg_akar_dok(e.dokumen_id), e.id) as a from public.loyalti_grooming_event e where e.customer_id = p_customer and (p_batas is null or e.created_at <= p_batas)),
  s as materialized (
    select lv.id as v, lv.status, lv.batal_alasan, x.event_id, coalesce(clinic_private.lg_akar_dok(e.dokumen_id), e.id) as a, clinic_private.lg_stempel_mati(e) as mati
      from public.loyalti_grooming_voucher lv join public.loyalti_grooming_voucher_stempel x on x.voucher_id = lv.id join public.loyalti_grooming_event e on e.id = x.event_id
     where lv.customer_id = p_customer and lv.id <> p_voucher),
  w as (
    select s.v from s group by s.v, s.status, s.batal_alasan
    having exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = s.v and t.jenis = 'tebus' and clinic_private.lg_sah(t))
        or (s.status = 'aktif' and not bool_or(s.mati))
        or (s.status = 'batal' and s.batal_alasan = 'stempel_gugur' and not bool_or(s.mati)
            and bool_or(exists (select 1 from clinic_private.lg_dok_hidup(s.a) h where not h.lunas))
            and not bool_or(exists (select 1 from public.loyalti_grooming_voucher_stempel y where y.event_id = s.event_id and y.aktif))))
  select coalesce(jsonb_agg(jsonb_build_object('a', q.a, 'v', q.v, 'n', q.n) order by q.a, q.v nulls first), '[]'::jsonb)
    from (select l.a, null::uuid as v, 0::bigint as n from l
          union all
          select s.a, s.v, count(*) from s where s.v in (select w.v from w) group by s.a, s.v) q
   where q.a <> p_akar and q.a in (select l.a from l) $$;

-- Nota yang ditutup, dihitung sekarang. sisa = berapa stempel lagi dari nota itu yang masih boleh menghitung; tutup = peristiwa stempel yang tidak menghitung. p_customer null = semua pemilik.
-- Potret berlaku selama masih ada dokumen hidup dari nota gratisnya. Stempel yang terikat pada voucher yang sudah ditebus tidak memakai jatah (dikeluarkan oleh tebusnya sendiri).
create function clinic_private.lg_tutup(p_customer uuid) returns table(customer_id uuid, akar uuid, sisa integer, tutup uuid[]) language sql stable security definer set search_path = '' as $$
  with z as materialized (
    select z.id, z.customer_id, z.voucher_id, z.nota from public.loyalti_grooming_reset z
     where (p_customer is null or z.customer_id = p_customer) and exists (select 1 from clinic_private.lg_dok_hidup(z.akar_dok))),
  p as materialized (   -- voucher yang terpakai: nota gratisnya masih hidup, atau (tebus lama tanpa potret) tebusnya sah
    select z.voucher_id from z
    union
    select t.voucher_id from public.loyalti_grooming_event t where t.customer_id in (select z.customer_id from z) and t.jenis = 'tebus' and t.voucher_id is not null and clinic_private.lg_sah(t)),
  j as materialized (   -- jatah per nota = yang TERKECIL dari semua tebus yang menutupnya
    select m.customer_id, m.a, min(m.n)::integer as n
      from (select z.customer_id, z.id, x.a, coalesce(sum(x.n) filter (where x.v is not null and x.v not in (select p.voucher_id from p)), 0) as n
              from z cross join lateral jsonb_to_recordset(z.nota) as x(a uuid, v uuid, n integer) group by z.customer_id, z.id, x.a) m
     group by m.customer_id, m.a),
  e as (
    select ev.id, ev.customer_id, coalesce(clinic_private.lg_akar_dok(ev.dokumen_id), ev.id) as a, ev.created_at,
           exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.event_id = ev.id and s.aktif) as terikat
      from public.loyalti_grooming_event ev
     where ev.customer_id in (select z.customer_id from z) and ev.jenis = 'stempel'
       and (ev.sumber = 'impor' or ev.tanggal >= (select st.tanggal_mulai from public.loyalti_grooming_setting st where st.id = 1)) and clinic_private.lg_sah(ev)
       and not exists (select 1 from public.loyalti_grooming_voucher_stempel s join p on p.voucher_id = s.voucher_id where s.event_id = ev.id)),
  r as (
    select e.*, row_number() over (partition by e.customer_id, e.a order by e.terikat desc, e.created_at, e.id) as urut from e)
  select j.customer_id, j.a, greatest(j.n - count(r.id), 0)::integer, coalesce(array_agg(r.id) filter (where r.urut > j.n), '{}'::uuid[])
    from j left join r on r.customer_id = j.customer_id and r.a = j.a group by j.customer_id, j.a, j.n $$;

-- Stempel virtual layar Segmen (dokumen lunas yang belum dibukukan) dikurangi baris milik nota yang sudah ditutup, supaya sama dengan hasil sesudah dibukukan.
create function clinic_private.lg_segmen_virtual_sisa() returns table(customer_id uuid, sumber text, dokumen_id uuid, baris_id uuid, unit_ke integer, branch_id uuid, waktu timestamptz, tanggal date)
language sql stable security definer set search_path = '' as $$
  with t as materialized (select l.customer_id, l.akar, l.sisa from clinic_private.lg_tutup(null) l),
  v as (
    select x.*, case when x.customer_id in (select t.customer_id from t) then clinic_private.lg_akar_dok(x.dokumen_id) end as a from clinic_private.lg_segmen_virtual() x),
  r as (
    select v.*, row_number() over (partition by v.customer_id, v.a order by v.waktu, v.dokumen_id, v.baris_id, v.unit_ke) as urut from v)
  select r.customer_id, r.sumber, r.dokumen_id, r.baris_id, r.unit_ke, r.branch_id, r.waktu, r.tanggal
    from r left join t on t.customer_id = r.customer_id and t.akar = r.a where t.akar is null or r.urut <= t.sisa $$;

-- Peristiwa tebus ber-voucher yang BARU dicatat = potret (sebab 'tebus'), di transaksi yang sama, di bawah kunci pemilik. Bila voucher ini sudah pernah tercatat ditebus di nota asal yang sama (koreksi,
-- bayar ulang, terbit ulang menulis ulang peristiwanya), potret pertama tetap berlaku; tebus lama dari sebelum migrasi tetap tanpa potret.
create function clinic_private.lg_reset_tebus() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_akar uuid := clinic_private.lg_akar_dok(new.dokumen_id);
begin
  if exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = new.voucher_id and t.jenis = 'tebus' and t.id <> new.id and clinic_private.lg_akar_dok(t.dokumen_id) = v_akar) then return null; end if;
  insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok, tebus_event_id, nota, sebab, dibuat_oleh)
    values (new.customer_id, new.voucher_id, v_akar, new.id, clinic_private.lg_potret_tutup(new.customer_id, new.voucher_id, v_akar, null), 'tebus', auth.uid());
  return null;
end $$;
create trigger lg_reset_tebus after insert on public.loyalti_grooming_event for each row when (new.jenis = 'tebus' and new.voucher_id is not null and new.batal_at is null) execute function clinic_private.lg_reset_tebus();

revoke all on function clinic_private.lg_reset_jejak(), clinic_private.lg_akar_dok(uuid), clinic_private.lg_dok_hidup(uuid), clinic_private.lg_stempel_mati(public.loyalti_grooming_event),
  clinic_private.lg_potret_tutup(uuid, uuid, uuid, timestamptz), clinic_private.lg_tutup(uuid), clinic_private.lg_segmen_virtual_sisa(), clinic_private.lg_reset_tebus() from public, anon, authenticated, service_role;

-- ───────────────────────── 3. Tambalan berjangkar pada dua simulasi kartu ─────────────────────────
do $patch$
declare v_k text := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure); v_s text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure);
begin
  execute replace(v_k, $a$for e in select x.* from clinic_private.lg_events_sah(p_customer) x order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop$a$, $b$for e in with tutup as materialized (select unnest(l.tutup) as id from clinic_private.lg_tutup(p_customer) l)
           select x.* from clinic_private.lg_events_sah(p_customer) x where not exists (select 1 from tutup where tutup.id = x.id) order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop$b$);
  v_s := replace(v_s, $a$(ev.sumber = 'impor' or ev.tanggal >= st.tanggal_mulai) and clinic_private.lg_sah(ev)
$a$, $b$(ev.sumber = 'impor' or ev.tanggal >= st.tanggal_mulai) and clinic_private.lg_sah(ev)
               and not exists (select 1 from tutup where tutup.id = ev.id)
$b$);
  v_s := replace(v_s, $a$from clinic_private.lg_segmen_virtual() v) x$a$, $b$from clinic_private.lg_segmen_virtual_sisa() v) x$b$);
  v_s := replace(v_s, $a$  for e in
    select x.customer_id as cid, x.id as eid, x.jenis, x.voucher_id, x.tanggal
$a$, $b$  for e in
    with tutup as materialized (select unnest(l.tutup) as id from clinic_private.lg_tutup(null) l)
    select x.customer_id as cid, x.id as eid, x.jenis, x.voucher_id, x.tanggal
$b$);
  execute v_s;
end $patch$;

-- ───────────────────────── 4. Pemeriksaan pemasangan ─────────────────────────
do $check$
declare f text; v_s text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure);
begin
  if not (select relrowsecurity from pg_class where oid = 'public.loyalti_grooming_reset'::regclass) then raise exception 'LG_RESET_CHECK: RLS tabel penanda mati'; end if;
  if has_table_privilege('authenticated', 'public.loyalti_grooming_reset', 'select, insert, update, delete') or has_table_privilege('anon', 'public.loyalti_grooming_reset', 'select, insert, update, delete')
     or has_table_privilege('service_role', 'public.loyalti_grooming_reset', 'select, insert, update, delete') then
    raise exception 'LG_RESET_CHECK: klien punya hak langsung atas tabel penanda';
  end if;
  foreach f in array array['lg_reset_tebus()', 'lg_reset_jejak()', 'lg_akar_dok(uuid)', 'lg_dok_hidup(uuid)', 'lg_stempel_mati(public.loyalti_grooming_event)', 'lg_potret_tutup(uuid,uuid,uuid,timestamptz)', 'lg_tutup(uuid)', 'lg_segmen_virtual_sisa()'] loop
    if has_function_privilege('authenticated', ('clinic_private.' || f)::regprocedure, 'execute') or has_function_privilege('anon', ('clinic_private.' || f)::regprocedure, 'execute')
       or has_function_privilege('service_role', ('clinic_private.' || f)::regprocedure, 'execute') then
      raise exception 'LG_RESET_CHECK: fungsi % dapat dipanggil klien', f; end if;
  end loop;
  if (select count(*) from pg_trigger where not tgisinternal and ((tgrelid = 'public.loyalti_grooming_event'::regclass and tgname = 'lg_reset_tebus')
        or (tgrelid = 'public.loyalti_grooming_reset'::regclass and tgname in ('lg_reset_jejak', 'zz_admin_online_write_fence')))) <> 3 then
    raise exception 'LG_RESET_CHECK: pemicu belum lengkap';
  end if;
  if (select string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(array_to_string(p.proconfig, ','), '-'), '|' order by p.oid::regprocedure::text)
        from pg_proc p where p.oid in ('clinic_private.lg_kolam(uuid,date)'::regprocedure, 'clinic_private.lg_segmen_kartu(date)'::regprocedure)) is distinct from current_setting('lg_reset.acl') then
    raise exception 'LG_RESET_CHECK: ACL/DEFINER/STABLE/search_path lg_kolam atau lg_segmen_kartu berubah oleh tambalan';
  end if;
  if position('lg_tutup(p_customer)' in pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure)) = 0 or position('lg_tutup(null)' in v_s) = 0 or position('tutup.id = ev.id' in v_s) = 0
     or position('lg_segmen_virtual_sisa()' in v_s) = 0 then
    raise exception 'LG_RESET_CHECK: tambalan tidak terbaca di definisi fungsi';
  end if;
  if exists (select 1 from public.loyalti_grooming_reset) then raise exception 'LG_RESET_CHECK: tabel penanda harus kosong saat pasang (tidak ada pengisian data lama)'; end if;
end $check$;
