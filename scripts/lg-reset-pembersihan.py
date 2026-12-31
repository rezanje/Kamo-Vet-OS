#!/usr/bin/env python3
"""Pembersihan sisa stempel LAMA sesudah migrasi 20261231700000_lg_reset_setelah_tebus.sql (Grooming Loyalti: kartu mulai dari 0 setelah gratis ditebus).

Migrasi hanya berlaku untuk tebus baru. Berkas ini MEMBUAT teks SQL untuk tebus lama; ia tidak pernah tersambung ke basis data.

PAKET UTAMA (varian B, keputusan Andri 29 Des 2026): tutup sisa stempel sebelum tebus DAN batalkan voucher kedua yang terbit dari sisa itu lewat fungsi resmi; grooming yang dibayar sesudah tebus dihitung.
  plan_sql(ada_penanda)  SELECT (hanya baca): pelanggan yang tebus vouchernya masih menyisakan stempel dari nota sebelum tebus.
  render(plan)           BACKUP.sql, APPLY-B.sql, READBACK-B.sql, ROLLBACK-B.sql
OPSIONAL, TERPISAH, BELUM DIPUTUSKAN: sisa stempel sebelum tebus hasil IMPOR sistem lama (tanpa kode voucher).
  PLAN_IMPOR / render_impor(plan)   OPSIONAL-IMPOR-APPLY.sql, OPSIONAL-IMPOR-READBACK.sql, OPSIONAL-IMPOR-ROLLBACK.sql
Diuji oleh scripts/test-lg-reset-tebus-postgres.py --cleanup (data fiktif).
CLI: lg-reset-pembersihan.py plan.json DIR_KELUARAN
"""
import json, sys
from pathlib import Path

# Nota asal ditulis lengkap di sini (bukan memanggil lg_akar_dok) supaya daftar bisa dibuat SEBELUM migrasi terpasang.
# Klinik: invoices.reissued_from (terbit ulang). Petshop: sale_edits (Ubah transaksi). Harus sama dengan clinic_private.lg_akar_dok di migrasi; diuji di --cleanup.
AKAR = ("(with recursive r as (select %s as id, 0 as d union all select q.asal, r.d + 1 from r cross join lateral (select i.reissued_from as asal from public.invoices i where i.id = r.id and i.reissued_from is not null "
        "union all select se.old_sale_id from public.sale_edits se where se.new_sale_id = r.id) q where r.d < 50) "
        "select r.id from r order by r.d desc limit 1)")
# t = tebus ber-voucher yang sah dan belum punya penanda; batas = saat voucher itu pertama kali tercatat ditebus di nota asal yang sama.
PLAN = r"""
with t0 as (
  select e.id, e.customer_id, e.voucher_id, e.created_at, @AKAR_E@ as a from public.loyalti_grooming_event e where e.jenis = 'tebus' and e.voucher_id is not null),
t as (
  select t0.id, t0.customer_id, t0.voucher_id, t0.a, t0.created_at, (select min(x.created_at) from t0 x where x.voucher_id = t0.voucher_id and x.a = t0.a) as batas
    from t0 join public.loyalti_grooming_event e on e.id = t0.id where clinic_private.lg_sah(e) /*PENANDA*/),
ev as (
  select e.id, e.customer_id, e.created_at, coalesce(@AKAR_E@, e.id) as a from public.loyalti_grooming_event e where e.customer_id in (select t.customer_id from t)),
k as (
  select c.customer_id, k.event_id, ev.a, lv.id as vid, lv.kode, lv.diterbitkan_at
    from (select distinct customer_id from t) c
    cross join lateral clinic_private.lg_kolam(c.customer_id, clinic_private.lg_hari_ini()) k
    join ev on ev.id = k.event_id
    left join public.loyalti_grooming_voucher_stempel s on s.event_id = k.event_id and s.aktif
    left join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id),
-- lama = notanya sudah tercatat sebelum salah satu tebus, bukan nota penebus itu, dan tidak menopang voucher yang sudah terbit SEBELUM tebus itu (voucher kedua yang sah tetap utuh)
j as (
  select k.*, exists (select 1 from t where t.customer_id = k.customer_id and k.a <> t.a and exists (select 1 from ev where ev.customer_id = k.customer_id and ev.a = k.a and ev.created_at <= t.batas)
                         and (k.vid is null or k.diterbitkan_at > t.batas)) as lama
    from k),
v2 as (select distinct customer_id, vid, kode from j where lama and vid is not null)
select coalesce(jsonb_agg(r.o order by r.o ->> 'c'), '[]'::jsonb) as rencana from (
  select jsonb_build_object('c', c.customer_id,
     'tebus', (select jsonb_agg(t.id order by t.created_at) from t where t.customer_id = c.customer_id),
     'kolam', (select jsonb_agg(j.event_id order by j.event_id) from j where j.customer_id = c.customer_id),
     'tutup', (select jsonb_agg(j.event_id order by j.event_id) from j where j.customer_id = c.customer_id and j.lama),
     'v2', (select coalesce(jsonb_agg(jsonb_build_object('id', v2.vid, 'kode', v2.kode, 'dibawa', clinic_private.lg_dibawa_dok(lv)) order by v2.kode), '[]'::jsonb) from v2 join public.loyalti_grooming_voucher lv on lv.id = v2.vid where v2.customer_id = c.customer_id),
     'kini', (select x.stempel || '/' || x.bebas || '/' || x.tebus_total from clinic_private.lg_kartu(c.customer_id, clinic_private.lg_hari_ini()) x),
     'jadi', (select count(*) filter (where not j.lama) || '/' || count(*) filter (where not j.lama and (j.vid is null or j.vid in (select v2.vid from v2))) from j where j.customer_id = c.customer_id)
               || '/' || (select x.tebus_total from clinic_private.lg_kartu(c.customer_id, clinic_private.lg_hari_ini()) x)) as o
    from (select distinct customer_id from j where lama) c) r
""".replace('@AKAR_E@', AKAR % 'e.dokumen_id')


def plan_sql(ada_penanda):
    return PLAN.replace('/*PENANDA*/', 'and not exists (select 1 from public.loyalti_grooming_reset z where z.voucher_id = t0.voucher_id and z.akar_dok = t0.a)' if ada_penanda else '')


APPLY = r"""-- PEMBERSIHAN SISA STEMPEL LAMA (varian B, keputusan Andri 29 Des 2026): tutup sisa stempel sebelum tebus DAN batalkan voucher kedua yang terbit dari sisa itu.
-- BELUM DIJALANKAN. Hanya sesudah ACC menjalankan DAN sesudah migrasi 20261231700000_lg_reset_setelah_tebus.sql terpasang. Jalankan BACKUP.sql lebih dulu dan simpan hasilnya.
-- JANGAN membatalkan voucher kedua itu lebih dulu dari layar/SQL lain: tanpa penanda, lima stempelnya bebas lagi dan sinkron berikutnya langsung menerbitkan kode pengganti dari stempel lama.
-- Di sini pembatalan dan penanda terjadi dalam satu transaksi: bila satu pemeriksaan gagal, tidak ada yang berubah.
-- Bila kartu pelanggan berubah sejak daftar ini dibuat, blok berhenti (LG_BERSIH_BERUBAH): buat ulang berkasnya, jangan menyunting angkanya.
do $bersih$
declare
  rencana constant jsonb := $j$@PLAN@$j$;
  v_owner constant uuid := null;   -- WAJIB diisi: id akun Owner yang menyetujui (dicatat di riwayat pembatalan voucher)
  r jsonb; v jsonb; v_c uuid; v_kolam jsonb; v_kartu text; v_lain integer;
begin
  perform set_config('lock_timeout', '5s', true);
  if to_regclass('public.loyalti_grooming_reset') is null then raise exception 'LG_BERSIH_PRASYARAT: migrasi reset setelah tebus belum terpasang'; end if;
  if v_owner is null or not exists (select 1 from public.profiles p where p.id = v_owner and p.role::text = 'OWNER' and p.is_active) then raise exception 'LG_BERSIH_OWNER: isi v_owner dengan id akun Owner yang aktif'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  for r in select x from jsonb_array_elements(rencana) x order by x ->> 'c' loop
    v_c := (r ->> 'c')::uuid;
    -- urutan kunci sama dengan jalur resmi: baris pelanggan, baris kode, lalu kunci pemilik
    perform 1 from public.customers c where c.id = v_c for key share;
    perform 1 from public.campaign_codes cc where cc.id in (select lv.campaign_code_id from public.loyalti_grooming_voucher lv where lv.id in (select (y ->> 'id')::uuid from jsonb_array_elements(r -> 'v2') y)) order by cc.id for update;
    perform pg_advisory_xact_lock(hashtextextended('lg:' || v_c::text, 0));
    select coalesce(jsonb_agg(k.event_id order by k.event_id), '[]'::jsonb) into v_kolam from clinic_private.lg_kolam(v_c, clinic_private.lg_hari_ini()) k;
    if v_kolam <> r -> 'kolam' then raise exception 'LG_BERSIH_BERUBAH: kartu pelanggan % berubah sejak daftar dibuat', v_c; end if;
    if (select count(*) from public.loyalti_grooming_event e where e.id in (select y::uuid from jsonb_array_elements_text(r -> 'tebus') y) and e.customer_id = v_c and e.jenis = 'tebus' and e.voucher_id is not null and clinic_private.lg_sah(e))
       <> jsonb_array_length(r -> 'tebus') then raise exception 'LG_BERSIH_BERUBAH: tebus pelanggan % tidak lagi sah', v_c; end if;
    -- voucher kedua dibatalkan DULU, supaya potret di bawah tidak lagi menjaga jatahnya
    for v in select y from jsonb_array_elements(r -> 'v2') y loop
      if (select clinic_private.lg_dibawa_dok(lv) from public.loyalti_grooming_voucher lv where lv.id = (v ->> 'id')::uuid) then raise exception 'LG_BERSIH_DIPAKAI: voucher % sedang dibawa sebuah nota', v ->> 'kode'; end if;
      perform public.loyalti_grooming_batalkan(v ->> 'kode', 'Terbit dari sisa stempel sebelum tebus; kartu mulai lagi dari 0', 'bersih-sisa-' || (v ->> 'id'));
    end loop;
    insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok, tebus_event_id, nota, sebab, catatan, dibuat_oleh)
      select e.customer_id, e.voucher_id, q.a, e.id,
             clinic_private.lg_potret_tutup(e.customer_id, e.voucher_id, q.a, (select min(x.created_at) from public.loyalti_grooming_event x where x.voucher_id = e.voucher_id and x.jenis = 'tebus' and clinic_private.lg_akar_dok(x.dokumen_id) = q.a)),
             'pembersihan', 'sisa stempel sebelum tebus', v_owner
        from public.loyalti_grooming_event e cross join lateral (select clinic_private.lg_akar_dok(e.dokumen_id) as a) q where e.id in (select y::uuid from jsonb_array_elements_text(r -> 'tebus') y);
    select k.stempel || '/' || k.bebas || '/' || k.tebus_total into v_kartu from clinic_private.lg_kartu(v_c, clinic_private.lg_hari_ini()) k;
    if v_kartu <> r ->> 'jadi' then raise exception 'LG_BERSIH_HASIL: kartu pelanggan % menjadi %, seharusnya %', v_c, v_kartu, r ->> 'jadi'; end if;
  end loop;
  -- tidak boleh ada kasus lain yang terlewat (tebus baru di antara pembuatan daftar dan pemasangan migrasi)
  select jsonb_array_length(q.rencana) into v_lain from (@SISA@) q;
  if v_lain <> 0 then raise exception 'LG_BERSIH_KURANG: masih ada % pelanggan lain dengan sisa stempel lama; buat ulang berkasnya', v_lain; end if;
end $bersih$;
"""

READBACK = r"""-- READBACK VARIAN B (hanya baca), jalankan sesudah APPLY-B.sql dan sekali lagi sesudah kartu pelanggan dibuka di layar (sinkron). semua_lulus harus true.
with r as (select x from jsonb_array_elements($j$@PLAN@$j$::jsonb) x),
h as (select r.x ->> 'c' as customer_id, r.x ->> 'kini' as sebelum, r.x ->> 'jadi' as seharusnya,
             (select k.stempel || '/' || k.bebas || '/' || k.tebus_total from clinic_private.lg_kartu((r.x ->> 'c')::uuid, clinic_private.lg_hari_ini()) k) as sekarang,
             (select count(*) from public.loyalti_grooming_reset z where z.sebab = 'pembersihan' and z.tebus_event_id in (select y::uuid from jsonb_array_elements_text(r.x -> 'tebus') y)) = jsonb_array_length(r.x -> 'tebus') as penanda_ok,
             (select coalesce(bool_and(lv.status = 'batal' and not v.is_active and not cc.is_active), true) from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id join public.campaign_codes cc on cc.id = lv.campaign_code_id
               where lv.id in (select (y ->> 'id')::uuid from jsonb_array_elements(r.x -> 'v2') y)) as voucher_kedua_batal,
             not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.aktif and s.event_id in (select y::uuid from jsonb_array_elements_text(r.x -> 'tutup') y)) as stempel_lama_tidak_dipakai
        from r)
select h.*, bool_and(h.sekarang = h.seharusnya and h.penanda_ok and h.voucher_kedua_batal and h.stempel_lama_tidak_dipakai) over () as semua_lulus from h order by h.customer_id;
"""
BACKUP = r"""-- BACKUP (hanya baca): simpan hasil JSON ini SEBELUM APPLY-B.sql.
with c as (select (x ->> 'c')::uuid as id from jsonb_array_elements($j$@PLAN@$j$::jsonb) x)
select jsonb_build_object('diambil', now(),
  'event', (select jsonb_agg(to_jsonb(e) order by e.id) from public.loyalti_grooming_event e where e.customer_id in (select id from c)),
  'voucher', (select jsonb_agg(to_jsonb(lv) order by lv.id) from public.loyalti_grooming_voucher lv where lv.customer_id in (select id from c)),
  'ikatan', (select jsonb_agg(to_jsonb(s) order by s.voucher_id, s.event_id) from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id where lv.customer_id in (select id from c)),
  'vouchers', (select jsonb_agg(jsonb_build_object('id', v.id, 'is_active', v.is_active) order by v.id) from public.vouchers v join public.loyalti_grooming_voucher lv on lv.voucher_id = v.id where lv.customer_id in (select id from c)),
  'campaign_codes', (select jsonb_agg(jsonb_build_object('id', cc.id, 'is_active', cc.is_active) order by cc.id) from public.campaign_codes cc join public.loyalti_grooming_voucher lv on lv.campaign_code_id = cc.id where lv.customer_id in (select id from c)),
  'kartu', (select jsonb_object_agg(c.id, (select to_jsonb(k) from clinic_private.lg_kartu(c.id, clinic_private.lg_hari_ini()) k)) from c)) as cadangan;
"""
ROLLBACK = r"""-- ROLLBACK PEMBERSIHAN: membuang penanda 'pembersihan' untuk tebus di daftar ini; sisa stempel lama hidup lagi di kartu.
-- Kode yang sudah dibatalkan TIDAK bisa dihidupkan lagi (aturan jejak); stempelnya bebas, dan bila cukup lima sistem menerbitkan kode PENGGANTI (kode baru) pada sinkron berikutnya.
-- Pelanggan harus diberi kode baru itu.
do $balik$
declare rencana constant jsonb := $j$@PLAN@$j$; n integer;
begin
  perform set_config('lock_timeout', '5s', true);
  alter table public.loyalti_grooming_reset disable trigger lg_reset_jejak;
  delete from public.loyalti_grooming_reset z where z.sebab = 'pembersihan' and z.tebus_event_id in (select y::uuid from jsonb_array_elements(rencana) x, jsonb_array_elements_text(x -> 'tebus') y);
  get diagnostics n = row_count;
  alter table public.loyalti_grooming_reset enable trigger lg_reset_jejak;
  if n = 0 then raise exception 'LG_BERSIH_ROLLBACK: tidak ada penanda pembersihan untuk daftar ini'; end if;
end $balik$;
"""

# ── OPSIONAL: tebus hasil impor sistem lama (tanpa voucher). Hanya stempel IMPOR yang masih bebas; yang sudah menopang voucher aktif tidak disentuh, hanya dilaporkan ('terikat').
PLAN_IMPOR = r"""
with k as (
  select t.customer_id, e.id, e.sumber, k.terikat from public.loyalti_grooming_event t
    cross join lateral clinic_private.lg_kolam(t.customer_id, clinic_private.lg_hari_ini()) k join public.loyalti_grooming_event e on e.id = k.event_id
   where t.jenis = 'tebus' and t.voucher_id is null and clinic_private.lg_sah(t) and e.waktu <= t.waktu group by 1, 2, 3, 4)
select coalesce(jsonb_agg(r.o order by r.o ->> 'c'), '[]'::jsonb) as rencana from (
  select jsonb_build_object('c', c.customer_id, 'tutup', coalesce(jsonb_agg(c.id order by c.id) filter (where c.sumber = 'impor' and not c.terikat), '[]'::jsonb), 'terikat', count(*) filter (where c.terikat),
     'kini', x.stempel || '/' || x.bebas || '/' || x.tebus_total,
     'jadi', (x.stempel - count(*) filter (where c.sumber = 'impor' and not c.terikat)) || '/' || (x.bebas - count(*) filter (where c.sumber = 'impor' and not c.terikat)) || '/' || x.tebus_total) as o
    from k c cross join lateral clinic_private.lg_kartu(c.customer_id, clinic_private.lg_hari_ini()) x group by c.customer_id, x.stempel, x.bebas, x.tebus_total) r
"""
APPLY_IMPOR = r"""-- OPSIONAL, BELUM DIPUTUSKAN, BUKAN bagian APPLY-B.sql: tutup sisa stempel IMPOR yang masih bebas dari sebelum tebus impor (sistem lama). Tidak bergantung pada migrasi reset.
-- Stempel yang sudah menopang voucher aktif dan vouchernya TIDAK disentuh. Satu blok = satu transaksi; kartu yang berubah sejak daftar dibuat = berhenti.
do $impor$
declare rencana constant jsonb := $j$@PLAN@$j$; r jsonb; v_c uuid; v_k text; n integer;
begin
  perform set_config('lock_timeout', '5s', true);
  for r in select x from jsonb_array_elements(rencana) x order by x ->> 'c' loop
    v_c := (r ->> 'c')::uuid;
    perform 1 from public.customers c where c.id = v_c for key share;
    perform pg_advisory_xact_lock(hashtextextended('lg:' || v_c::text, 0));
    select k.stempel || '/' || k.bebas || '/' || k.tebus_total into v_k from clinic_private.lg_kartu(v_c, clinic_private.lg_hari_ini()) k;
    if v_k <> r ->> 'kini' then raise exception 'LG_IMPOR_BERUBAH: kartu pelanggan % sekarang %, saat daftar dibuat %', v_c, v_k, r ->> 'kini'; end if;
    update public.loyalti_grooming_event e set batal_at = clock_timestamp(), batal_alasan = 'sisa stempel impor sebelum tebus impor'
     where e.id in (select y::uuid from jsonb_array_elements_text(r -> 'tutup') y) and e.customer_id = v_c and e.jenis = 'stempel' and e.sumber = 'impor' and e.batal_at is null
       and not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.event_id = e.id and s.aktif);
    get diagnostics n = row_count;
    if n <> jsonb_array_length(r -> 'tutup') then raise exception 'LG_IMPOR_BERUBAH: stempel pelanggan % berubah sejak daftar dibuat', v_c; end if;
    select k.stempel || '/' || k.bebas || '/' || k.tebus_total into v_k from clinic_private.lg_kartu(v_c, clinic_private.lg_hari_ini()) k;
    if v_k <> r ->> 'jadi' then raise exception 'LG_IMPOR_HASIL: kartu pelanggan % menjadi %, seharusnya %', v_c, v_k, r ->> 'jadi'; end if;
  end loop;
end $impor$;
"""
READBACK_IMPOR = r"""-- READBACK OPSIONAL IMPOR (hanya baca). semua_lulus harus true.
select h.*, bool_and(h.sekarang = h.seharusnya) over () as semua_lulus from (
  select x ->> 'c' as customer_id, x ->> 'kini' as sebelum, x ->> 'jadi' as seharusnya, (select k.stempel || '/' || k.bebas || '/' || k.tebus_total from clinic_private.lg_kartu((x ->> 'c')::uuid, clinic_private.lg_hari_ini()) k) as sekarang
    from jsonb_array_elements($j$@PLAN@$j$::jsonb) x) h order by h.customer_id;
"""
ROLLBACK_IMPOR = r"""-- ROLLBACK OPSIONAL IMPOR: stempel impor yang ditutup berkas ini sah lagi.
do $balik$
declare rencana constant jsonb := $j$@PLAN@$j$; n integer;
begin
  update public.loyalti_grooming_event e set batal_at = null, batal_alasan = null
   where e.id in (select y::uuid from jsonb_array_elements(rencana) x, jsonb_array_elements_text(x -> 'tutup') y) and e.batal_alasan = 'sisa stempel impor sebelum tebus impor';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'LG_IMPOR_ROLLBACK: tidak ada stempel impor yang ditutup oleh berkas ini'; end if;
end $balik$;
"""


def _isi(berkas, plan):
    assert plan, 'tidak ada pelanggan pada daftar'
    p = json.dumps(plan, separators=(',', ':'))
    return {n: t.replace('@SISA@', plan_sql(True).strip()).replace('@PLAN@', p) for n, t in berkas.items()}


def render(plan):
    return _isi({'BACKUP.sql': BACKUP, 'APPLY-B.sql': APPLY, 'READBACK-B.sql': READBACK, 'ROLLBACK-B.sql': ROLLBACK}, plan)


def render_impor(plan):
    return _isi({'OPSIONAL-IMPOR-APPLY.sql': APPLY_IMPOR, 'OPSIONAL-IMPOR-READBACK.sql': READBACK_IMPOR, 'OPSIONAL-IMPOR-ROLLBACK.sql': ROLLBACK_IMPOR}, plan)


if __name__ == '__main__':
    out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    for nama, teks in render(json.loads(Path(sys.argv[1]).read_text())).items(): (out / nama).write_text(teks)
