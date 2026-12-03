#!/usr/bin/env python3
"""Grooming Loyalti (migrasi *_grooming_loyalti.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-grooming-loyalti-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations [--only M01,M02] | --digest] [--attach]
  (default)   rantai (semua migrasi KECUALI kandidat) + kandidat: suite supabase/tests/grooming_loyalti.sql (>= 120 asersi) harus 0 gagal; pemasangan kedua gagal tertutup.
  --baseline  rantai TANPA kandidat: suite harus GAGAL tanpa satu pun asersi lulus (RED) dan tidak ada objek okr_*.
  --digest    'nothing else changed': md5 fungsi (+ACL), trigger, kolom, constraint, policy, index di luar objek baru identik sebelum/sesudah kandidat;
              baris data lama tidak berubah selain 2 baris katalog aksi Akses Grup.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach    pakai klaster dev yang sudah berjalan (scratch/lg_root.txt, database 'postgres' = rantai tanpa kandidat) alih-alih membangun rantai baru.
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_grooming_loyalti.sql'))[0]
SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
E2E = ROOT / 'supabase/tests/grooming_loyalti_e2e.sql'
FLAGOFF = ROOT / 'supabase/tests/grooming_loyalti_flagoff.sql'
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')

SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;")


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


class Cluster:
    def __init__(self, root, psql, as_user=None):
        self.root, self.psql, self.as_user = root, psql, as_user or []

    def raw(self, sql, dbname='postgres'):
        env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': dbname, 'PGTZ': 'Asia/Jakarta'}
        r = subprocess.run(self.as_user + [self.psql, '-X', '-qAt', '-h', str(self.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True, env=env)
        return r.returncode, r.stdout, r.stderr

    def clone(self, name, template='postgres'):
        self.raw('drop database if exists %s' % name); rc, o, e = self.raw('create database %s template %s' % (name, template))
        if rc: raise RuntimeError(e)

    def apply(self, name, text):
        rc, out, err = self.raw('begin;\n' + text + '\ncommit;', name)
        if rc: raise RuntimeError((err + out)[-600:])

    def suite(self, name, text=None):
        rc, out, err = self.raw(text if text is not None else SUITE.read_text(), name)
        passes = [l.split('\t', 1)[1] for l in out.splitlines() if l.startswith('PASS\t')]
        fails = [l for l in out.splitlines() if l.startswith('FAIL\t')]
        why = ''
        if rc:
            errs = [l for l in err.splitlines() if 'ERROR:' in l]
            why = (errs[0] if errs else (err.strip().splitlines()[-1] if err.strip() else 'error'))[:400]
        return rc == 0 and not fails, passes, fails, why


FAILFAST_OK = ("create function pg_temp.ok(p_name text, p_ok boolean, p_info text default '') returns void language plpgsql as $$ begin "
               "insert into pg_temp.res(name, ok, info) values (p_name, coalesce(p_ok, false), p_info); if not coalesce(p_ok, false) then raise exception 'FAILFAST %', p_name; end if; end $$;")
OK_SQL = "create function pg_temp.ok(p_name text, p_ok boolean, p_info text default '') returns void language sql as $$ insert into pg_temp.res(name, ok, info) values (p_name, coalesce(p_ok, false), p_info) $$;"


def failfast(text):
    """Untuk mutasi: asersi pertama yang GAGAL menghentikan suite (kill dibuktikan oleh nama asersi 'FAILFAST <nama>', bukan galat harness)."""
    assert text.count(OK_SQL) == 1
    return text.replace(OK_SQL, FAILFAST_OK)


CAND_OVERRIDE = []
TAG = ['']  # --tag: akhiran nama basis data klon supaya dua runner mutasi dapat berjalan paralel pada klaster yang sama


def nm(x): return x + TAG[0]


def cand_text(): return Path(CAND_OVERRIDE[0]).read_text() if CAND_OVERRIDE else (MIGRATIONS / CAND).read_text()


def build_chain():
    """Bangun rantai (semua migrasi tracked KECUALI kandidat) pada klaster baru; kembalikan (context manager NativePostgres, Cluster)."""
    sys.path.insert(0, str(ROOT / 'scripts'))
    spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
    fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
    from native_postgres import NativePostgres
    data_fix = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]

    class Hook:
        def __init__(self, db): self.db = db
        def __getattr__(self, k): return getattr(self.db, k)
        def sql(self, source):
            if source.startswith('begin;\n-- Kategori pengeluaran rinci'): source = SEED + source
            if any(t in source for t in data_fix):
                try: return self.db.sql(source)
                except RuntimeError: return ''
            return self.db.sql(source)

    tracked = subprocess.run(['git', '-C', str(ROOT), 'ls-files', 'supabase/migrations'], capture_output=True, text=True, check=True).stdout.split()
    return fixture, NativePostgres, Hook, tracked


def with_cluster(a, fn):
    if a.attach:
        root = Path((SCRATCH / 'lg_root.txt').read_text().strip())
        return fn(Cluster(root, str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='lgchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(PRELUDE)
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


# ------------------------------------------------------------------------------------------------ modes
MIN_ASSERT = 150
MIN_E2E = 15
NEW_TABLES = "('loyalti_grooming_setting','loyalti_grooming_event','loyalti_grooming_audit')"


def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    ok, passes, fails, why = c.suite('cand')
    check('GREEN suite grooming loyalti pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok2, passes2, fails2, why2 = c.suite('cand', E2E.read_text())
    check('GREEN e2e (posting klinik nyata sebagai STAFF): %d lulus, %d gagal' % (len(passes2), len(fails2)), ok2 and len(passes2) >= MIN_E2E, why2 or '; '.join(fails2[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (tidak diam-diam terpasang ulang)', twice)
    for sig in ('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)', 'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)', 'public.guard_sale_manual_discount()'):
        c.clone('drift')
        c.raw("do $d$ declare d text; begin select pg_get_functiondef('%s'::regprocedure) into d; execute replace(d, 'declare ', 'declare  '); end $d$;" % sig, 'drift')
        try: c.apply('drift', cand_text()); why = 'terpasang (SALAH)'
        except RuntimeError as e: why = str(e)
        check('DRIFT: %s berubah di hosted -> migrasi GAGAL tertutup (LG_JANGKAR, md5)' % sig.split('(')[0], 'LG_JANGKAR' in why and 'md5' in why, why[:200])
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_audit)||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select enabled::text from public.promo_release_flags where flag='loyalti_grooming')", 'cand')
    check('pemasangan meninggalkan tabel data KOSONG, 1 baris pengaturan, flag MATI (suite di-rollback)', out.strip() == '0 0 1 false', out)


def run_baseline(c, a):
    c.clone('base')
    ok, passes, fails, why = c.suite('base')
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d)' % len(passes), (not ok) and len(passes) == 0, why)
    rc, out, err = c.raw("select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'loyalti\\_%' escape '\\'", 'base')
    check('BASELINE: tidak ada tabel loyalti_* pada rantai tanpa kandidat', out.strip() == '0', out)


DIGEST = r"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' and p.proname not like 'loyalti\_grooming%' and p.proname not like 'guard\_loyalti%' and p.proname not like 'lg\_%'
         and p.proname not in ('discount_explained_cap', 'assert_manual_discount', 'guard_sale_manual_discount')),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal and tg.tgrelid::regclass::text not like '%loyalti\_grooming%' and tg.tgname not like 'lg\_%'),
c as (select table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema='public' and table_name not like 'loyalti\_grooming%'),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text not like '%loyalti\_grooming%' and conname <> 'promo_release_flags_flag_check' and conname not like 'lg\_%'),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy where polrelid::regclass::text not like '%loyalti\_grooming%'),
ix as (select schemaname||'.'||indexname k, md5(indexdef) h from pg_indexes where schemaname='public' and tablename not like 'loyalti\_grooming%'),
a as (select 'F'||k k,h from f union all select 'T'||k,h from t union all select 'C'||k,h from c union all select 'K'||k,h from k union all select 'P'||k,h from po union all select 'I'||k,h from ix)
select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;
"""
ROWS = ("select (select count(*) from public.journal_entries)||' '||(select count(*) from public.expenses)||' '||(select count(*) from public.customers)||' '||(select count(*) from public.profiles)"
        "||' '||(select count(*) from public.invoices)||' '||(select count(*) from public.sales)||' '||(select count(*) from public.promos)"
        "||' '||(select md5(string_agg(flag||enabled::text, ',' order by flag)) from public.promo_release_flags where flag<>'loyalti_grooming')")


def run_digest(c, a):
    c.clone('old'); c.clone('new')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    ro = c.raw(DIGEST, 'old'); rn = c.raw(DIGEST, 'new')
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    if o == '0 ERR' or n == '0 ERR': print('DIGEST SQL error:', (ro[2] or rn[2])[:400], flush=True)
    check('DIGEST fungsi, trigger, kolom, constraint, policy, index di luar objek baru (dan di luar discount_explained_cap + 1 constraint flag) identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 1000, '')
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data lama tidak berubah (jurnal, pengeluaran, pelanggan, profil, invoice, struk, promo, flag lain): %s | %s' % (ro[1].strip()[:60], rn[1].strip()[:60]), ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2])
    # discount_explained_cap: satu-satunya fungsi lama yang berubah, dan selisihnya HANYA dua baris tambalan
    rc, od, e1 = c.raw("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)", 'old')
    rc, nd, e2 = c.raw("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)", 'new')
    ol = od.splitlines(); nl = [(' STABLE SECURITY DEFINER' if l == ' SECURITY DEFINER' else l) for l in nd.splitlines() if 'LOYALTI_GROOMING' not in l and 'lg_cap' not in l]
    check('discount_explained_cap: setelah membuang 2 baris tambalan loyalti dan mengembalikan STABLE, definisi IDENTIK dengan sebelum (%d vs %d baris)' % (len(ol), len(nl)), ol == nl and len(nd.splitlines()) == len(od.splitlines()) + 2, '')
    ADD = {'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)': (""",'lg_pd',case when p_invoice->>'paid_status'='Lunas' and x.value->>'promo_discount' ~ '^[0-9]+(\\.[0-9]+)?$' then (x.value->>'promo_discount')::numeric else 0 end,'lg_dp',case when x.value->>'discount_percent' ~ '^[0-9]+(\\.[0-9]+)?$' then (x.value->>'discount_percent')::numeric else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */""", """) /* PROMO_PAKET_GRATIS */"""),
           'public.guard_sale_manual_discount()': ("""else null end,\n         'lg_pd',coalesce(l.promo_discount,0),'lg_idv',coalesce(l.item_discount_value,0),'lg_idt',l.item_discount_type,'lg_pid',l.promo_id)),'[]'::jsonb),count(*) /* LG_BOOKED */""", """else null end)),'[]'::jsonb),count(*)""")}

    for sig, (ins, orig) in ADD.items():
        rc, od, e1 = c.raw("select pg_get_functiondef('%s'::regprocedure)" % sig, 'old'); rc, nd, e2 = c.raw("select pg_get_functiondef('%s'::regprocedure)" % sig, 'new')
        check('%s: setelah membuang SATU sisipan lg_booked, definisi IDENTIK dengan sebelum (hanya satu jangkar berubah)' % sig.split('(')[0], nd.count(ins) == 1 and nd.replace(ins, orig) == od, 'sisipan %d, identik %s' % (nd.count(ins), nd.replace(ins, orig) == od))
    rc, out, err = c.raw("select (select count(*) from public.promo_release_flags where flag='loyalti_grooming')||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select count(*) from public.loyalti_grooming_event)", 'new')
    check('satu-satunya baris data baru: 1 flag (MATI) + 1 pengaturan; buku besar kosong', out.strip() == '1 1 0', out)


# ------------------------------------------------------------------------------------------------ mutations
# (nama, lama, baru, jumlah kemunculan). Jangkar harus muncul PERSIS sejumlah itu. Mutan yang membuang token pemeriksaan-pasang mati saat PASANG ('install').
M = [
    ('M01 kartu: kedaluwarsa di loop memakai >=', 'e.tanggal > pool[1] + st.kedaluwarsa_hari', 'e.tanggal >= pool[1] + st.kedaluwarsa_hari', 1),
    ('M02 kartu: kedaluwarsa akhir memakai >=', 'p_on > pool[1] + st.kedaluwarsa_hari', 'p_on >= pool[1] + st.kedaluwarsa_hari', 1),
    ('M03 kartu: gratis memakai N stempel', 'n := st.ambang - 1;', 'n := st.ambang;', 1),
    ('M04 kartu: kartu hangus di loop dibuang', "if cardinality(pool) > 0 and e.tanggal > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;", 'null;', 1),
    ('M05 kartu: kartu hangus akhir dibuang', "if cardinality(pool) > 0 and p_on > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;", 'null;', 1),
    ('M13 sah: retur yang dibatalkan tetap mengurangi', 'where r.source_line_id = e.baris_id and sr.voided_at is null', 'where r.source_line_id = e.baris_id', 1),
    ('M14 sah: pembatalan impor diabaikan', 'select e.batal_at is null and case e.sumber', 'select true and case e.sumber', 1),
    ('M15 events: tanggal mulai program diabaikan', "(e.sumber = 'impor' or e.tanggal >= (select s.tanggal_mulai", '(true or e.tanggal >= (select s.tanggal_mulai', 1),
    ('M16 events: batas waktu sebelum dokumen dibuang', '(p_sebelum is null or e.waktu <= p_sebelum)', 'true', 1),
    ('M20 core: jatah memakai ambang-1', 'v_f := (v_s + v_m) / st.ambang;', 'v_f := (v_s + v_m) / (st.ambang - 1);', 1),
    ('M27 core: CS KAMO PUSAT dihitung', "or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  select k.stempel, k.mulai into v_s, v_mulai", "then return jsonb_build_object('aktif', false); end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  select k.stempel, k.mulai into v_s, v_mulai", 1),
    ('M29 status: CS KAMO PUSAT punya kartu', "if not clinic_private.lg_aktif() or p_customer is null or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;\n  -- m2 (review 2)", "if not clinic_private.lg_aktif() or p_customer is null then return jsonb_build_object('aktif', false); end if;\n  -- m2 (review 2)", 1),
    ('M31 proses: bukti promo master diabaikan pada klaim', "or y.bukti or y.harga <= 0 then 0", "or y.harga <= 0 then 0", 1),
    ('M32 proses: promo dikecualikan tetap stempel', "case when v_periode then 'abaikan' when z.kecuali then 'abaikan' when z.q < 1 then 'abaikan'\n", "case when v_periode then 'abaikan' when z.q < 1 then 'abaikan'\n", 1),
    ('M33 proses: periode tetap stempel', "case when v_periode then 'abaikan' when", "case when false then 'abaikan' when", 1),
    ('M34 proses: baris net>0 tidak jadi stempel', "                 when z.net > 0.005 then case when z.net / greatest(z.qty - z.k, 1) >= st.nilai_min_stempel then 'stempel' else 'abaikan' end\n                 else 'abaikan' end as kelas,", "                 else 'abaikan' end as kelas,", 1),
    ('M36 proses: klaim lebih dari jatah tetap gratis', "when t.kelas = 'klaim' and t.rn <= g then 'gratis'", "when t.kelas = 'klaim' then 'gratis'", 1),
    ('M37 sinkron: invoice tidak lunas disinkron', "where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'\n       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists", "where v.customer_id = p_customer and i.voided_at is null\n       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists", 1),
    ('M38 sinkron: tanggal mulai klinik diabaikan', "where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'\n       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists", "where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'\n       and exists", 1),
    ('M39 cap: batas golongan ikut ditambah', "if p_part<>''category'' and p_customer is not null then", 'if p_customer is not null then', 1),
    ('M41 rencana: akses cabang dibuang', 'if p_branch is null or not public.user_can_access_branch(p_branch) then', 'if false and (p_branch is null or not public.user_can_access_branch(p_branch)) then', 1),
    ('M42 catat: akses cabang dibuang', 'if v_branch is null or not public.user_can_access_branch(v_branch) then', 'if false and (v_branch is null or not public.user_can_access_branch(v_branch)) then', 1),
    ('M43 simpan: peran dibuang', "if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  if p_request_key", "if false then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  if p_request_key", 1),
    ('M44 baca_setting: peran dibuang', "if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  v_flag", "if false then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  v_flag", 1),
    ('M45 simpan: ambang tidak divalidasi', 'if v_amb is null or v_amb not between 2 and 100 then', 'if false then', 1),
    ('M46 simpan: item bukan Jasa lolos', 'if v_n <> cardinality(array(select distinct x from unnest(v_hit || v_gr) x)) then', 'if false then', 1),
    ('M47 simpan: item gratis di luar item dihitung lolos', 'if exists (select 1 from unnest(v_gr) g where not (g = any (v_hit))) then', 'if false then', 1),
    ('M48 simpan: tidak idempoten', "if found then return jsonb_build_object('ulang', true, 'setting', v_prev); end if;", 'null;', 1),
    ('M49 simpan: tanggal mulai masa depan lolos', 'if v_mulai is null or v_mulai > clinic_private.lg_hari_ini() + 1 then', 'if false then', 1),
    ('M50 simpan: promo tidak diperiksa', 'if v_n <> cardinality(v_pk) then', 'if false then', 1),
    ('M51 laporan: peran tidak dibatasi', "if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: laporan", "if auth.uid() is null or v_role is null then raise exception 'LG_AKSES: laporan", 1),
    ('M52 laporan: event tidak sah ikut dijumlah', "where e.tanggal between p_dari and p_sampai and clinic_private.lg_sah(e)\n       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)\n     group by 1, 2) r;", "where e.tanggal between p_dari and p_sampai\n       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)\n     group by 1, 2) r;", 1),
    ('M53 laporan: batas cabang dibuang', "and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)\n     group by 1, 2) r;", "and (p_cabang is null or e.branch_id = p_cabang)\n     group by 1, 2) r;", 1),
    ('M54 jejak: event boleh dihapus', "if tg_op = 'DELETE' then\n    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';\n  end if;", "if false then\n    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';\n  end if;", 1),
    ('M55 jejak: isi event boleh diubah', "if (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from", "if false and (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from", 1),
    ('M56 jejak: audit boleh diubah', "raise exception 'LG_JEJAK: riwayat pengaturan grooming loyalti tidak dapat diubah atau dihapus.' using errcode = '42501';", 'return new;', 1),
    ('M57 pasang: flag bawaan HIDUP (install)', "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', false);", "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', true);", 1),
    ('M58 pasang: klien boleh baca tabel (install)', 'revoke all on public.loyalti_grooming_setting, public.loyalti_grooming_event, public.loyalti_grooming_audit from public, anon, authenticated, service_role;', 'revoke all on public.loyalti_grooming_setting, public.loyalti_grooming_event, public.loyalti_grooming_audit from public, anon, service_role;', 1),
    ('M59 pasang: fungsi internal terbuka lewat PUBLIC (install)', 'clinic_private.lg_proses_dok(text, uuid, uuid, uuid, uuid, timestamptz), clinic_private.lg_sinkron(uuid) from public, anon, authenticated, service_role;', 'clinic_private.lg_proses_dok(text, uuid, uuid, uuid, uuid, timestamptz), clinic_private.lg_sinkron(uuid) from anon, authenticated, service_role;', 1),
    ('M60 pasang: anon boleh simpan (install)', 'public.loyalti_grooming_info(), public.loyalti_grooming_sinkron_massal(integer) from public, anon, service_role;', 'public.loyalti_grooming_info(), public.loyalti_grooming_sinkron_massal(integer) from public, service_role;', 1),
    ('M74 proses: nilai minimum per stempel diabaikan', "then case when z.net / greatest(z.qty - z.k, 1) >= st.nilai_min_stempel then 'stempel' else 'abaikan' end", "then 'stempel'", 1),
    ('M77 status: riwayat penuh untuk semua peran', "v_penuh := clinic_private.lg_peran() in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') and clinic_private.lg_semua_cabang();", "v_penuh := true;", 1),
    ('M78 status: baris tanpa cabang (impor) tampil untuk kasir', "where v_penuh or (x.branch_id is not null and public.user_can_access_branch(x.branch_id))", "where v_penuh or (x.branch_id is null or public.user_can_access_branch(x.branch_id))", 1),
    ('M79 laporan: baris tanpa cabang tampil untuk semua', "(case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)", "(case when e.branch_id is null then true else public.user_can_access_branch(e.branch_id) end)", 2),
    ('M80 laporan: VOLATILE (boleh menulis)', "language plpgsql stable security definer set search_path = '' as $$\ndeclare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;", "language plpgsql volatile security definer set search_path = '' as $$\ndeclare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;", 1),
    ('M81 sinkron massal: peran tidak dibatasi', "if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: sinkron", "if auth.uid() is null or v_role is null then raise exception 'LG_AKSES: sinkron", 1),
    ('M82 sinkron massal: batas per panggilan tidak divalidasi', "if p_maks is null or p_maks < 1 or p_maks > 500 then", "if false then", 1),
    ('M83 simpan: nilai minimum tidak divalidasi', "if v_min is null or v_min < 0 or v_min > 100000000 then", "if false then", 1),
    ('M84 tambalan: gerbang md5 assert_manual_discount salah (install)', "md5_exp := '8dd8be70cb0755c30c49453746b57f16';", "md5_exp := '8dd8be70cb0755c30c49453746b57f17';", 1),
    ('M86 sinkron massal: tanpa batas jumlah pemilik', "order by 1 limit p_maks loop", "order by 1 loop", 1),
    ('M87 semua cabang: peran apa pun dianggap akses semua cabang', "select coalesce((select p.role = 'OWNER' or coalesce(c.all_branches,", "select coalesce((select true or p.role = 'OWNER' or coalesce(c.all_branches,", 1),
    ('M88 tambalan: gerbang md5 guard_sale_manual_discount salah (install)', "md5_exp := '6f8a924cc2f885a4104449faa914858c';", "md5_exp := '6f8a924cc2f885a4104449faa914858d';", 1),
    ('M89 tambalan: gerbang md5 discount_explained_cap salah (install)', "md5_exp := '6bc5c6658bf61edc485052f1d4dd4ecd';", "md5_exp := '6bc5c6658bf61edc485052f1d4dd4ece';", 1),
    ('M94 cap: dasar promo master dihitung untuk seluruh qty (hitung ganda/menolak sah)', "clinic_private.promo_line_cap(p_branch, nullif(t.val ->> 'item_id', '')::uuid, 1, coalesce(", "clinic_private.promo_line_cap(p_branch, nullif(t.val ->> 'item_id', '')::uuid, coalesce(nullif(t.val ->> 'qty', '')::numeric, 1), coalesce(", 1),
    ('M95 klinik: lg_booked diisi walau tagihan BELUM lunas (M-1)', "case when p_invoice->>'paid_status'='Lunas' and x.value", "case when true and x.value", 1),
    ('M98 promo master: hanya promo is_active SEKARANG dikenali (B-1)', "where pi.item_id = p_item and (p_only is null or p.id = any (p_only))", "where pi.item_id = p_item and p.is_active and (p_only is null or p.id = any (p_only))", 1),
    ('M99 status: riwayat penuh tanpa syarat akses semua cabang (m-4)', " and clinic_private.lg_semua_cabang();\n  perform clinic_private.lg_sinkron(p_customer);", ";\n  perform clinic_private.lg_sinkron(p_customer);", 1),
    ('M100 events: FK ke customers dipasang lagi (M-4 deadlock)', "  customer_id uuid not null,\n  sumber text", "  customer_id uuid not null references public.customers(id),\n  sumber text", 1),
    ('M101 simpan: minimum wajib saat aktif dibuang (M-3)', "if v_aktif and round(v_min, 2) <= 0 then", "if false then", 1),
    ('M103 proses: baris qty < 1 tetap stempel (M-3)', "when z.kecuali then 'abaikan' when z.q < 1 then 'abaikan'\n", "when z.kecuali then 'abaikan'\n", 1),
    ('M104 proses: pola unit gratis pada baris qty>1 dimatikan (M-5)', "when y.dlain <= 0.005 and y.pd > 0.005 and y.harga - y.m1 > 0.005", "when false and y.pd > 0.005 and y.harga - y.m1 > 0.005", 1),
    ('M105 proses: potongan sebagian dianggap unit gratis (toleransi pola dibuang)', "and abs(y.pd - y.q * y.m1 - round((y.pd - y.q * y.m1) / (y.harga - y.m1)) * (y.harga - y.m1)) <= 1 + 0.01 * y.q", "and true", 1),
    ('M106 proses: sinkron tanpa kunci pemilik (M-4; dibunuh oleh uji balapan)', "  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));\n  for d in", "  for d in", 1),
    ('M107 lg_aktif: minimum > 0 tidak disyaratkan (M-3 berlapis)', "select public.promo_release_enabled('loyalti_grooming') and coalesce((select s.aktif and s.nilai_min_stempel > 0 from public.loyalti_grooming_setting s where s.id = 1), false) $$;", "select public.promo_release_enabled('loyalti_grooming') and coalesce((select s.aktif from public.loyalti_grooming_setting s where s.id = 1), false) $$;", 1),
]


# ── putaran 4: mutan yang diperbarui (kode pindah ke penggolong tunggal) + mutan untuk setiap penjaga baru ──
M += [
    ('M06 kartu: gratis lebih dulu dari stempel pada waktu sama', r"""order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop""", r"""order by x.waktu, (x.jenis = 'stempel'), x.created_at, x.id loop""", 1),
    ('M07 sah: invoice batal tetap dihitung', r"""i.voided_at is null and i.paid_status = 'Lunas'
          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items""", r"""i.paid_status = 'Lunas'
          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items""", 1),
    ('M08 sah: invoice tidak lunas dihitung', r"""i.voided_at is null and i.paid_status = 'Lunas'
          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items""", r"""i.voided_at is null
          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items""", 1),
    ('M09 sah: refund baris klinik diabaikan (stempel)', r"""and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id)))""", r"""and true)""", 1),
    ('M10 sah: struk petshop batal dihitung', r"""s.voided_at is null and s.payments_finalized_at is not null
          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items""", r"""s.payments_finalized_at is not null
          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items""", 1),
    ('M11 sah: struk petshop belum final dihitung', r"""s.voided_at is null and s.payments_finalized_at is not null
          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items""", r"""s.voided_at is null
          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items""", 1),
    ('M12 sah: retur petshop diabaikan (stempel)', r"""and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id
                          where r.source_line_id = e.baris_id and sr.voided_at is null)))""", r"""and true)""", 1),
    ('M91 sah: refund baris klinik membatalkan event GRATIS (M-2)', r"""(e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items""", r"""(false or not exists (select 1 from public.clinic_refund_items""", 1),
    ('M92 sah: retur petshop membatalkan event GRATIS (M-2)', r"""(e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items""", r"""(false or not exists (select 1 from public.sales_return_items""", 1),
    ('M18 rencana: item gratis tidak disaring pada kandidat', r"""(x.item = any (st.item_gratis) and x.harga > 0 and x.diskon <= 0.005 and cardinality(x.pids) = 0)""", r"""(x.harga > 0 and x.diskon <= 0.005 and cardinality(x.pids) = 0)""", 1),
    ('M19 rencana: diskon lain tidak menghalangi kandidat gratis', r"""x.harga > 0 and x.diskon <= 0.005 and cardinality(x.pids) = 0)""", r"""x.harga > 0 and cardinality(x.pids) = 0)""", 1),
    ('M21 rencana: gratis pada baris TERMAHAL', r"""row_number() over (partition by y.cand order by y.harga, y.ord)""", r"""row_number() over (partition by y.cand order by y.harga desc, y.ord)""", 1),
    ('M22 penggolong: periode tidak dihitung diabaikan', r"""v_periode := clinic_private.lg_dalam_periode(p_tgl);
  select coalesce(jsonb_agg(jsonb_build_object('ord', q.ord""", r"""v_periode := false;
  select coalesce(jsonb_agg(jsonb_build_object('ord', q.ord""", 1),
    ('M23 normalisasi: promo dikecualikan dari id promo keranjang diabaikan', r"""or coalesce(p_pids && st.promo_kecuali, false)""", r"""or false""", 1),
    ('M23b normalisasi: promo_id petshop dalam daftar kecuali diabaikan', r"""v_kec := (p_pid is not null and p_pid = any (st.promo_kecuali))""", r"""v_kec := (false and p_pid = any (st.promo_kecuali))""", 1),
    ('M24c penggolong: item dihitung tidak disaring', r"""where (l.value ->> 'item')::uuid = any (st.item_hitung)) y) z""", r"""where true) y) z""", 1),
                             and coalesce""", r"""where true
                             and coalesce""", 1),
    ('M28 sinkron: CS KAMO PUSAT disinkron', r"""if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  perform pg_advisory_xact_lock""", r"""if p_customer is null or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  perform pg_advisory_xact_lock""", 1),
    ('M28b cap: CS KAMO PUSAT mendapat kredit', r"""if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  -- R4: URUTAN KUNCI""", r"""if p_customer is null or not clinic_private.lg_aktif() then return 0; end if;
  -- R4: URUTAN KUNCI""", 1),
    ('M30 penggolong: klaim tidak ikut mengisi slot (iterasi)', r"""g2 := least((coalesce(p_s0, 0) + v_nst + g) / st.ambang, v_ncl);""", r"""g2 := least((coalesce(p_s0, 0) + v_nst) / st.ambang, v_ncl);""", 1),
    ('M35 penggolong: nilai gratis tidak dicatat', r"""case when t.kelas = 'klaim' and t.rn <= g then t.harga else 0::numeric end""", r"""0::numeric""", 1),
    ('M40 cap: penjaga tidak menyinkron', r"""  perform clinic_private.lg_sinkron(p_customer);
  select k.stempel into v_s0 from clinic_private.lg_kartu(p_customer, p_on) k;""", r"""  select k.stempel into v_s0 from clinic_private.lg_kartu(p_customer, p_on) k;""", 1),
    ('M61 cap: kredit tanpa syarat gratis PENUH (sebagian ikut dikredit)', r"""case when b.booked >= k.harga - 0.005 then greatest(0, k.harga - b.dasar) else 0 end""", r"""case when b.booked > 0.005 then greatest(0, k.harga - b.dasar) else 0 end""", 1),
    ('M62 cap: kredit tanpa mengurangi yang sudah dibenarkan promo master (hitung ganda)', r"""greatest(0, k.harga - b.dasar)""", r"""greatest(0, k.harga)""", 1),
    ('M63 cap: kredit tidak terikat pada BARIS (join sembarang)', r"""as dasar
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)) b on b.ord = k.ord""", r"""as dasar
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)) b on true""", 1),
    ('M93 cap: kredit mewajibkan lebih dari nilai satu unit (M-5 kembali rusak)', r"""case when b.booked >= k.harga - 0.005 then""", r"""case when b.booked >= k.harga * 2 - 0.005 then""", 1),
    ('M64 klinik: lg_pd selalu 0 (baris gratis sah ditolak)', r""" then (x.value->>'promo_discount')::numeric else 0 end,'lg_dp'""", r""" then (x.value->>'promo_discount')::numeric else 0 end*0,'lg_dp'""", 1),
    ('M65 klinik: lg_pd selalu penuh (diskon header-saja lolos)', r"""'lg_pd',case when p_invoice->>'paid_status'='Lunas' and x.value->>'promo_discount' ~ '^[0-9]+(\.[0-9]+)?$' then (x.value->>'promo_discount')::numeric else 0 end,'lg_dp'""", r"""'lg_pd',case when true then 1000000000 else 0 end,'lg_dp'""", 1),
    ('M66 petshop: lg_pd selalu 0 (baris gratis sah ditolak)', r"""'lg_pd',coalesce(l.promo_discount,0),'lg_idv'""", r"""'lg_pd',0,'lg_idv'""", 1),
    ('M67 petshop: baris dengan promo_id ikut mengkredit', r"""'lg_pid',l.promo_id)""", r"""'lg_pid',null)""", 1),
    ('M68 petshop: baris dengan diskon bawaan barang ikut mengkredit', r"""'lg_idv',coalesce(l.item_discount_value,0)""", r"""'lg_idv',0""", 1),
    ('M71 normalisasi: bukti promo master dibuang', r"""or (v_idv = 0 and v_prom > 0.005 and clinic_private.lg_promo_cap(p_branch, p_item, p_qty, p_harga, p_tgl) >= v_prom - 0.005);""", r"""or false;""", 1),
    ('M72 normalisasi: pengecualian promo dari master dibuang', r"""or (v_idv = 0 and v_prom > 0.005 and cardinality(st.promo_kecuali) > 0 and clinic_private.lg_promo_cap(p_branch, p_item, p_qty, p_harga, p_tgl, st.promo_kecuali) >= v_prom - 0.005);""", r"""or false;""", 1),
    ('M73 normalisasi: pengecualian master memakai SEMUA promo (bukan daftar)', r"""p_qty, p_harga, p_tgl, st.promo_kecuali) >= v_prom - 0.005);""", r"""p_qty, p_harga, p_tgl) >= v_prom - 0.005);""", 1),
    ('M96 proses: bukti invoice_promo_lines dipercaya lagi (B-1)', r"""ii.diskon_persen, ii.promo_discount, null, null, null, null)""", r"""ii.diskon_persen, ii.promo_discount, null, null, null, (select array_agg(pl.promo_id) from public.invoice_promo_lines pl where pl.invoice_id = ii.invoice_id and pl.item_id = ii.item_id))""", 1),
    ('M97 proses: promo dikecualikan dari invoice_promo_lines dipercaya lagi (B-1)', r"""ii.diskon_persen, ii.promo_discount, null, null, null, null)""", r"""ii.diskon_persen, ii.promo_discount, null, null, null, (select array_agg(pl.promo_id) from public.invoice_promo_lines pl where pl.invoice_id = ii.invoice_id and pl.item_id = ii.item_id and pl.promo_id = any (st.promo_kecuali)))""", 1),
    ('N25 GABUNGAN: tanpa kunci pemilik (advisory) DAN tanpa pra-kunci baris pelanggan (dua pelindung berlapis dilepas bersama)', [("  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));\n  for d in", "  for d in", 1), ("  perform 1 from public.customers c where c.id = p_customer for update;\n", "", 1)], None, 0),
    ('N26 GABUNGAN: FK ke customers dipasang lagi DAN tanpa pra-kunci baris pelanggan', [("  customer_id uuid not null,\n  sumber text", "  customer_id uuid not null references public.customers(id),\n  sumber text", 1), ("  perform 1 from public.customers c where c.id = p_customer for update;\n", "", 1)], None, 0),
    # ---------- penjaga baru putaran 4 ----------
    ('N01 komit: tidak menyinkron (buku besar tidak dicatat di dalam transaksi)', r"""  perform clinic_private.lg_sinkron(v_cust);
  if exists (select 1 from public.loyalti_grooming_event e where e.dokumen_id = new.id""", r"""  if exists (select 1 from public.loyalti_grooming_event e where e.dokumen_id = new.id""", 1),
    ('N02 komit: gratis tidak sah tidak membatalkan transaksi', r"""     and auth.uid() is not null and not public.manual_discount_allowed() then
    raise exception 'LG_GRATIS_TIDAK_SAH""", r"""     and false then
    raise exception 'LG_GRATIS_TIDAK_SAH""", 1),
    ('N03 komit: Owner (izin diskon manual) ikut dibatalkan', r"""and auth.uid() is not null and not public.manual_discount_allowed() then""", r"""and auth.uid() is not null then""", 1),
    ('N04 komit: pelaku tanpa uid (sistem) ikut dibatalkan', r"""and auth.uid() is not null and not public.manual_discount_allowed() then""", r"""and not public.manual_discount_allowed() then""", 1),
    ('N06 komit: trigger petshop (update) tidak pernah cocok', r"""old.payments_finalized_at is null) execute function clinic_private.lg_komit('petshop');""", r"""old.payments_finalized_at is not null) execute function clinic_private.lg_komit('petshop');""", 1),
    ('N07 komit: trigger klinik (update paid_status) tidak pernah cocok', r"""old.paid_status is distinct from new.paid_status) execute function clinic_private.lg_komit('klinik');""", r"""old.paid_status = new.paid_status) execute function clinic_private.lg_komit('klinik');""", 1),
    ('N08 komit: trigger klinik (insert langsung lunas) tidak pernah cocok', r"""when (new.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');""", r"""when (new.paid_status = 'Lunas-tidak' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');""", 1),
    ('N09 komit: trigger petshop (insert langsung final) tidak pernah cocok', r"""when (new.payments_finalized_at is not null and new.voided_at is null) execute function clinic_private.lg_komit('petshop');""", r"""when (new.payments_finalized_at is null and new.voided_at is null) execute function clinic_private.lg_komit('petshop');""", 1),
    ('N10 pemilik: pemindahan pemilik kunjungan tercatat tidak ditolak', r"""    raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini""", r"""    return new; raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini""", 1),
    ('N11 pemilik: pemilik LAMA tidak disinkron sebelum pemeriksaan', r"""  if clinic_private.lg_aktif() then perform clinic_private.lg_sinkron(old.customer_id); end if;
  if exists (select 1 from public.loyalti_grooming_event e join""", r"""  if exists (select 1 from public.loyalti_grooming_event e join""", 1),
    ('N12 proses: waktu event tidak monoton (memakai waktu dokumen apa adanya)', r"""v_w := greatest(p_waktu, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = p_customer), '-infinity'::timestamptz));""", r"""v_w := p_waktu;""", 1),
    ('N13 sinkron: urutan petshop memakai waktu BUAT (created_at) bukan waktu bayar', r"""    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.payments_finalized_at
      from public.sales s""", r"""    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.created_at
      from public.sales s""", 1),
    ('N14 cap: tanpa pra-kunci baris pelanggan (urutan kunci; dibunuh uji balapan RACE-E)', r"""  perform 1 from public.customers c where c.id = p_customer for update;
""", r"""""", 1),
    ('N15 kartu: gratis_tidak_sah tidak memakai stempel (events_sah tanpa tidak_sah)', r"""(e.jenis in ('stempel', 'gratis') or e.alasan = 'gratis_tidak_sah')""", r"""(e.jenis in ('stempel', 'gratis'))""", 1),
    ('N16 sah: refund membatalkan gratis_tidak_sah (jenis = gratis saja dikecualikan)', r"""(e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items""", r"""(e.jenis = 'gratis' or not exists (select 1 from public.clinic_refund_items""", 1),
    ('N17 peringkat kolam: hanya klaim (unit layak tidak ikut) = aturan lama', r"""'pool', q.kelas = 'klaim' or (q.kelas = 'stempel' and q.layak))""", r"""'pool', q.kelas = 'klaim')""", 1),
    ('N18 peringkat kolam: pada harga sama klaim TIDAK lebih dulu', r"""order by x.harga, (x.kelas <> 'klaim'), x.ord, x.unit) end as rn""", r"""order by x.harga, x.ord, x.unit) end as rn""", 1),
    ('N19 layak: baris berpotongan promo ikut kolam', r"""and z.harga > 0 and z.pd <= 0.005 and z.dlain <= 0.005 and not z.kecuali) as layak""", r"""and z.harga > 0 and z.dlain <= 0.005 and not z.kecuali) as layak""", 1),
    ('N20 cap: persen diskon baris (lg_dp) tidak ikut penggolong', r"""case when t.val ->> 'lg_dp' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'lg_dp')::numeric else 0 end as dp""", r"""0 as dp""", 1),
    ('N21 rencana: hasil tidak diverifikasi oleh penggolong tunggal', r"""    if v_gc = v_try then v_final""", r"""    if true then v_final""", 1),
    ('N22 simpan: tanggal mulai eksplisit tidak diwajibkan saat aktivasi', r"""if v_aktif and not st.aktif and not (p_data ? 'tanggal_mulai') then""", r"""if false then""", 1),
    ('N23 kartu: gratis dan gratis_tidak_sah memakai 0 stempel', r"""      if e.jenis = 'gratis' then v_gr := v_gr + 1; end if;
      n := st.ambang - 1;""", r"""      if e.jenis = 'gratis' then v_gr := v_gr + 1; end if;
      n := 0;""", 1),
    ('N24 pasang: trigger kendala bukan ditunda (install)', r"""create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially deferred""", r"""create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially immediate""", 1),
]


# Mutan setara (tidak mengubah hasil yang dapat diamati): dicatat dengan alasan, bukan disembunyikan.
# putaran 3: satu mutan setara. M25 (syarat 'net > 0.005' di lg_rencana_core dibuang): lg_rencana_core keluar dengan aktif=false bila lg_aktif() salah, dan lg_aktif() mensyaratkan nilai_min_stempel > 0;
# filter berikutnya mensyaratkan nilai per-unit >= nilai_min_stempel (> 0), sehingga baris net 0 sudah tertutup (S20c membuktikan jaring pengaman; S50b menguji baris net 0). Tidak ada keadaan yang dapat dicapai yang membedakannya.
# Mutan lain yang dulu 'setara' (M26, M39, M69, M70, M76, M85) kini dibunuh atau dihapus bersama kodenya (M39 oleh S51, M85 oleh uji balapan, lainnya kodenya dibuang).
EQUIVALENT = {'M25': 'redundan terhadap minimum > 0 yang wajib (lihat S20c/S50b)',
              'M16': 'p_sebelum: satu-satunya pemanggil non-null adalah lg_proses_dok yang meneruskan v_w = greatest(waktu dokumen, waktu event terakhir pemilik) >= semua event pemilik (invarian waktu monoton, dijaga N12 + R4-F); pemanggil lain meneruskan null',
              'M100': 'berlapis: FK customers dahulu menyebabkan deadlock karena urutan kunci berbeda; kini pra-kunci baris pelanggan (lg_cap) menyeragamkan urutan. Dibuktikan oleh mutan GABUNGAN N26 (FK + tanpa pra-kunci) yang DIBUNUH balapan',
              'M106': 'berlapis: kunci advisory pemilik dan pra-kunci baris pelanggan (lg_cap/finalize_pos_sale) saling menutupi untuk jalur posting. Dibuktikan oleh mutan GABUNGAN N25 (kedua dilepas) yang DIBUNUH balapan',
              'N14': 'berlapis: pra-kunci baris pelanggan dan kunci advisory pemilik saling menutupi. Dibuktikan oleh N25/N26 (digabung dengan pelindung lain) yang DIBUNUH balapan'}
INSTALL_ONLY = set()  # mutan yang mati saat PASANG tidak lewat jalur crash (how sudah 'gagal terpasang')
RACE_MUTANTS = {'M100', 'M106', 'N14', 'N25', 'N26'}  # hanya uji balapan (python, dua sesi) yang dapat membunuhnya


def run_mutations(c, a):
    only = set(a.only.split(',')) if a.only else None
    base = cand_text(); c.clone(nm('mtpl')); c.clone(nm('ctrl')); c.apply(nm('ctrl'), base)
    ok, passes, fails, why = c.suite(nm('ctrl'))
    check('KONTROL (tanpa mutasi) 0 gagal, %d lulus' % len(passes), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok, p2, fails, why = c.suite(nm('ctrl'), E2E.read_text())
    check('KONTROL e2e 0 gagal, %d lulus' % len(p2), ok and len(p2) >= MIN_E2E, why or '; '.join(fails[:3]))
    rc_ = race_core(c, base)
    check('KONTROL balapan (tanpa mutasi): %d dari %d lulus' % (sum(1 for x in rc_ if x[1]), len(rc_)), all(x[1] for x in rc_), '; '.join(x[0] for x in rc_ if not x[1]))
    killed, survived, detail, crash = 0, [], [], []
    for name, old, new, count in M:
        if only and name.split()[0] not in only: continue
        if isinstance(old, list):   # mutan GABUNGAN: beberapa penggantian sekaligus (dua pelindung berlapis harus dilepas bersama agar ada yang terlihat)
            bad = [o for o, n_, k in old if base.count(o) != k]
            if bad:
                check('%s: jangkar gabungan tidak cocok (%d)' % (name, len(bad)), False); survived.append(name); continue
            text = base
            for o, n_, k in old: text = text.replace(o, n_)
        else:
            if base.count(old) != count:
                check('%s: jangkar muncul %d kali (seharusnya %d)' % (name, base.count(old), count), False); survived.append(name); continue
            text = base.replace(old, new)
        if name.split()[0] in RACE_MUTANTS:
            bad = [(n, d) for n, ok, d in race_core(c, text) if not ok]
            if bad: killed += 1; detail.append((name, 'balapan: ' + bad[0][0][:60])); print('KILLED', name, '| balapan:', bad[0][0][:80], flush=True)
            else: survived.append(name); print('SURVIVED', name, flush=True)
            continue
        c.clone(nm('mv'))
        how = None
        try:
            c.apply(nm('mv'), text)
        except RuntimeError as e:
            how = 'gagal terpasang (pemeriksaan pasang): ' + str(e)[:90].replace('\n', ' ')
        if how is None:
            ok, passes, fails, why = c.suite(nm('mv'), failfast(SUITE.read_text()))
            if not ok: how = 'suite: %s' % why[:110].replace('\n', ' ')
            else:
                ok, passes, fails, why = c.suite(nm('mv'), failfast(E2E.read_text()))
                if not ok: how = 'e2e: %s' % why[:110].replace('\n', ' ')
            if how and 'FAILFAST' not in how:
                if re.search(r'violates (check|unique|not-null|foreign key) constraint|ERR:2[0-9]{4}:|LG_[A-Z_]+', how):
                    how = 'DIBUNUH OLEH GALAT PRODUK (batasan DB / penjaga terlihat pemanggil, bukan galat harness): ' + how   # mutan membuat produk melempar galat di jalur uji
                else:
                    crash.append(name); how = 'CRASH (bukan bukti, galat harness): ' + how
                    print('CRASH', name, '|', how, flush=True)
        if how:
            killed += 1; detail.append((name, how)); print('KILLED', name, '|', how, flush=True)
        else:
            survived.append(name); print('SURVIVED', name, flush=True)
    nyata = [n for n in survived if n.split()[0] not in EQUIVALENT]
    for n in survived:
        if n.split()[0] in EQUIVALENT: print('SETARA', n, '|', EQUIVALENT[n.split()[0]], flush=True)
    inst = [n for n in crash if n.split()[0] in INSTALL_ONLY]
    nyata_crash = [n for n in crash if n.split()[0] not in INSTALL_ONLY]
    check('MUTAN: %d dibunuh dari %d, selamat nyata: %s, setara (dibuktikan): %s, kill hanya karena galat harness (bukan bukti): %s' % (killed, killed + len(survived), nyata, [n.split()[0] for n in survived if n.split()[0] in EQUIVALENT], nyata_crash), not nyata and not nyata_crash and killed >= 25, '')
    return detail, survived


# ------------------------------------------------------------------------------------------------ race (M-4, putaran 3)
RACE_EXTRA = r"""
create table public.rv_race(k text primary key, v uuid);
do $S$
declare c int := 601; d uuid; u text := 'fc100000-0000-4000-8000-000000000002'; sh uuid := 'fc600000-0000-4000-8000-000000000003';
begin
  perform pg_temp.cust(c); perform pg_temp.g5(c);
  perform pg_temp.as_(u);
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(c), 'race-1', 60000, 60000, 0, 0, 0, 'Tunai', 0, 0, 0, 0, u::uuid, sh, '[]'::jsonb, 'k:race-1', repeat('b', 64)) returning id into d;
  insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount) values (d, 'fc400000-0000-4000-8000-000000000001', 'baris', 1, 60000, 'jasa', 1, 0, 60000);
  insert into public.rv_race values ('sale', d), ('cust', pg_temp.cid(c));
  perform pg_temp.pp(2, c, 6, 'race-k6', 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), true);   -- dokumen klinik Lunas yang belum tercatat di buku besar
  perform pg_temp.cust(602); perform pg_temp.g5(602);
  -- struk petshop gratis untuk pemilik 602 (dipakai RACE-D: klinik vs petshop bersamaan; dua kunci berbeda: billing_lock klinik vs baris pelanggan petshop)
  perform pg_temp.as_(u);
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(602), 'race-2', 60000, 60000, 0, 0, 0, 'Tunai', 0, 0, 0, 0, u::uuid, sh, '[]'::jsonb, 'k:race-2', repeat('c', 64)) returning id into d;
  insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount) values (d, 'fc400000-0000-4000-8000-000000000001', 'baris', 1, 60000, 'jasa', 1, 0, 60000);
  insert into public.rv_race values ('sale2', d), ('cust2', pg_temp.cid(602));
  -- 603: struk petshop BIASA (tanpa diskon) untuk RACE-E; 604: struk petshop GRATIS untuk RACE-F (keduanya 5 stempel klinik lunas, belum tercatat)
  perform pg_temp.cust(603); perform pg_temp.g5(603); perform pg_temp.cust(604); perform pg_temp.g5(604);
  perform pg_temp.as_(u);
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(603), 'race-3', 60000, 0, 0, 0, 60000, 'Tunai', 60000, 0, 0, 0, u::uuid, sh, jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', 60000)), 'k:race-3', repeat('d', 64)) returning id into d;
  insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount) values (d, 'fc400000-0000-4000-8000-000000000001', 'baris', 1, 60000, 'jasa', 1, 0, 0);
  insert into public.rv_race values ('sale3', d), ('cust3', pg_temp.cid(603));
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(604), 'race-4', 60000, 60000, 0, 0, 0, 'Tunai', 0, 0, 0, 0, u::uuid, sh, '[]'::jsonb, 'k:race-4', repeat('e', 64)) returning id into d;
  insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount) values (d, 'fc400000-0000-4000-8000-000000000001', 'baris', 1, 60000, 'jasa', 1, 0, 60000);
  insert into public.rv_race values ('sale4', d), ('cust4', pg_temp.cid(604));
end $S$;
"""
CLAIMS = ("select set_config('request.jwt.claim.sub','fc100000-0000-4000-8000-000000000002',true), set_config('request.jwt.claims','{\"sub\":\"fc100000-0000-4000-8000-000000000002\",\"role\":\"authenticated\"}',true), set_config('request.jwt.claim.role','authenticated',true);")


def _popen(c, db, sql):
    env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': db, 'PGTZ': 'Asia/Jakarta'}
    return subprocess.Popen(c.as_user + [c.psql, '-X', '-qAt', '-h', str(c.root), '-U', 'postgres'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)


def _two(c, db, first, second, gap=1.0):
    p1 = _popen(c, db, first); p1.stdin.write(first); p1.stdin.close(); time.sleep(gap)
    p2 = _popen(c, db, second); p2.stdin.write(second); p2.stdin.close()
    o1 = p1.communicate()[0] if p1.stdout else ''; o2 = p2.communicate()[0] if p2.stdout else ''
    return o1, o2


def _post_free(c_idx, k, key):
    return ("select clinic_post_invoice('fd570000-0000-4000-8000-%012d'::uuid, '%s', jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', 60000, 'tax', 0, 'total', 0, 'dp_amount', 0, 'dp_date', null, 'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-000000000002', 'voucher_code', null, 'salesperson_id', null),"
            " jsonb_build_array(jsonb_build_object('description','G1','qty',1,'price',60000,'kind','jasa','item_id','fc400000-0000-4000-8000-000000000001','unit','jasa','discount_percent',0,'promo_discount',60000)))::text;" % (c_idx * 100 + k, key))


def race_core(c, text):
    """Kembalikan daftar (nama, ok, detail) untuk teks migrasi 'text' (kandidat atau mutan)."""
    out_l = []
    e2e = E2E.read_text()
    prefix = e2e[:e2e.index('do $e1$')].replace('begin;\n', '', 1)
    c.clone(nm('rtpl'))
    try: c.apply(nm('rtpl'), text)
    except RuntimeError as ex: return [('RACE persiapan (gagal terpasang)', False, str(ex)[:200])]
    rc, out, err = c.raw(prefix + RACE_EXTRA, nm('rtpl'))
    out_l.append(('RACE persiapan data (klaster, kandidat, fixture committed)', rc == 0, (err or out)[-300:]))
    if rc: return out_l
    sale = c.raw("select v from public.rv_race where k='sale'", nm('rtpl'))[1].strip(); cust = c.raw("select v from public.rv_race where k='cust'", nm('rtpl'))[1].strip()
    P = ("begin;\n" + CLAIMS + "\nselect 'P customers lock', points from public.customers where id='%s' for update;\nselect 'P sleep', pg_sleep(3);\nset local role authenticated;\nselect 'P finalize', (public.finalize_pos_sale('%s'))::text;\ncommit;\n" % (cust, sale))
    S = ("begin;\n" + CLAIMS + "\nselect 'S status', public.loyalti_grooming_status('%s')->>'stempel';\ncommit;\n" % cust)
    c.clone(nm('rs1'), nm('rtpl')); o1, o2 = _two(c, nm('rs1'), P, S, 1.0)
    out_l.append(('RACE-A petshop (kunci pelanggan) lalu sinkron: TANPA deadlock', 'deadlock' not in (o1 + o2).lower() and 'P finalize' in o1 and 'S status' in o2, (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    S2 = ("begin;\n" + CLAIMS + "\nselect 'S status', public.loyalti_grooming_status('%s')->>'stempel';\nselect 'S sleep', pg_sleep(3);\ncommit;\n" % cust)
    P2 = ("begin;\n" + CLAIMS + "\nselect 'P customers lock', points from public.customers where id='%s' for update;\nset local role authenticated;\nselect 'P finalize', (public.finalize_pos_sale('%s'))::text;\ncommit;\n" % (cust, sale))
    c.clone(nm('rs2'), nm('rtpl')); o1, o2 = _two(c, nm('rs2'), S2, P2, 1.0)
    out_l.append(('RACE-B sinkron (kunci loyalti) lalu petshop: TANPA deadlock', 'deadlock' not in (o1 + o2).lower() and 'S status' in o1 and 'P finalize' in o2, (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    FA = "begin;\n" + CLAIMS + "\n" + _post_free(602, 6, 'race-fa') + "\nselect 'A hold', pg_sleep(3);\ncommit;\n"
    FB = "begin;\n" + CLAIMS + "\n" + _post_free(602, 7, 'race-fb') + "\ncommit;\n"
    c.clone(nm('rs3'), nm('rtpl')); o1, o2 = _two(c, nm('rs3'), FA, FB, 1.0)
    n = c.raw("select count(*) from public.invoices where discount = 60000 and visit_id in (select id from public.visits where customer_id = 'fd550000-0000-4000-8000-000000000602')", nm('rs3'))[1].strip()
    out_l.append(('RACE-C dua kasir klinik gratis bersamaan untuk pemilik yang sama: yang kedua DITOLAK, tepat 1 invoice gratis (%s)' % n, n == '1' and 'Diskon melebihi' in o2 and 'deadlock' not in (o1 + o2).lower(), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (D) KLINIK vs PETSHOP bersamaan untuk pemilik yang sama (kunci beda: billing_lock klinik vs baris pelanggan petshop; hanya kunci advisory per pemilik di lg_sinkron yang menyatukan)
    sale2 = c.raw("select v from public.rv_race where k='sale2'", nm('rtpl'))[1].strip()
    FA = "begin;\n" + CLAIMS + "\n" + _post_free(602, 6, 'race-fd') + "\nselect 'A hold', pg_sleep(3);\ncommit;\n"
    FP = "begin;\n" + CLAIMS + "\nset local role authenticated;\nselect 'P finalize', (public.finalize_pos_sale('%s'))::text;\ncommit;\n" % sale2
    c.clone(nm('rs4'), nm('rtpl')); o1, o2 = _two(c, nm('rs4'), FA, FP, 1.0)
    nk = c.raw("select count(*) from public.invoices where discount = 60000 and visit_id in (select id from public.visits where customer_id = 'fd550000-0000-4000-8000-000000000602')", nm('rs4'))[1].strip()
    npet = c.raw("select count(*) from public.sales where id = '%s' and payments_finalized_at is not null" % sale2, nm('rs4'))[1].strip()
    out_l.append(('RACE-D klinik gratis lalu petshop gratis BERSAMAAN untuk pemilik yang sama: total tepat 1 gratis (klinik=%s, petshop=%s)' % (nk, npet), int(nk) + int(npet) == 1 and 'deadlock' not in (o1 + o2).lower(), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (E) petshop BIASA memegang baris pelanggan lalu komit (kunci loyalti diminta SAAT KOMIT) vs klinik gratis yang mengambil kunci loyalti di tengah transaksi (pemilik 603)
    sale3 = c.raw("select v from public.rv_race where k='sale3'", nm('rtpl'))[1].strip()
    PE = "begin;\n" + CLAIMS + "\nset local role authenticated;\nselect 'P finalize', (public.finalize_pos_sale('%s'))::text;\nselect 'P hold', pg_sleep(3);\ncommit;\n" % sale3
    CE = "begin;\n" + CLAIMS + "\n" + _post_free(603, 6, 'race-fe') + "\ncommit;\n"
    c.clone(nm('rs5'), nm('rtpl')); o1, o2 = _two(c, nm('rs5'), PE, CE, 1.0)
    nk = c.raw("select count(*) from public.invoices where discount = 60000 and visit_id in (select id from public.visits where customer_id = 'fd550000-0000-4000-8000-000000000603')", nm('rs5'))[1].strip()
    ev = c.raw("select count(*) filter (where jenis='gratis') || '/' || count(*) filter (where alasan='gratis_tidak_sah') from public.loyalti_grooming_event where customer_id = 'fd550000-0000-4000-8000-000000000603'", nm('rs5'))[1].strip()
    out_l.append(('RACE-E petshop biasa (komit meminta kunci loyalti) vs klinik gratis bersamaan: TANPA deadlock, klinik gratis=%s, buku besar gratis/tidak_sah=%s' % (nk, ev), 'deadlock' not in (o1 + o2).lower() and nk == '1' and ev == '1/0', (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (F) klinik BIASA lalu petshop gratis (pemilik 604): klinik menahan kunci billing, petshop mengambil kunci loyalti di guard
    sale4 = c.raw("select v from public.rv_race where k='sale4'", nm('rtpl'))[1].strip()
    def _post_reg(c_idx, k, key):
        return ("select clinic_post_invoice('fd570000-0000-4000-8000-%012d'::uuid, '%s', jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', 0, 'tax', 0, 'total', 60000, 'dp_amount', 0, 'dp_date', null, 'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-000000000002', 'voucher_code', null, 'salesperson_id', null),"
                " jsonb_build_array(jsonb_build_object('description','G1','qty',1,'price',60000,'kind','jasa','item_id','fc400000-0000-4000-8000-000000000001','unit','jasa','discount_percent',0)))::text;" % (c_idx * 100 + k, key))
    QA = "begin;\n" + CLAIMS + "\n" + _post_reg(604, 6, 'race-fr') + "\nselect 'A hold', pg_sleep(3);\ncommit;\n"
    QP = "begin;\n" + CLAIMS + "\nset local role authenticated;\nselect 'P finalize', (public.finalize_pos_sale('%s'))::text;\ncommit;\n" % sale4
    c.clone(nm('rs6'), nm('rtpl')); o1, o2 = _two(c, nm('rs6'), QA, QP, 1.0)
    npet = c.raw("select count(*) from public.sales where id = '%s' and payments_finalized_at is not null" % sale4, nm('rs6'))[1].strip()
    ev = c.raw("select count(*) filter (where jenis='gratis') || '/' || count(*) filter (where alasan='gratis_tidak_sah') || '/' || count(*) filter (where jenis='stempel') from public.loyalti_grooming_event where customer_id = 'fd550000-0000-4000-8000-000000000604'", nm('rs6'))[1].strip()
    out_l.append(('RACE-F klinik biasa (komit) lalu petshop gratis bersamaan: TANPA deadlock, petshop gratis final=%s, gratis/tidak_sah/stempel=%s (6 stempel + 1 gratis memakai 5)' % (npet, ev), 'deadlock' not in (o1 + o2).lower() and npet == '1' and ev.startswith('1/0/'), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    return out_l


def run_race(c, a):
    """M-4 (review 3): (A,B) kunci terbalik petshop (baris pelanggan FOR UPDATE -> kunci loyalti) vs sinkron (kunci loyalti -> tulis event) pada KEDUA urutan: tanpa deadlock;
       (C) dua kasir klinik membayar gratis untuk pemilik yang sama bersamaan: yang kedua menunggu lalu ditolak, tepat satu invoice gratis."""
    for name, ok, detail in race_core(c, cand_text()): check(name, ok, detail)


# ------------------------------------------------------------------------------------------------ attacks (review 4): waktu nyata + transaksi terpisah
REVIEW4 = ROOT / 'supabase/tests/review4'
OLD_HEAD = 'e4f6e3bd87a803662816b4e482c09a6f4277b3a1'   # kepala PR sebelum putaran 4 (review ke-3 menyatakan TIDAK AMAN)


def attack_core(c, text):
    """Jalankan tiap skrip serangan review ke-3 (X1b waktu nyata, X2, X2b, X3) pada klon dari teks migrasi 'text'. Kembalikan [(nama, lulus, rincian)]: lulus = tidak ada FAIL dan ada baris ringkasan Z."""
    e2e = E2E.read_text()
    prefix = e2e[:e2e.index('do $e1$')].replace('nilai_min_stempel = 1,', 'nilai_min_stempel = 10000,', 1)
    out = []
    c.clone(nm('atpl'))
    try: c.apply(nm('atpl'), text)
    except RuntimeError as ex: return [('ATTACK persiapan (gagal terpasang)', False, str(ex)[:200])]
    for f in sorted(REVIEW4.glob('*.sql')):
        db = nm('atk')
        c.clone(db, nm('atpl'))
        rc, o, err = c.raw(prefix + f.read_text(), db)
        lines = [l for l in o.splitlines() if l.startswith(('PASS\t', 'FAIL\t'))]
        fails = [l for l in lines if l.startswith('FAIL')]
        z = [l for l in lines if '-Z' in l.split('\t')[1]]
        out.append(('ATTACK %s: %d lulus, %d gagal, ringkasan %s' % (f.name, len(lines) - len(fails), len(fails), 'ada' if z else 'TIDAK ADA'), rc == 0 and not fails and bool(z), ('; '.join(x[:160] for x in fails[:2]) or (err or '')[-200:])))
    return out


def run_attacks(c, a):
    for name, ok, detail in attack_core(c, cand_text()): check(name, ok, detail)


def run_red4(c, a):
    """RED: pada migrasi LAMA (kepala review ke-3) setiap skrip serangan GAGAL (ada FAIL pada ringkasan)."""
    old = subprocess.run(['git', '-C', str(ROOT), 'show', '%s:supabase/migrations/%s' % (OLD_HEAD, CAND)], capture_output=True, text=True, check=True).stdout
    for name, ok, detail in attack_core(c, old):
        check('RED(lama) ' + name.split(':')[0] + ': serangan BERHASIL pada migrasi lama (ada FAIL): ' + ('ya' if not ok else 'TIDAK (seharusnya gagal)'), not ok, detail)


def run_flagoff(c, a):
    """Flag/sakelar MATI = perilaku lama persis: matriks posting (K*, E*, ... pada klinik/diskon) dijalankan pada rantai TANPA kandidat (basis) dan pada kandidat dalam 4 keadaan
    (bawaan; flag hidup + sakelar mati; flag + sakelar hidup tetapi daftar kosong; flag mati + sakelar hidup + daftar penuh). Keluaran (setelah menormalkan uuid/stempel waktu) harus IDENTIK dengan basis."""
    norm = lambda t: re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}', '', re.sub(r'psql:[^ ]*:[0-9]+: ', '', t))
    c.clone('fo_base')
    rc, base, err = c.raw(FLAGOFF.read_text(), 'fo_base')
    base = norm(base); ncase = len([l for l in base.splitlines() if l.startswith(('PASS', 'FAIL'))])
    check('FLAGOFF matriks basis (tanpa kandidat) berjalan: %d kasus' % ncase, rc == 0 and ncase >= 15, (err or '')[-200:])
    variants = {
        'bawaan (flag mati, sakelar mati)': '',
        'flag hidup, sakelar mati': "update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';",
        'flag + sakelar hidup, daftar item kosong': "update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming'; update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1000;",
        'flag mati, sakelar hidup, daftar item penuh': "update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1000, item_hitung = (select array_agg(id) from public.items), item_gratis = (select array_agg(id) from public.items);",
    }
    for nama, pre in variants.items():
        c.clone('fo_v'); c.apply('fo_v', cand_text())
        if pre: c.raw(pre, 'fo_v')
        rc, out, err = c.raw(FLAGOFF.read_text(), 'fo_v')
        o = norm(out); same = o == base
        diff = '' if same else '; '.join(x for x, y in zip(o.splitlines(), base.splitlines()) if x != y)[:240]
        check('FLAGOFF kandidat [%s]: keluaran %d kasus IDENTIK dengan basis' % (nama, ncase), rc == 0 and same, diff or (err or '')[-200:])


def run_serve(a):
    """Dev: bangun rantai TANPA kandidat sekali, tahan kunci berat hanya saat membangun, biarkan klaster hidup sampai berkas stop muncul."""
    fixture, NativePostgres, Hook, tracked = build_chain()
    stop = SCRATCH / 'lg_stop'; stop.unlink(missing_ok=True)
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    with NativePostgres(a.pg_bin) as db:
        tmp = Path(tempfile.mkdtemp(prefix='lgchain.', dir=str(SCRATCH)))
        (tmp / 'supabase/migrations').mkdir(parents=True)
        for f in tracked:
            if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
        fixture.ROOT = tmp
        fixture.DisposablePostgres.bootstrap(Hook(db))
        db.sql(PRELUDE)
        fcntl.flock(lock, fcntl.LOCK_UN)
        (SCRATCH / 'lg_root.txt').write_text(str(db.root))
        print('READY', db.root, flush=True)
        while not stop.exists(): time.sleep(2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--mutations', action='store_true')
    ap.add_argument('--digest', action='store_true'); ap.add_argument('--race', action='store_true'); ap.add_argument('--attacks', action='store_true'); ap.add_argument('--red4', action='store_true'); ap.add_argument('--flagoff', action='store_true'); ap.add_argument('--cand-file'); ap.add_argument('--tag', default=''); ap.add_argument('--only'); ap.add_argument('--attach', action='store_true'); ap.add_argument('--serve', action='store_true')
    a = ap.parse_args()
    if a.cand_file: CAND_OVERRIDE.append(a.cand_file)
    TAG[0] = a.tag
    if a.serve: return run_serve(a)
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
        elif a.race: run_race(c, a)
        elif a.attacks: run_attacks(c, a)
        elif a.red4: run_red4(c, a)
        elif a.flagoff: run_flagoff(c, a)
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
