#!/usr/bin/env python3
"""Pembersihan sisa stempel LAMA sesudah migrasi 20261231500000_lg_reset_setelah_tebus.sql (Grooming Loyalti: kartu mulai dari 0 setelah gratis ditebus).

Migrasi hanya berlaku untuk tebus baru. Berkas ini MEMBUAT teks SQL untuk tebus lama; ia tidak pernah tersambung ke basis data.
  plan_sql(ada_penanda)  SELECT (hanya baca): pelanggan yang tebus vouchernya masih menyisakan stempel yang tercatat sebelum tebus.
  render(plan)           {'nama berkas': teks}: BACKUP, APPLY-A, APPLY-B, READBACK-A, READBACK-B, ROLLBACK.
Dua varian TERPISAH (pemilik usaha yang memilih):
  A  tutup sisa stempel yang bebas; voucher kedua yang terlanjur terbit dari sisa lama TETAP berlaku.
  B  seperti A, dan voucher kedua itu DIBATALKAN lewat fungsi resmi; stempel yang dibayar sesudah tebus kembali bebas dan dihitung.
Diuji oleh scripts/test-lg-reset-tebus-postgres.py --cleanup (data fiktif).
CLI: lg-reset-pembersihan.py plan.json DIR_KELUARAN
"""
import json, sys
from pathlib import Path

# t = tebus ber-voucher yang sah dan belum punya penanda; batas = saat voucher itu pertama kali tercatat ditebus di nota yang sama (sama dengan pemicu migrasi).
PLAN = r"""
with t as (
  select e.id, e.customer_id, e.voucher_id, e.dokumen_id, e.created_at,
         (select min(x.created_at) from public.loyalti_grooming_event x where x.voucher_id = e.voucher_id and x.dokumen_id = e.dokumen_id and x.jenis = 'tebus') as batas
    from public.loyalti_grooming_event e
   where e.jenis = 'tebus' and e.voucher_id is not null and clinic_private.lg_sah(e) /*PENANDA*/),
k as (
  select c.customer_id, k.event_id, k.n, k.terikat, ev.created_at, ev.dokumen_id, lv.id as vid, lv.kode, lv.diterbitkan_at
    from (select distinct customer_id from t) c
    cross join lateral clinic_private.lg_kolam(c.customer_id, clinic_private.lg_hari_ini()) k
    join public.loyalti_grooming_event ev on ev.id = k.event_id
    left join public.loyalti_grooming_voucher_stempel s on s.event_id = k.event_id and s.aktif
    left join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id),
-- lama = tercatat sebelum salah satu tebus, bukan di nota penebus, dan tidak menopang voucher yang sudah terbit SEBELUM tebus itu (voucher kedua yang sah tetap utuh)
j as (
  select k.*, exists (select 1 from t where t.customer_id = k.customer_id and k.created_at <= t.batas and k.dokumen_id is distinct from t.dokumen_id
                         and (k.vid is null or k.diterbitkan_at > t.created_at)) as lama
    from k),
v2 as (select distinct customer_id, vid, kode from j where lama and vid is not null)
select coalesce(jsonb_agg(r.o order by r.o ->> 'c'), '[]'::jsonb) as rencana from (
  select jsonb_build_object('c', c.customer_id,
     'tebus', (select jsonb_agg(t.id order by t.created_at) from t where t.customer_id = c.customer_id),
     'kolam', (select jsonb_agg(j.event_id order by j.event_id) from j where j.customer_id = c.customer_id),
     'tutup_a', (select coalesce(jsonb_agg(j.event_id order by j.event_id), '[]'::jsonb) from j where j.customer_id = c.customer_id and j.lama and j.vid is null),
     'tutup_b', (select jsonb_agg(j.event_id order by j.event_id) from j where j.customer_id = c.customer_id and j.lama),
     'v2', (select coalesce(jsonb_agg(jsonb_build_object('id', v2.vid, 'kode', v2.kode, 'dibawa', clinic_private.lg_dibawa_dok(lv)) order by v2.kode), '[]'::jsonb) from v2 join public.loyalti_grooming_voucher lv on lv.id = v2.vid where v2.customer_id = c.customer_id),
     'kini', (select x.stempel || '/' || x.bebas || '/' || x.tebus_total from clinic_private.lg_kartu(c.customer_id, clinic_private.lg_hari_ini()) x),
     'jadi_a', (select count(*) filter (where not (j.lama and j.vid is null)) || '/' || count(*) filter (where not j.lama and j.vid is null) from j where j.customer_id = c.customer_id)
               || '/' || (select x.tebus_total from clinic_private.lg_kartu(c.customer_id, clinic_private.lg_hari_ini()) x),
     'jadi_b', (select count(*) filter (where not j.lama) || '/' || count(*) filter (where not j.lama and (j.vid is null or j.vid in (select v2.vid from v2))) from j where j.customer_id = c.customer_id)
               || '/' || (select x.tebus_total from clinic_private.lg_kartu(c.customer_id, clinic_private.lg_hari_ini()) x)) as o
    from (select distinct customer_id from j where lama) c) r
"""


def plan_sql(ada_penanda):
    return PLAN.replace('/*PENANDA*/', 'and not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.id)' if ada_penanda else '')


APPLY = r"""-- PEMBERSIHAN SISA STEMPEL LAMA, VARIAN @V@: @JUDUL@
-- BELUM DIJALANKAN. Hanya sesudah ACC tersendiri DAN sesudah migrasi 20261231500000_lg_reset_setelah_tebus.sql terpasang. Jalankan BACKUP.sql lebih dulu dan simpan hasilnya.
-- Pilih SATU: APPLY-A.sql atau APPLY-B.sql. Satu blok = satu transaksi: bila satu pemeriksaan gagal, tidak ada yang berubah.
-- Bila kartu pelanggan berubah sejak daftar ini dibuat, blok berhenti (LG_BERSIH_BERUBAH): buat ulang berkasnya, jangan menyunting angkanya.
do $bersih$
declare
  rencana constant jsonb := $j$@PLAN@$j$;
@DECL@  r jsonb; v jsonb; v_c uuid; v_kolam jsonb; v_kartu text; v_lain integer;
begin
  perform set_config('lock_timeout', '5s', true);
  if to_regclass('public.loyalti_grooming_reset') is null then raise exception 'LG_BERSIH_PRASYARAT: migrasi reset setelah tebus belum terpasang'; end if;
@PRE@  for r in select x from jsonb_array_elements(rencana) x order by x ->> 'c' loop
    v_c := (r ->> 'c')::uuid;
    -- urutan kunci sama dengan jalur resmi: baris pelanggan, baris kode, lalu kunci pemilik
    perform 1 from public.customers c where c.id = v_c for key share;
@KUNCI@    perform pg_advisory_xact_lock(hashtextextended('lg:' || v_c::text, 0));
    select coalesce(jsonb_agg(k.event_id order by k.event_id), '[]'::jsonb) into v_kolam from clinic_private.lg_kolam(v_c, clinic_private.lg_hari_ini()) k;
    if v_kolam <> r -> 'kolam' @ATAU@then raise exception 'LG_BERSIH_BERUBAH: kartu pelanggan % berubah sejak daftar dibuat', v_c; end if;
    if (select count(*) from public.loyalti_grooming_event e where e.id in (select y::uuid from jsonb_array_elements_text(r -> 'tebus') y) and e.customer_id = v_c and e.jenis = 'tebus' and e.voucher_id is not null and clinic_private.lg_sah(e))
       <> jsonb_array_length(r -> 'tebus') then raise exception 'LG_BERSIH_BERUBAH: tebus pelanggan % tidak lagi sah', v_c; end if;
    insert into public.loyalti_grooming_reset(tebus_event_id, customer_id, voucher_id, batas_at, sebab, catatan)
      select e.id, e.customer_id, e.voucher_id, (select min(x.created_at) from public.loyalti_grooming_event x where x.voucher_id = e.voucher_id and x.dokumen_id = e.dokumen_id and x.jenis = 'tebus'), 'pembersihan', 'sisa stempel sebelum tebus, varian @V@'
        from public.loyalti_grooming_event e where e.id in (select y::uuid from jsonb_array_elements_text(r -> 'tebus') y)
      on conflict (tebus_event_id) do nothing;
@BATAL@    select k.stempel || '/' || k.bebas || '/' || k.tebus_total into v_kartu from clinic_private.lg_kartu(v_c, clinic_private.lg_hari_ini()) k;
    if v_kartu <> r ->> '@JADI@' then raise exception 'LG_BERSIH_HASIL: kartu pelanggan % menjadi %, seharusnya %', v_c, v_kartu, r ->> '@JADI@'; end if;
  end loop;
  -- tidak boleh ada kasus lain yang terlewat (tebus baru di antara pembuatan daftar dan pemasangan migrasi)
  select jsonb_array_length(q.rencana) into v_lain from (@SISA@) q;
  if v_lain <> 0 then raise exception 'LG_BERSIH_KURANG: masih ada % pelanggan lain dengan sisa stempel lama; buat ulang berkasnya', v_lain; end if;
end $bersih$;
"""

DECL_B = "  v_owner constant uuid := null;   -- WAJIB diisi: id akun Owner yang menyetujui (dicatat di riwayat pembatalan voucher)\n"
PRE_B = """  if v_owner is null or not exists (select 1 from public.profiles p where p.id = v_owner and p.role::text = 'OWNER' and p.is_active) then raise exception 'LG_BERSIH_OWNER: isi v_owner dengan id akun Owner yang aktif'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
"""
KUNCI_B = """    perform 1 from public.campaign_codes cc where cc.id in (select lv.campaign_code_id from public.loyalti_grooming_voucher lv where lv.id in (select (y ->> 'id')::uuid from jsonb_array_elements(r -> 'v2') y)) order by cc.id for update;
"""
BATAL_B = """    for v in select y from jsonb_array_elements(r -> 'v2') y loop
      if (select clinic_private.lg_dibawa_dok(lv) from public.loyalti_grooming_voucher lv where lv.id = (v ->> 'id')::uuid) then raise exception 'LG_BERSIH_DIPAKAI: voucher % sedang dibawa sebuah nota', v ->> 'kode'; end if;
      perform public.loyalti_grooming_batalkan(v ->> 'kode', 'Terbit dari sisa stempel sebelum tebus; kartu mulai lagi dari 0', 'bersih-sisa-' || (v ->> 'id'));
    end loop;
"""
READBACK = r"""-- READBACK VARIAN @V@ (hanya baca), jalankan sesudah APPLY-@V@.sql. semua_lulus harus true.
with r as (select x from jsonb_array_elements($j$@PLAN@$j$::jsonb) x),
h as (select r.x ->> 'c' as customer_id, r.x ->> 'kini' as sebelum, r.x ->> '@JADI@' as seharusnya,
             (select k.stempel || '/' || k.bebas || '/' || k.tebus_total from clinic_private.lg_kartu((r.x ->> 'c')::uuid, clinic_private.lg_hari_ini()) k) as sekarang,
             (select count(*) from public.loyalti_grooming_reset z where z.sebab = 'pembersihan' and z.tebus_event_id in (select y::uuid from jsonb_array_elements_text(r.x -> 'tebus') y)) = jsonb_array_length(r.x -> 'tebus') as penanda_ok,
             (select coalesce(bool_and(lv.status = '@STATUS@'), true) from public.loyalti_grooming_voucher lv where lv.id in (select (y ->> 'id')::uuid from jsonb_array_elements(r.x -> 'v2') y)) as voucher_kedua_ok
        from r)
select h.*, bool_and(h.sekarang = h.seharusnya and h.penanda_ok and h.voucher_kedua_ok) over () as semua_lulus from h order by h.customer_id;
"""
BACKUP = r"""-- BACKUP (hanya baca): simpan hasil JSON ini SEBELUM APPLY-A.sql atau APPLY-B.sql.
with c as (select (x ->> 'c')::uuid as id from jsonb_array_elements($j$@PLAN@$j$::jsonb) x)
select jsonb_build_object('diambil', now(),
  'event', (select jsonb_agg(to_jsonb(e) order by e.id) from public.loyalti_grooming_event e where e.customer_id in (select id from c)),
  'voucher', (select jsonb_agg(to_jsonb(lv) order by lv.id) from public.loyalti_grooming_voucher lv where lv.customer_id in (select id from c)),
  'ikatan', (select jsonb_agg(to_jsonb(s) order by s.voucher_id, s.event_id) from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id where lv.customer_id in (select id from c)),
  'vouchers', (select jsonb_agg(jsonb_build_object('id', v.id, 'is_active', v.is_active) order by v.id) from public.vouchers v join public.loyalti_grooming_voucher lv on lv.voucher_id = v.id where lv.customer_id in (select id from c)),
  'campaign_codes', (select jsonb_agg(jsonb_build_object('id', cc.id, 'is_active', cc.is_active) order by cc.id) from public.campaign_codes cc join public.loyalti_grooming_voucher lv on lv.campaign_code_id = cc.id where lv.customer_id in (select id from c)),
  'kartu', (select jsonb_object_agg(c.id, (select to_jsonb(k) from clinic_private.lg_kartu(c.id, clinic_private.lg_hari_ini()) k)) from c)) as cadangan;
"""
ROLLBACK = r"""-- ROLLBACK PEMBERSIHAN (varian A atau B): membuang penanda 'pembersihan' untuk tebus di daftar ini; sisa stempel lama hidup lagi di kartu.
-- Varian A: kembali persis seperti semula. Varian B: kode yang sudah dibatalkan TIDAK bisa dihidupkan lagi (aturan jejak); stempelnya bebas, dan bila cukup lima
-- sistem menerbitkan kode PENGGANTI (kode baru) pada sinkron berikutnya. Pelanggan harus diberi kode baru itu.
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


def render(plan):
    assert plan, 'tidak ada pelanggan pada daftar'
    p = json.dumps(plan, separators=(',', ':'))
    sisa = plan_sql(True).strip()
    # varian A membiarkan voucher kedua: kasusnya tidak lagi muncul karena tebusnya sudah berpenanda, jadi pemeriksaan sisa yang sama berlaku untuk keduanya
    def isi(t, m):
        for k, v in m.items(): t = t.replace('@%s@' % k, v)
        return t.replace('@SISA@', sisa).replace('@PLAN@', p)
    A = dict(V='A', JUDUL='tutup sisa stempel bebas; voucher kedua yang terlanjur terbit TETAP berlaku', DECL='', PRE='', KUNCI='', ATAU='', BATAL='', JADI='jadi_a', STATUS='aktif')
    B = dict(V='B', JUDUL='tutup sisa stempel DAN batalkan voucher kedua yang terbit dari sisa itu (fungsi resmi loyalti_grooming_batalkan)', DECL=DECL_B, PRE=PRE_B, KUNCI=KUNCI_B,
             ATAU="and v_kolam <> (select coalesce(jsonb_agg(y order by y), '[]'::jsonb) from jsonb_array_elements(r -> 'kolam') y where not (r -> 'tutup_a') @> jsonb_build_array(y)) ", BATAL=BATAL_B, JADI='jadi_b', STATUS='batal')
    return {'BACKUP.sql': isi(BACKUP, {}), 'APPLY-A.sql': isi(APPLY, A), 'APPLY-B.sql': isi(APPLY, B), 'READBACK-A.sql': isi(READBACK, A), 'READBACK-B.sql': isi(READBACK, B), 'ROLLBACK.sql': isi(ROLLBACK, {})}


if __name__ == '__main__':
    out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    for nama, teks in render(json.loads(Path(sys.argv[1]).read_text())).items(): (out / nama).write_text(teks)
