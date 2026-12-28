-- Poin beredar & tutup poin tahunan dihitung di database (28 Des 2026).
--
-- Bug: aplikasi membaca `customers` tanpa halaman, jadi terpotong di 1.000 baris. Angka "Poin beredar" di dashboard
-- dan Konfigurasi Loyalty terlalu kecil, dan tutup poin tahunan akan mencatat 1.000 pelanggan di buku poin tetapi
-- mengosongkan poin SEMUA pelanggan. Tombolnya belum pernah dipakai, jadi tidak ada data yang perlu dikoreksi.

create or replace function public.poin_beredar()
returns table(total bigint, pelanggan bigint)
language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(points), 0)::bigint, count(*) from public.customers where points > 0
$$;
comment on function public.poin_beredar() is 'Jumlah poin yang belum ditukar dan banyaknya pelanggan yang memegangnya.';
revoke all on function public.poin_beredar() from public, anon;
grant execute on function public.poin_beredar() to authenticated, service_role;

alter table public.tier_settings add column if not exists poin_tutup_tahun integer;
comment on column public.tier_settings.poin_tutup_tahun is 'Tahun terakhir yang tutup poinnya sudah selesai seluruhnya.';

-- Satu panggilan = satu kelompok pelanggan (batas waktu perintah database 8 detik). Tiap kelompok atomik: catatan buku
-- poin dan saldo nol tersimpan bersama atau tidak sama sekali. Bila terputus, tekan lagi: pelanggan yang sudah punya
-- catatan TUTUP-<tahun> dilewati.
create or replace function public.tutup_poin_tahunan(p_tahun integer, p_batas integer default 500)
returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  v_ref text := 'TUTUP-' || p_tahun;
  v_batas integer := least(greatest(coalesce(p_batas, 500), 1), 1000);
  v_selesai integer;
  v_n integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and is_active and role = 'OWNER'
  ) then
    raise exception using errcode = '42501', message = 'Hanya OWNER yang boleh menutup poin tahunan';
  end if;
  if p_tahun is null or p_tahun not between 2020 and extract(year from now() at time zone 'Asia/Jakarta')::integer then
    raise exception using errcode = '22023', message = 'Tahun penutupan tidak valid';
  end if;

  -- Kunci baris pengaturan: dua penekanan bersamaan berjalan bergantian.
  select poin_tutup_tahun into v_selesai from public.tier_settings where id = 1 for update;
  if not found then
    raise exception using errcode = '22023', message = 'Aturan loyalty belum pernah disimpan';
  end if;
  if v_selesai >= p_tahun then
    raise exception using errcode = '22023', message = format('Poin tahun %s sudah pernah ditutup', p_tahun);
  end if;

  with pilih as materialized (
    select c.id, c.points from public.customers c
    where c.points > 0
      and not exists (select 1 from public.point_ledger l where l.customer_id = c.id and l.ref = v_ref)
    order by c.id limit v_batas for update of c
  ), catat as (
    insert into public.point_ledger(customer_id, delta, saldo, ref, description, entry_type, created_by)
    select id, -points, 0, v_ref, format('Poin hangus tutup tahun %s', p_tahun), 'annual_close', auth.uid() from pilih
  )
  update public.customers c set points = 0 from pilih where c.id = pilih.id;
  get diagnostics v_n = row_count;

  if v_n < v_batas then
    update public.tier_settings set poin_tutup_tahun = p_tahun where id = 1;
  end if;
  return jsonb_build_object('pelanggan', v_n, 'selesai', v_n < v_batas);
end $$;
comment on function public.tutup_poin_tahunan(integer, integer) is
  'Hanguskan poin satu kelompok pelanggan dan catat di buku poin. Dipanggil berulang sampai selesai = true. Hanya OWNER.';
revoke all on function public.tutup_poin_tahunan(integer, integer) from public, anon, service_role;
grant execute on function public.tutup_poin_tahunan(integer, integer) to authenticated;
