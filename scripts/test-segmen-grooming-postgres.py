#!/usr/bin/env python3
"""Segmen Grooming (migrasi *_grooming_loyalti_segmen.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-segmen-grooming-postgres.py --pg-bin DIR [--json out.json] [--baseline | --digest | --rollback | --perf | --mutations [--only M01,M02]] [--attach DIR]
  (default)   rantai (semua migrasi KECUALI kandidat) + kandidat: suite supabase/tests/grooming_loyalti_segmen.sql harus 0 gagal; pemasangan kedua dan tanpa prasyarat gagal tertutup.
  --baseline  rantai TANPA kandidat: suite harus GAGAL (RED) dan tidak ada fungsi segmen.
  --digest    'nothing else changed': md5 fungsi (+ACL), trigger, kolom, constraint, policy, index, ACL tabel di luar tiga fungsi baru identik sebelum/sesudah kandidat; baris data tidak berubah.
  --rollback  ROLLBACK.sql (drop tiga fungsi) mengembalikan digest ke keadaan sebelum kandidat.
  --perf      skala hosted (16.300 pelanggan, 17.800 nota petshop, 2.600 nota klinik): waktu + tidak menulis.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach    pakai klaster dev yang sudah berjalan (DIR = folder soket; database 'postgres' = rantai tanpa kandidat).
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_grooming_loyalti_segmen.sql'))[0]
SUITE = ROOT / 'supabase/tests/grooming_loyalti_segmen.sql'
PERF = ROOT / 'supabase/tests/grooming_loyalti_segmen_perf.sql'
BASE_SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')
FUNCS = ("public.loyalti_grooming_segmen(text,uuid,text,boolean,text,text,integer,integer,boolean)", "clinic_private.lg_segmen_kartu(date)", "clinic_private.lg_segmen_virtual()")
ROLLBACK_SQL = ("begin;\ndrop function if exists public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean);\n"
                "drop function if exists clinic_private.lg_segmen_kartu(date);\ndrop function if exists clinic_private.lg_segmen_virtual();\ncommit;\n")


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


# Pembangun rantai + kelas Cluster dipakai ulang dari runner Grooming Loyalti (rantai harus MEMUAT migrasi Grooming Loyalti dan TIDAK memuat kandidat).
_spec = importlib.util.spec_from_file_location('lgrun', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lg = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(lg)
Cluster = lg.Cluster


def cand_text(): return (MIGRATIONS / CAND).read_text()


def prelude():
    base = BASE_SUITE.read_text()
    return base[:base.index('-- ═════════════ 1. Sebelum aktif')]


def with_cluster(a, fn):
    if a.attach:
        return fn(Cluster(Path(a.attach), str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = lg.build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='segchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(lg.PRELUDE)
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


def run_suite(c, db, text=None, body=None):
    """Suite pada KLON SEGAR; kembalikan (rc, lulus[], gagal[], galat)."""
    sub = db + '_s'
    c.clone(sub, db)
    try: rc, out, err = c.raw(prelude() + (body if body is not None else SUITE.read_text()), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    lines = out.splitlines()
    return rc, [l.split('\t', 1)[1] for l in lines if l.startswith('PASS\t')], [l for l in lines if l.startswith('FAIL\t')], (([l for l in err.splitlines() if 'ERROR:' in l] or err.strip().splitlines() or [''])[0][:400] if rc else '')


MIN_ASSERT = 110


def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    rc, passes, fails, why = run_suite(c, 'cand')
    check('GREEN suite Segmen Grooming pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (LG_SEGMEN_PRECONDITION: sudah terpasang)', twice)
    c.clone('nopre'); c.raw('drop function clinic_private.lg_kolam(uuid, date) cascade', 'nopre')
    try: c.apply('nopre', cand_text()); msg = ''
    except RuntimeError as ex: msg = str(ex)
    left = c.raw("select count(*) from pg_proc where proname like '%segmen%'", 'nopre')[1].strip()
    check('tanpa prasyarat (lg_kolam hilang): pemasangan ditolak LG_SEGMEN_PRECONDITION dan tidak meninggalkan fungsi segmen', 'LG_SEGMEN_PRECONDITION' in msg and left == '0', (msg + ' | ' + left)[-300:])
    txt = cand_text().lower()
    for fn in ('lg_kartu(', 'lg_sinkron(', 'lg_proses_dok('):
        body = re.search(r'create function public\.loyalti_grooming_segmen.*?\$fn\$;', txt, re.S)
        check('migrasi: fungsi publik tidak memanggil %s (tidak bergantung flag / tidak menulis)' % fn, body is not None and fn not in body.group(0))
    check('migrasi hanya membuat tiga fungsi (tanpa create table/trigger/policy/alter/index)', len(re.findall(r'^\s*create\s+(?!function)', txt, re.M)) == 0 and len(re.findall(r'^\s*create function', txt, re.M)) == 3 and not re.search(r'^\s*(alter|insert|update|delete)\b', txt, re.M))
    rc, out, err = c.raw("select count(*) from public.loyalti_grooming_event", 'cand')
    check('pemasangan tidak menulis data loyalti (event tetap 0 pada klaster uji)', out.strip() == '0', out)


def run_baseline(c, a):
    c.clone('base')
    rc, passes, fails, why = run_suite(c, 'base')
    n = c.raw("select count(*) from pg_proc where proname like '%segmen%'", 'base')[1].strip()
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d; galat: %s)' % (len(passes), why[:90]), rc != 0 and len(passes) == 0, why)
    check('BASELINE: tidak ada fungsi segmen pada rantai tanpa kandidat', n == '0', n)


DIGEST = r"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' and p.proname not in ('loyalti_grooming_segmen','lg_segmen_kartu','lg_segmen_virtual')),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal),
c as (select table_schema||'.'||table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema in ('public','clinic_private')),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace in ('public'::regnamespace, 'clinic_private'::regnamespace)),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy),
ix as (select schemaname||'.'||indexname k, md5(indexdef) h from pg_indexes where schemaname in ('public','clinic_private')),
rl as (select c.oid::regclass::text k, md5(coalesce(c.relacl::text,'')||c.relrowsecurity::text||c.relforcerowsecurity::text) h from pg_class c where c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace) and c.relkind in ('r','v','m','S')),
a as (select 'F'||k k,h from f union all select 'T'||k,h from t union all select 'C'||k,h from c union all select 'K'||k,h from k union all select 'P'||k,h from po union all select 'I'||k,h from ix union all select 'R'||k,h from rl)
select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;
"""
ROWS = ("select (select count(*) from public.journal_entries)||' '||(select count(*) from public.customers)||' '||(select count(*) from public.profiles)||' '||(select count(*) from public.invoices)||' '||(select count(*) from public.sales)"
        "||' '||(select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_voucher)||' '||(select count(*) from public.loyalti_grooming_audit)||' '||(select md5(string_agg(flag||enabled::text, ',' order by flag)) from public.promo_release_flags)"
        "||' '||(select md5(row(s.*)::text) from public.loyalti_grooming_setting s)")


def run_digest(c, a):
    c.clone('old'); c.clone('new')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    ro = c.raw(DIGEST, 'old'); rn = c.raw(DIGEST, 'new')
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    if o == '0 ERR' or n == '0 ERR': print('DIGEST SQL error:', (ro[2] or rn[2])[:400], flush=True)
    check('DIGEST fungsi (+ACL), trigger, kolom, constraint, policy, index, ACL/RLS tabel di luar tiga fungsi baru identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 5000, '')
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data (jurnal, pelanggan, profil, invoice, struk, event/voucher/audit loyalti, flag, setelan loyalti) tidak berubah: %s' % ro[1].strip()[:80], ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2] or rn[2])
    q = "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname like '%segmen%' and n.nspname in ('public','clinic_private')"
    check('tepat tiga fungsi baru bernama segmen (sebelum 0, sesudah 3)', c.raw(q, 'old')[1].strip() == '0' and c.raw(q, 'new')[1].strip() == '3')
    for sig in ('clinic_private.lg_kartu(uuid,date)', 'clinic_private.lg_kolam(uuid,date)', 'clinic_private.lg_events_sah(uuid)', 'clinic_private.lg_sah(public.loyalti_grooming_event)', 'clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)', 'public.loyalti_grooming_laporan(date,date,uuid)'):
        qq = "select md5(pg_get_functiondef('%s'::regprocedure)||coalesce(proacl::text,'')) from pg_proc where oid='%s'::regprocedure" % (sig, sig)
        r1, r2 = c.raw(qq, 'old')[1].strip(), c.raw(qq, 'new')[1].strip()
        check('%s: definisi + ACL IDENTIK sebelum/sesudah (tidak disentuh)' % sig.split('(')[0], r1 != '' and r1 == r2, r1 + ' | ' + r2)


def run_rollback(c, a):
    c.clone('rb')
    r0 = c.raw(DIGEST.replace("p.proname not in ('loyalti_grooming_segmen','lg_segmen_kartu','lg_segmen_virtual')", 'true'), 'rb')[1].strip()
    c.apply('rb', cand_text())
    r1 = c.raw(DIGEST.replace("p.proname not in ('loyalti_grooming_segmen','lg_segmen_kartu','lg_segmen_virtual')", 'true'), 'rb')[1].strip()
    c.apply('rb', ROLLBACK_SQL)
    r2 = c.raw(DIGEST.replace("p.proname not in ('loyalti_grooming_segmen','lg_segmen_kartu','lg_segmen_virtual')", 'true'), 'rb')[1].strip()
    n = c.raw("select count(*) from pg_proc where proname like '%segmen%'", 'rb')[1].strip()
    check('ROLLBACK: digest sebelum kandidat == digest sesudah rollback (%s == %s); kandidat mengubahnya (%s)' % (r0, r2, r1), r0 == r2 and r0 != r1 and r0 != '', '')
    check('ROLLBACK: 0 fungsi segmen tersisa', n == '0', n)
    try: c.apply('rb', cand_text()); again = True
    except RuntimeError: again = False
    check('ROLLBACK: kandidat dapat dipasang ulang setelah rollback', again)
    (ROOT / 'supabase/tests').mkdir(exist_ok=True)


def run_perf(c, a):
    c.clone('perf'); c.apply('perf', cand_text())
    sub = 'perf_s'; c.clone(sub, 'perf')
    try: rc, out, err = c.raw(prelude() + PERF.read_text(), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    for l in out.splitlines():
        if l.startswith('PERF\t'): print(l, flush=True); RESULTS.append(dict(case=l.replace('\t', ' '), status='INFO', detail=''))
    fails = [l for l in out.splitlines() if l.startswith('FAIL\t')]
    npass = sum(1 for l in out.splitlines() if l.startswith('PASS\t'))
    check('PERF suite skala hosted: %d lulus, %d gagal' % (npass, len(fails)), rc == 0 and not fails and npass >= 6, (err or '; '.join(fails))[-300:])


# ------------------------------------------------------------------------------------------------ mutations
# (nama, lama, baru, jumlah kemunculan). 'install' = mutan membuang token pemeriksaan-pasang (mati saat PASANG, dihitung terbunuh). Token pemeriksaan dipertahankan dalam komentar.
M = [
    ('M01 peran: STAFF boleh', "v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')", "v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE', 'STAFF')", 1),
    ('M02 semua cabang tidak diperiksa', 'if not clinic_private.lg_semua_cabang() then', 'if false and not clinic_private.lg_semua_cabang() then', 1),
    ('M03 penjaga Admin Online dibuang', 'perform admin_online_private.deny_admin_online();\n  v_role', '-- perform admin_online_private.deny_admin_online();\n  v_role', 1),
    ('M04 Finance melihat nomor lengkap', "v_penuh := v_role in ('OWNER', 'ADMIN', 'ADMIN_UMUM');", "v_penuh := v_role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE');", 1),
    ('M05 unduhan terbuka untuk semua peran sah', "if coalesce(p_ekspor, false) and v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then", "if coalesce(p_ekspor, false) and false and v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then", 1),
    ('M06 pelanggan tersembunyi ikut', 'where c.hidden_at is null and c.id <> clinic_private.lg_tamp()),', 'where c.id <> clinic_private.lg_tamp()),', 1),
    ('M07 CS KAMO dihitung pelanggan', 'where c.hidden_at is null and c.id <> clinic_private.lg_tamp()),', 'where c.hidden_at is null),', 1),
    ('M08 nota petshop belum final dihitung', "from public.sales s where s.customer_id is not null and s.voided_at is null and s.payments_finalized_at is not null\n    union all", "from public.sales s where s.customer_id is not null and s.voided_at is null\n    union all", 1),
    ('M09 nota klinik batal dihitung', "from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id is not null and i.voided_at is null and i.paid_status = 'Lunas'),\n  dagg", "from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id is not null and i.paid_status = 'Lunas'),\n  dagg", 1),
    ('M10 nota klinik belum lunas dihitung', "where v.customer_id is not null and i.voided_at is null and i.paid_status = 'Lunas'),\n  dagg", "where v.customer_id is not null and i.voided_at is null),\n  dagg", 1),
    ('M11 stempel virtual diabaikan', 'from clinic_private.lg_segmen_virtual() v) x', 'from clinic_private.lg_segmen_virtual() v where false) x', 1),
    ('M12 virtual: event yang sudah ada tidak dilewati', "     and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = l.sumber and e.baris_id = k.baris::uuid and e.unit_ke = k.unit)\n", "", 1),
    ('M13 virtual: baris klinik yang direfund tetap stempel', "and (case when l.sumber = 'klinik' then not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = k.baris::uuid)", "and (case when l.sumber = 'klinik' then true", 1),
    ('M14 virtual: waktu tidak dinaikkan ke event terakhir', "greatest(d0.w, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = d0.customer_id), '-infinity'::timestamptz))", 'd0.w', 1),
    ('M15 kedaluwarsa akhir: > menjadi >=', "if cardinality(tgl) > 0 and p_on > tgl[1] + st.kedaluwarsa_hari then", "if cardinality(tgl) > 0 and p_on >= tgl[1] + st.kedaluwarsa_hari then", 2),
    ('M16 kedaluwarsa dalam lintasan: > menjadi >=', "if cardinality(tgl) > 0 and e.tanggal > tgl[1] + st.kedaluwarsa_hari then", "if cardinality(tgl) > 0 and e.tanggal >= tgl[1] + st.kedaluwarsa_hari then", 1),
    ('M17 sisa: ambang tanpa -1', 'greatest(st.ambang - 1 - coalesce(k.bebas, 0), 0)', 'greatest(st.ambang - coalesce(k.bebas, 0), 0)', 1),
    ('M18 berhak: ambang tanpa -1', 'coalesce(k.bebas, 0) >= st.ambang - 1 or vo.customer_id is not null', 'coalesce(k.bebas, 0) >= st.ambang or vo.customer_id is not null', 1),
    ('M19 pernah: kartu/event diabaikan', '(k.customer_id is not null or coalesce(da.g_ada, false))', 'coalesce(da.g_ada, false)', 1),
    ('M20 pernah: nota grooming diabaikan', '(k.customer_id is not null or coalesce(da.g_ada, false))', '(k.customer_id is not null)', 1),
    ('M21 aktif: hanya petshop', '(coalesce(da.n_ps, 0) + coalesce(da.n_kl, 0) > 0) as aktif', '(coalesce(da.n_ps, 0) > 0) as aktif', 1),
    ('M22 unit: petshop dan klinik tertukar', "when coalesce(da.n_ps, 0) > 0 then 'petshop' when coalesce(da.n_kl, 0) > 0 then 'klinik'", "when coalesce(da.n_ps, 0) > 0 then 'klinik' when coalesce(da.n_kl, 0) > 0 then 'petshop'", 1),
    ('M23 cabang terakhir = nota TERTUA', 'order by d.customer_id, d.ts desc, d.kind)', 'order by d.customer_id, d.ts asc, d.kind)', 1),
    ('M24 persen aktif memakai semua pelanggan sebagai penyebut', "/ nullif(count(*) filter (where b.aktif), 0), 1), 0),\n        'pct_belum_semua'", "/ nullif(count(*), 0), 1), 0),\n        'pct_belum_semua'", 1),
    ('M25 batas per halaman 200 dibuang', 'or p_per < 1 or p_per > 200 then', 'or p_per < 1 or p_per > 2000000 then', 1),
    ('M26 pencarian: karakter pengganti tidak di-escape', "replace(replace(replace(lower(v_cari), '\\', '\\\\'), '%', '\\%'), '_', '\\_')", 'lower(v_cari)', 1),
    ('M27 jendela hampir kedaluwarsa 60 hari', 'k.mulai + st.kedaluwarsa_hari <= v_hari + 30', 'k.mulai + st.kedaluwarsa_hari <= v_hari + 60', 1),
    ('M28 jendela hampir kedaluwarsa: batas tepat tidak termasuk', 'k.mulai + st.kedaluwarsa_hari <= v_hari + 30', 'k.mulai + st.kedaluwarsa_hari < v_hari + 30', 1),
    ('M29 belanja 90 hari tanpa jendela (petshop)', "(d.ts at time zone 'Asia/Jakarta')::date > v_hari - 90), 0) as b_ps", "true), 0) as b_ps", 1),
    ('M30 urut stempel menaik', "(case when p_urut = 'stempel' then b.stempel end) desc nulls last", "(case when p_urut = 'stempel' then b.stempel end) asc nulls last", 1),
    ('M31 hewan: kucing dihitung anjing', "'^(anjing|dog)'", "'^(anjing|dog|kucing)'", 1),
    ('M32 tebus tidak menghabiskan stempel', 'k := st.ambang - 1;', 'k := st.ambang + 1000;', 1),
    ('M33 bebas mengabaikan ikatan voucher', 'where a.i is null or not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.event_id = a.i and s.aktif)', 'where true', 2),
    ('M34 tanggal event terakhir tidak dicatat', 'v_ter := greatest(v_ter, e.tanggal);', 'v_ter := null;', 1),
    ('M35 fungsi publik VOLATILE (install)', "returns jsonb language plpgsql stable security definer set search_path = '' as $fn$\ndeclare v_role text;", "returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$\ndeclare v_role text;", 1),
    ('M36 fungsi internal diberi EXECUTE untuk authenticated (install)', 'grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated;', 'grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated;\ngrant execute on function clinic_private.lg_segmen_kartu(date) to authenticated;', 1),
    ('M37 batas unduhan 10 baris', "then 20000 else p_per end;\n  v_off", "then 10 else p_per end;\n  v_off", 1),
    ('M38 saringan cabang diabaikan', '(p_cabang is null or b.cabang_id = p_cabang)', 'true', 1),
    ('M39 saringan unit diabaikan', '(p_unit is null or b.unit = p_unit)', 'true', 1),
    ('M40 saringan anjing terbalik', '(p_anjing is null or (b.anjing > 0) = p_anjing)', '(p_anjing is null or (b.anjing > 0) <> p_anjing)', 1),
    ('M41 segmen tinggal_1 memakai sisa 2', "when 'tinggal_1' then b.stempel > 0 and not b.berhak and b.menuju = 1", "when 'tinggal_1' then b.stempel > 0 and not b.berhak and b.menuju = 2", 1),
    ('M42 virtual: CS KAMO ikut (nota)', "where v.customer_id is not null and v.customer_id <> clinic_private.lg_tamp() and i.voided_at is null and i.paid_status = 'Lunas'", "where v.customer_id is not null and i.voided_at is null and i.paid_status = 'Lunas'", 1),
    ('M43 virtual: tanggal mulai program diabaikan (nota klinik)', "and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists (select 1 from public.invoice_items ii", "and exists (select 1 from public.invoice_items ii", 1),
    ('M44 lintasan: pergantian pemilik tidak dikenali', 'if cur is distinct from e.cid then', 'if cur is null then', 1),
    ('M45 berhak karena voucher aktif diabaikan', 'or vo.customer_id is not null)', ')', 1),
    ('M46 nomor Finance disamarkan salah (4 digit awal)', "right(regexp_replace(coalesce(f.phone, ''), '\\D', '', 'g'), 4)", "left(regexp_replace(coalesce(f.phone, ''), '\\D', '', 'g'), 4)", 1),
    ('M47 grooming luas: Registrasi/Konsultasi dihitung grooming', "and it.name !~* '(registrasi|konsultasi)'", '', 1),
    ('M48 grooming luas: Cukur tidak dihitung', "'(groom|cukur)'", "'(groom)'", 1),
    ('M49 refund: retur petshop yang batal tetap mengurangi', "where r.source_line_id = k.baris::uuid and sr.voided_at is null", "where r.source_line_id = k.baris::uuid", 1),
    ('M51 fungsi publik diberi EXECUTE untuk anon (install)', 'grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated;', 'grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated, anon;', 1),
    ('M52 fungsi publik diberi EXECUTE untuk service_role (install)', 'grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated;', 'grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated, service_role;', 1),
    ('M50 unduhan: LG_AKSES_UNDUH dibuang (install)', "raise exception 'LG_AKSES_UNDUH: unduhan segmen grooming hanya untuk Owner, Admin, Admin Umum' using errcode = '42501';", "raise exception 'LG_AKSES: unduhan segmen grooming hanya untuk Owner, Admin, Admin Umum' using errcode = '42501';", 1),
]
EQUIVALENT = {}


def run_mutations(c, a):
    only = set((a.only or '').split(',')) - {''}
    c.clone('tpl_m')
    res, survived = [], []
    text0 = cand_text()
    check('kontrol: kandidat asli lulus suite penuh pada klon (0 gagal)', (lambda r: r[0] == 0 and not r[2] and len(r[1]) >= MIN_ASSERT)((lambda: (c.clone('mut_ctl', 'tpl_m'), c.apply('mut_ctl', text0), run_suite(c, 'mut_ctl'))[2])()), '')
    for name, old, new, cnt in M:
        if only and name.split()[0] not in only: continue
        if cnt == 0: continue
        n = text0.count(old)
        if n != cnt: check('%s: jangkar muncul %d kali (diharapkan %d)' % (name, n, cnt), False, old[:80]); continue
        mutated = text0.replace(old, new)
        db = 'mut_' + name.split()[0].lower()
        c.clone(db, 'tpl_m')
        try: c.apply(db, mutated); how = None
        except RuntimeError as ex: how = ('install', str(ex)[-160:])
        if how:
            res.append((name, 'install')); check('%s: dibunuh saat PASANG (pemeriksaan pemasangan)' % name, True, how[1]); c.raw('drop database if exists %s with (force)' % db); continue
        rc, passes, fails, why = run_suite(c, db)
        c.raw('drop database if exists %s with (force)' % db)
        if fails: res.append((name, 'asersi')); check('%s: dibunuh oleh %d asersi (%s)' % (name, len(fails), fails[0].split('\t')[1][:40]), True, '')
        elif rc != 0: res.append((name, 'galat')); check('%s: suite BERHENTI dengan galat (perilaku fungsi rusak): %s' % (name, why[:120]), True, why)
        else: survived.append(name); res.append((name, 'SELAMAT')); check('%s: SELAMAT (tidak ada asersi yang gagal)' % name, False, '')
    return res, survived


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--digest', action='store_true'); ap.add_argument('--rollback', action='store_true'); ap.add_argument('--perf', action='store_true')
    ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only'); ap.add_argument('--attach')
    a = ap.parse_args()
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
        elif a.rollback: run_rollback(c, a)
        elif a.perf: run_perf(c, a)
        elif a.mutations:
            d, s = run_mutations(c, a); extra['mutants'] = d; extra['survived'] = s
        else: run_green(c, a)
    with_cluster(a, go)
    fail = [r for r in RESULTS if r['status'] == 'FAIL']
    print('TOTAL', len(RESULTS), 'FAIL', len(fail), flush=True)
    if a.json: Path(a.json).write_text(json.dumps({'results': RESULTS, **extra}, indent=1, ensure_ascii=False))
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
