#!/usr/bin/env python3
"""SO-FORCE-REVERSAL (migrasi *_so_force_reversal.sql): reverse_opname_line_force membalik baris SO tertahan per baris, termasuk barang yang sudah terjual/dipakai/dipindah
dan baris yang membuat stok minus. Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-force-reversal-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --concurrency | --neighbours]
  (default)      chain + candidate: SQL suite supabase/tests/so_force_reversal.sql, catalog identity (no existing function/trigger/policy/column/constraint/index/ACL changes;
                 exactly 5 new functions + 1 new table), ACL, second application fails closed, source drift guard, Admin Online fence, ROLLBACK.sql (also with audit rows present).
  --baseline     chain WITHOUT the candidate: the suite must fail at the first call of the missing function (RED).
  --mutations    every mutant of the candidate (clone per mutant) must be killed by the suite or by the concurrency checks (>= 30 required).
  --concurrency  independent sessions with real locks (double click, force vs sale both ways, ACC made stale by a sale, newest-first ordering under lock).
  --neighbours   existing SQL suites that call the correction/opname functions, with and without the candidate.
Env SF_ATTACH=<cluster root> runs against an already running dev cluster that holds tpl_base (development only); SF_CAND_DIR overrides where the candidate lives.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`."""
from pathlib import Path
import argparse, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
CAND_DIR = Path(os.environ['SF_CAND_DIR']) if os.environ.get('SF_CAND_DIR') else MIGRATIONS
CANDFILE = sorted(CAND_DIR.glob('*_so_force_reversal.sql'))[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_force_reversal.sql'
MIN_SUITE = 210
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS, Sess, waiting, sleeping, q1 = bp.NativePostgres, bp.RESULTS, bp.Sess, bp.waiting, bp.sleeping, bp.q1

# Hosted Supabase gives every new public function/table EXECUTE/ALL to anon, authenticated and service_role by default privileges; the bare native chain does not.
PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;\n"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;\n")
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
DATA_FIX = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]
SKIPPED = []
NEWFN = ['opname_force_doc_sha(uuid,jsonb)', 'opname_force_eff_diff(uuid,uuid)', 'opname_force_guard_audit()', 'opname_force_run(uuid,jsonb,text,text,boolean)', 'reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)']
NEWTABLE = 'opname_force_reversal_lines'


class Hook:
    def __init__(self, db): self.db = db

    def sql(self, source):
        if source.startswith('begin;\n-- Kategori pengeluaran rinci'): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError as e:
                SKIPPED.append(str(e)[:80]); return ''
        return self.db.sql(source)


class Attached:
    """Development only: an already running cluster (SF_ATTACH) that holds tpl_base."""
    def __init__(self, root):
        self.root = Path(root); self.as_user = []
        self.psql = '/opt/data/kamo-pg-harness/bin/psql'

    def __enter__(self): return self

    def __exit__(self, *_): pass

    def sql(self, source):
        r = subprocess.run([self.psql, '-X', '-qAt', '-h', str(self.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=source, text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
        if r.returncode: raise RuntimeError(r.stderr + r.stdout)
        return r.stdout.strip()


def build_chain(db, exclude=()):
    tmp = Path(tempfile.mkdtemp(prefix='sfchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name != CAND and f.name not in exclude:
                (tmp / 'supabase/migrations' / f.name).symlink_to(f)
        old = bp.fixture.ROOT
        bp.fixture.ROOT = tmp
        try:
            bp.fixture.DisposablePostgres.bootstrap(Hook(db))
        finally:
            bp.fixture.ROOT = old
    finally:
        for f in (tmp / 'supabase/migrations').glob('*'): f.unlink()
        (tmp / 'supabase/migrations').rmdir()
        for f in (tmp / 'supabase/tests/fixtures').glob('*'): f.unlink()
        (tmp / 'supabase/tests/fixtures').rmdir(); (tmp / 'supabase/tests').rmdir(); (tmp / 'supabase').rmdir(); tmp.rmdir()


def fresh(db):
    if os.environ.get('SF_ATTACH'):
        os.environ.pop('PGDATABASE', None); return
    build_chain(db)
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()


def apply_cand(db, name, text=None):
    apply(db, name, PRELUDE + (text if text is not None else cand_text()), later=False)


FN_DIGEST = ("select p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||p.prosecdef::text||'|'||coalesce(p.proconfig::text,'')||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'')"
             " from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','clinic_private','role_settings_private','admin_online_private') and p.prokind in ('f','p')")
# every non-function catalog object, excluding the one new table: triggers, policies, columns, constraints, indexes, table ACL/RLS, sequences, views
CAT_DIGEST = {
    'triggers': "select md5(coalesce(string_agg(c.relname||'.'||t.tgname||'|'||pg_get_triggerdef(t.oid),E'\\n' order by c.relname,t.tgname),'')) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and c.relname<>'%s'" % NEWTABLE,
    'policies': "select md5(coalesce(string_agg(schemaname||'.'||tablename||'.'||policyname||'|'||cmd||'|'||roles::text||'|'||coalesce(qual,'')||'|'||coalesce(with_check,''),E'\\n' order by schemaname,tablename,policyname),'')) from pg_policies where tablename<>'%s'" % NEWTABLE,
    'columns': "select md5(coalesce(string_agg(table_schema||'.'||table_name||'.'||column_name||'|'||data_type||'|'||coalesce(column_default,'')||'|'||is_nullable,E'\\n' order by table_schema,table_name,ordinal_position),'')) from information_schema.columns where table_schema in ('public','clinic_private','admin_online_private','role_settings_private') and table_name<>'%s'" % NEWTABLE,
    'constraints': "select md5(coalesce(string_agg(conrelid::regclass::text||'.'||conname||'|'||pg_get_constraintdef(oid),E'\\n' order by conrelid::regclass::text,conname),'')) from pg_constraint where connamespace in ('public'::regnamespace) and conrelid::regclass::text<>'%s' and conrelid::regclass::text<>'public.%s'" % (NEWTABLE, NEWTABLE),
    'indexes': "select md5(coalesce(string_agg(schemaname||'.'||tablename||'.'||indexname||'|'||indexdef,E'\\n' order by schemaname,tablename,indexname),'')) from pg_indexes where schemaname in ('public','clinic_private') and tablename<>'%s'" % NEWTABLE,
    'table_acl_rls': "select md5(coalesce(string_agg(c.oid::regclass::text||'|'||c.relrowsecurity::text||'|'||c.relforcerowsecurity::text||'|'||coalesce(c.relacl::text,''),E'\\n' order by c.oid::regclass::text),'')) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','v','m','S') and n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and c.relname<>'%s'" % NEWTABLE,
    'coa_and_settings': "select md5((select coalesce(string_agg(code||'|'||is_active::text,',' order by code),'') from coa_accounts)||(select coalesce(string_agg(to_jsonb(s)::text,',' ),'') from inventory_costing_settings s)||(select coalesce(string_agg(to_jsonb(a)::text,','),'') from accounting_locks a))",
}


def fn_digests(db, dbname):
    rc, out, err = raw(db, FN_DIGEST, dbname)
    assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def cat_digests(db, dbname):
    d = {}
    for k, sql in CAT_DIGEST.items():
        rc, out, err = raw(db, sql, dbname)
        assert rc == 0, (k, err[-300:])
        d[k] = out.strip()
    return d


def norm(k): return k[7:] if k.startswith('public.') else k


# ------------------------------------------------------------------ green
def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in fn_digests(db, 'before').items()}; cb = cat_digests(db, 'before')
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in fn_digests(db, 'cand').items()}; ca = cat_digests(db, 'cand')
    changed = sorted(k for k in before if k in after and before[k] != after[k])
    new = sorted(k for k in after if k not in before)
    gone = sorted(k for k in before if k not in after)
    check('IDENTITY no existing function changed (definition md5, SECURITY DEFINER, search_path, owner, ACL), none removed (%d functions compared)' % len(before), not changed and not gone, (changed[:5], gone[:5]))
    check('IDENTITY exactly 5 new functions: %s' % ', '.join(n.split('(')[0] for n in NEWFN), new == sorted(NEWFN), new)
    for k in cb:
        check('IDENTITY catalog %s unchanged by the migration (everything except the new table)' % k, cb[k] == ca[k], (cb[k], ca[k]))
    rc, out, err = raw(db, "select to_regclass('public.%s') is not null, (select relrowsecurity from pg_class where oid='public.%s'::regclass), (select count(*) from pg_policies where tablename='%s' and permissive<>'RESTRICTIVE'), (select count(*) from %s), (select count(*) from pg_policies where tablename='%s' and policyname='admin_online_fence_r')" % (NEWTABLE, NEWTABLE, NEWTABLE, NEWTABLE, NEWTABLE), 'cand')
    check('the one new table exists, RLS enabled, no permissive policy (only the restrictive Admin Online fence), empty (%s)' % out.strip(), out.strip() == 't|t|0|0|1', out)
    rc, out, err = raw(db, "select has_table_privilege('anon','public.%s','select')::text||has_table_privilege('authenticated','public.%s','select')::text||has_table_privilege('service_role','public.%s','insert')::text" % (NEWTABLE, NEWTABLE, NEWTABLE), 'cand')
    check('no table privilege for anon/authenticated/service_role on the audit table', out.strip() == 'falsefalsefalse', out)
    rc, out, err = raw(db, "select admin_online_private.fence_all()||'/'||admin_online_private.guard_all()", 'cand')
    after_fence = {norm(k): v for k, v in fn_digests(db, 'cand').items()}
    check('ADMIN_ONLINE fence: fence_all()/guard_all() on top of the candidate change nothing: %s' % out.strip(), rc == 0 and out.strip() == '0/0' and all(after_fence[k] == after[k] for k in NEWFN), (rc, out, err[-200:]))
    rc, out, err = raw(db, "select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('reverse_opname_line_force','opname_force_run','opname_force_eff_diff') and p.prosecdef and p.proconfig::text like '%search_path=%'", 'cand')
    check('the three functions that touch data are SECURITY DEFINER with a fixed (empty) search_path', rc == 0 and out.strip() == '3', out)
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed' % (SUITE, len(passes)), ok and len(passes) >= MIN_SUITE, why or 'passes=%d' % len(passes))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError:
        twice = True
    check('second application of the migration fails closed (objects already exist)', twice)
    rc, out, err = raw(db, "select (select count(*) from public.stock_document_corrections)||'/'||(select count(*) from public.stock_document_correction_requests)||'/'||(select count(*) from public.opname_force_reversal_lines)", 'cand')
    check('migration touches no data (correction trail and audit empty)', rc == 0 and out.strip() == '0/0/0', out)
    for fn, mutate in (('stock_correction_source', "create or replace function public.stock_correction_source(p_kind text,p_id uuid) returns jsonb language sql security definer set search_path='' as $$select null::jsonb$$;"),
                       ('stock_correction_access', "create or replace function public.stock_correction_access(p_warehouse uuid) returns void language sql security definer set search_path='' as $$select 1$$;")):
        clone(db, 'drift')
        rc0, o0, e0 = raw(db, mutate, 'drift')
        try:
            apply_cand(db, 'drift'); drift_ok = False
        except RuntimeError as e:
            drift_ok = 'SO_FORCE_SOURCE_CHANGED' in str(e)
        check('source guard: migration against a drifted %s is refused (SO_FORCE_SOURCE_CHANGED)' % fn, rc0 == 0 and drift_ok)
    rc, out, err = raw(db, "select to_regprocedure('public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)') is null and to_regclass('public.%s') is null" % NEWTABLE, 'drift')
    check('refused migration leaves nothing behind (no function, no table)', out.strip() == 't', out)
    # ROLLBACK.sql: removes everything (empty audit) and restores the digests; keeps the audit table when it already holds rows
    rb = Path(os.environ.get('SF_ROLLBACK') or (ROOT / 'docs/evidence/2026-12-04-so-force-reversal/ROLLBACK.sql'))
    clone(db, 'rb'); apply_cand(db, 'rb')
    try:
        apply(db, 'rb', rb.read_text(), later=False); rb_ok = True; rb_err = ''
    except RuntimeError as e:
        rb_ok = False; rb_err = str(e)[-300:]
    d_rb = {norm(k): v for k, v in fn_digests(db, 'rb').items()}; c_rb = cat_digests(db, 'rb')
    rc, out, err = raw(db, "select to_regclass('public.%s') is null and to_regprocedure('public.opname_force_guard_audit()') is null" % NEWTABLE, 'rb')
    check('ROLLBACK.sql (empty audit): runs, drops the 5 functions and the table, every other function and catalog object byte-identical to the chain without the candidate', rb_ok and d_rb == before and c_rb == cb and out.strip() == 't', (rb_err, d_rb == before, c_rb == cb, out))
    try:
        apply(db, 'rb', rb.read_text(), later=False); again = True
    except RuntimeError:
        again = False
    check('ROLLBACK.sql is idempotent (second run succeeds)', again)
    clone(db, 'rb2'); apply_cand(db, 'rb2')
    rc, out, err = raw(db, "set session_replication_role=replica; insert into public.opname_force_reversal_lines(correction_id,result_id,warehouse_id,branch_id,item_id,cls,selisih,stock_before,stock_after,neg_qty,value_old,value_moved,value_layers,value_negative,value_residual,takes,acc_sha,reason,actor_id) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'a',1,0,0,0,0,0,0,0,0,'[]',repeat('a',64),'x',gen_random_uuid())", 'rb2')
    try:
        apply(db, 'rb2', rb.read_text(), later=False); rb2_ok = True
    except RuntimeError:
        rb2_ok = False
    rc, out, err = raw(db, "select to_regclass('public.%s') is not null and to_regprocedure('public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)') is null and (select count(*) from public.%s)=1" % (NEWTABLE, NEWTABLE), 'rb2')
    check('ROLLBACK.sql with audit rows present: functions dropped, audit table and its rows KEPT', rb2_ok and out.strip() == 't', out)


# ------------------------------------------------------------------ baseline
def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    ok, passes, why = run_suite(db, 'red', SUITE)
    check('RED: suite fails at the baseline (%d assertions passed before the first failure)' % len(passes), not ok and len(passes) <= 25, why)
    check('RED: the failure is the missing function itself (first call of the plan/force API)', 'does not exist' in why and ('opname_force' in why or 'reverse_opname_line_force' in why), why)
    rc, out, err = raw(db, "select to_regprocedure('public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)') is null and to_regclass('public.%s') is null" % NEWTABLE, 'red')
    check('RED: baseline has no reverse_opname_line_force and no audit table', out.strip() == 't', out)




# ------------------------------------------------------------------ concurrency
OWNER = '5f100000-0000-4000-8000-000000000001'
OWN_SESS = "set role authenticated; select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);" % OWNER
CONC_DOCS = r"""
create table sf_conc(label text primary key,rid uuid,ref text,item uuid,acc jsonb,sha text,wh uuid);grant all on sf_conc to public;
create function pg_temp.reg(label text,code text,codes text[] default null,acc jsonb default null) returns void language plpgsql as $$
declare a jsonb;begin
 a:=coalesce(acc,pg_temp.accof(pg_temp.plan(label,codes)));
 insert into sf_conc values(label,pg_temp.rid(label),pg_temp.ref(label),pg_temp.iid(code),a,public.opname_force_doc_sha(pg_temp.rid(label),a),pg_temp.wa());end$$;
select pg_temp.doc('c1','[{"c":"x","layers":[[10,100,6]],"count":15}]');select pg_temp.reg('c1','c1.x');
select pg_temp.doc('c2','[{"c":"x","layers":[[10,100,6]],"count":15}]');select pg_temp.reg('c2','c2.x');
select pg_temp.doc('c3','[{"c":"x","layers":[[10,100,6]],"count":15}]');select pg_temp.reg('c3','c3.x');
select pg_temp.doc('c4','[{"c":"x","layers":[[2,100,6]],"count":6}]');select pg_temp.sale('c4.x',5);select pg_temp.reg('c4','c4.x');
select pg_temp.doc('c5','[{"c":"x","layers":[[10,100,6]],"count":15}]');select pg_temp.reg('c5','c5.x');
select pg_temp.doc('c6a','[{"c":"x","layers":[[10,50,6]],"count":14}]');select pg_temp.so2('c6b',array['c6a.x'],array[20]::numeric[],1);
select pg_temp.reg('c6b','c6a.x');
select pg_temp.reg('c6a','c6a.x',null,jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid('c6a.x'),'cls','d','selisih',4,'stock_after',10,'value',200)));
commit;
"""


def conc_fixture(db, dbname):
    suite = (TESTS / SUITE).read_text()
    pre = suite[:suite.index('-- ═════════ S1 ')]
    rc, out, err = raw(db, pre + CONC_DOCS, dbname)
    assert rc == 0, err[-500:]


def force_sql(label, hold=0.0, marker='', reason='Balapan uji'):
    head = '' if hold else f'/* {marker} */ '
    return (OWN_SESS + f" begin; {head}select public.reverse_opname_line_force(c.rid,c.acc,'{reason}','so-force-'||c.ref||'-'||left(c.sha,8),c.sha,false)::text from sf_conc c where c.label='{label}';"
            + (f" /* {marker} */ select pg_sleep({hold});" if hold else '') + " commit;")


def sale_sql(label, qty, hold=0.0, marker='', ref='CONC-SALE'):
    head = '' if hold else f'/* {marker} */ '
    return (OWN_SESS.replace('set role authenticated; ', '') + f" begin; {head}select public.sale_stock_assert_available(c.wh,c.item,{qty}) from sf_conc c where c.label='{label}';"
            f" select cost from public.stock_out_fifo((select wh from sf_conc where label='{label}'),(select item from sf_conc where label='{label}'),{qty},'sale','{ref}-{label}',current_date);"
            + (f" /* {marker} */ select pg_sleep({hold});" if hold else '') + " commit;")


def conc_checks(db, dbname, only=None):
    """Returns [(name, ok, detail)]. Each scenario uses its own committed fixture document."""
    out = []
    want = lambda k: only is None or k in only

    def st(label):
        return q1(db, dbname, f"select s.qty||'/'||coalesce((select sum(qty_left) from stock_layers l where l.item_id=s.item_id and l.warehouse_id=s.warehouse_id),0) from stock s join sf_conc c on c.item=s.item_id where c.label='{label}'")

    def ncorr(label):
        return q1(db, dbname, f"select count(*) from stock_document_corrections where document_id=(select rid from sf_conc where label='{label}')")
    if want('R1'):
        A = Sess(db, dbname, force_sql('c1', 2.5)); s1 = sleeping(db, dbname, 'pg_sleep(2.5)')
        B = Sess(db, dbname, force_sql('c1', 0, 'race-comp-1')); w1 = waiting(db, dbname, 'race-comp-1')
        ra, rb = A.done(), B.done()
        out.append(('R1 double click: same key from two sessions, one holds: the second waits, then answers with the identical stored result; one correction, stock 10/10',
                    s1 and w1 and ra[0] == 0 and rb[0] == 0 and ra[1].strip() == rb[1].strip() != '' and ncorr('c1') == '1' and st('c1') == '10/10', (s1, w1, ra[0], rb[0], rb[2][-150:], ncorr('c1'), st('c1'))))
    if want('R2'):
        A = Sess(db, dbname, force_sql('c5', 2.5)); sleeping(db, dbname, 'pg_sleep(2.5)')
        B = Sess(db, dbname, sale_sql('c5', 3, 0, 'race-sale-5')); w = waiting(db, dbname, 'race-sale-5')
        ra, rb = A.done(), B.done()
        cost = q1(db, dbname, "select trim_scale(m.unit_cost)::text from stock_moves m where m.source='sale' and m.source_ref='CONC-SALE-c5'")
        out.append(('R2 force holds the item, a sale of the same item arrives: it waits on the stock row, then sells from the reversed stock (15->10->7) at layer cost 100; layers = stock',
                    w and ra[0] == 0 and rb[0] == 0 and st('c5') == '7/7' and cost == '100', (w, ra[0], rb[0], rb[2][-150:], st('c5'), cost)))
    if want('R3'):
        A = Sess(db, dbname, sale_sql('c2', 3, 2.5, 'race-holder-sale-2')); sleeping(db, dbname, 'race-holder-sale-2')
        B = Sess(db, dbname, force_sql('c2', 0, 'race-force-2')); w = waiting(db, dbname, 'race-force-2')
        ra, rb = A.done(), B.done()
        out.append(('R3 a sale holds the item (consumes the OLD layer), force arrives: waits on the stock row, then applies on the post-sale state (ACC still valid): stock 15-3-5 = 7, layers 7',
                    w and ra[0] == 0 and rb[0] == 0 and st('c2') == '7/7' and ncorr('c2') == '1', (w, ra[0], rb[0], rb[2][-200:], st('c2'), ncorr('c2'))))
    if want('R4'):
        A = Sess(db, dbname, sale_sql('c3', 12, 2.5, 'race-holder-sale-3')); sleeping(db, dbname, 'race-holder-sale-3')
        B = Sess(db, dbname, force_sql('c3', 0, 'race-force-3')); w = waiting(db, dbname, 'race-force-3')
        ra, rb = A.done(), B.done()
        out.append(('R4 a sale consumes into the SO layer while the ACC is already issued: force waits, finds class a -> b (stock would go negative): the line is SKIPPED (SO_FORCE_NONE), nothing forced; stock stays 3, no correction',
                    w and ra[0] == 0 and rb[0] != 0 and 'SO_FORCE_NONE' in rb[2] and st('c3') == '3/3' and ncorr('c3') == '0', (w, ra[0], rb[0], rb[2][-250:], st('c3'), ncorr('c3'))))
    if want('R5'):
        A = Sess(db, dbname, force_sql('c4', 2.5)); sleeping(db, dbname, 'pg_sleep(2.5)')
        B = Sess(db, dbname, sale_sql('c4', 1, 0, 'race-sale-4')); w = waiting(db, dbname, 'race-sale-4')
        ra, rb = A.done(), B.done()
        nsale = q1(db, dbname, "select count(*) from stock_moves where source_ref='CONC-SALE-c4'")
        out.append(('R5 force leaves the item at stock -3 while a sale arrives: the sale waits, then the UNCHANGED sale guard refuses it ("tersedia 0"); no sale move, stock -3, no deadlock',
                    w and ra[0] == 0 and rb[0] != 0 and 'tersedia 0' in rb[2] and nsale == '0' and st('c4') == '-3/0', (w, ra[0], rb[0], rb[2][-200:], nsale, st('c4'))))
    if want('R6'):
        A = Sess(db, dbname, force_sql('c6b', 2.5)); sleeping(db, dbname, 'pg_sleep(2.5)')
        B = Sess(db, dbname, force_sql('c6a', 0, 'race-older-6')); w = waiting(db, dbname, 'race-older-6')
        ra, rb = A.done(), B.done()
        out.append(('R6 two SO of the same item: the NEWER one is being reversed, the older call waits on the stock row; the newest-first rule is judged under the lock: the older then applies; stock 20 -> 14 -> 10',
                    w and ra[0] == 0 and rb[0] == 0 and st('c6a') == '10/10', (w, ra[0], rb[0], rb[2][-200:], st('c6a'))))
    out.append(('after the races: trial balance zero and no layer/stock mismatch',
                q1(db, dbname, "select coalesce(sum(debit-credit),0)=0 from journal_lines") == 't' and q1(db, dbname, "select count(*) from stock s where coalesce((select sum(l.qty_left) from stock_layers l where l.item_id=s.item_id and l.warehouse_id=s.warehouse_id),0)<>greatest(s.qty,0)") == '0', ''))
    return out


def run_concurrency(db, a):
    fresh(db)
    clone(db, 'cc'); apply_cand(db, 'cc')
    conc_fixture(db, 'cc')
    for name, ok, detail in conc_checks(db, 'cc'):
        check('RACE ' + name, ok, detail)





# ------------------------------------------------------------------ mutants
AO_TAIL = "-- Pagar Admin Online (#549): idempotent.\nselect admin_online_private.guard_all();\nselect admin_online_private.fence_all();"


def mutants():
    """(name, [old...], [new...], kill) ; kill: 'suite' (SQL suite), 'conc' (concurrency checks R*), 'install' (install-time check inside the migration)."""
    M = []
    def m(name, old, new, kill='suite'): M.append((name, old if isinstance(old, list) else [old], new if isinstance(new, list) else [new], kill))
    RUN = "public.opname_force_run(uuid,jsonb,text,text,boolean)"
    # --- sidik / daftar ACC
    m('M01 sha: sidik daftar tidak diperiksa', "if p_doc_sha is null or p_doc_sha is distinct from public.opname_force_doc_sha(p_result_id,p_lines) then raise exception 'SO_FORCE_SHA", "if false then raise exception 'SO_FORCE_SHA")
    m('M02 sha: kanonik mengabaikan nilai', "trim_scale(x.stock_after)::text, trim_scale(x.value)::text)", "trim_scale(x.stock_after)::text, '0')")
    m('M03 sha: kanonik mengabaikan kelas', "format('%s|%s|%s|%s|%s', x.item_id, x.cls, trim_scale(x.selisih)::text", "format('%s|%s|%s|%s|%s', x.item_id, 'a', trim_scale(x.selisih)::text")
    m('M04 sha: kanonik mengabaikan selisih', "x.cls, trim_scale(x.selisih)::text, trim_scale(x.stock_after)::text", "x.cls, '0', trim_scale(x.stock_after)::text")
    m('M05 sha: kanonik mengabaikan stok sesudah', "trim_scale(x.selisih)::text, trim_scale(x.stock_after)::text, trim_scale(x.value)::text)", "trim_scale(x.selisih)::text, '0', trim_scale(x.value)::text)")
    m('M06 sha: kanonik mengabaikan nomor dokumen', "convert_to('so-force-v1|' || p_result_id::text || chr(10)", "convert_to('so-force-v1|' || chr(10)")
    m('M07 sha: urutan tidak dinormalkan (urut item_id teks dihapus)', "chr(10), ''), 'UTF8')), 'hex')", "chr(10)), ''), 'UTF8')), 'hex')") if False else None
    # --- pintu depan
    m('M08 front: kunci permintaan tidak diikat ke nomor hasil dan sidik', "if p_request_key<>'so-force-'||v_no||'-'||left(p_acc_sha,8) then raise exception", "if false then raise exception")
    m('M09 front: tanpa identitas (auth.uid()) tidak ditolak', "if auth.uid() is null then raise exception 'Hanya Super Admin aktif yang dapat membalik SO paksa'", "if false then raise exception 'Hanya Super Admin aktif yang dapat membalik SO paksa'")
    m('M10 front: HPP average tidak ditolak', " if public.inventory_is_average() then raise exception 'Koreksi historis FIFO tidak tersedia saat HPP average aktif. Rekonsiliasi melalui Finance diperlukan';end if;\n if auth.uid()", " null;\n if auth.uid()")
    m('M11 front: dry-run menyimpan efeknya (tidak dibatalkan)', "raise exception using errcode='FRC01',message='SO_FORCE_DRY',detail=(res||jsonb_build_object('dry',true))::text;", "return res||jsonb_build_object('dry',true);")
    m('M12 front: panggilan ulang tidak mengembalikan hasil lama', "  return prior.result;", "  null;")
    m('M13 front: isi berbeda dengan kunci sama diterima', "if prior.payload is distinct from v_payload then raise exception", "if false then raise exception")
    m('M14 front: semua baris dilewati tidak menghentikan', "if (res->>'applied')::integer=0 then", "if false then")
    m('M15 front: baris kunci permintaan tidak disimpan', "insert into public.stock_document_correction_requests(actor_id,request_key,kind,document_id,payload,result) values(auth.uid(),p_request_key,'opname',p_result_id,v_payload,res);", "null;")
    m('M16 front: sidik wajib 64 hex tidak diperiksa', "if p_acc_sha is null or p_acc_sha !~ '^[0-9a-f]{64}$' then", "if false then")
    m('M17 front: alasan wajib tidak diperiksa', "or p_reason is null or length(btrim(p_reason))<3 or length(p_reason)>1000 then raise exception 'SO_FORCE_ARGS", "then raise exception 'SO_FORCE_ARGS")
    # --- inti: daftar
    m('M19 core: daftar bukan array/kosong diterima', "if p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 or jsonb_array_length(p_lines)>5000 then", "if false then")
    m('M20 core: entri bukan objek diterima', "if exists(select 1 from jsonb_array_elements(p_lines)e where jsonb_typeof(e.value)<>'object') then", "if false then")
    m('M21 core: barang ganda diterima', "or v_n<>(select count(distinct x.item_id) from jsonb_to_recordset(p_lines)x(item_id uuid))", "")
    m('M22 core: kelas/selisih/nilai wajib tidak diperiksa', "if exists(select 1 from jsonb_to_recordset(p_lines)x(item_id uuid,cls text,selisih numeric,stock_after numeric,value numeric) where x.cls is null or x.cls not in('a','b','c','d')", "if false and exists(select 1 from jsonb_to_recordset(p_lines)x(item_id uuid,cls text,selisih numeric,stock_after numeric,value numeric) where x.cls is null or x.cls not in('a','b','c','d')")
    m('M23 core: nilai negatif dalam daftar diterima', "or x.stock_after is null or x.value is null or x.value<0", "or x.stock_after is null or x.value is null")
    m('M24 core: selisih 0 dalam daftar diterima', "or x.selisih is null or x.selisih=0 or", "or x.selisih is null or")
    # --- inti: dokumen
    m('M25 core: faktur tagihan tidak menolak', "if (v_state->>'invoice_id') is not null then raise exception 'SO_FORCE_DOC", "if false then raise exception 'SO_FORCE_DOC")
    m('M26 core: periode dokumen tidak diperiksa', "perform public.purchase_payment_period((v_state->>'date')::date,v_today);", "null;")
    m('M27 core: beban karyawan aktif tidak menolak', "if exists(select 1 from public.opname_variance_charges c where c.result_id=p_result_id and c.cancelled_at is null) then raise exception", "if false then raise exception")
    m('M28 core: akun tidak aktif diterima', "if (select count(*) from public.coa_accounts where code in('170001','720010','810004') and is_active and not is_header)<>3 then raise exception 'SO_FORCE_DOC", "if false then raise exception 'SO_FORCE_DOC")
    m('M29 core: status tutup buku tidak ada diterima', "if not found then raise exception 'SO_FORCE_DOC: status tutup buku tidak tersedia';end if;", "null;")
    m('M30 core: mutasi di luar rincian diterima', "then raise exception 'SO_FORCE_DOC: mutasi sumber di luar rincian dokumen; rekonsiliasi diperlukan';end if;", "then null;end if;")
    m('M31 core: jurnal sumber void/cabang/tidak seimbang diterima', "if je.voided_at is not null or je.branch_id is distinct from v_branch or (select coalesce(sum(debit-credit),1) from public.journal_lines where entry_id=je.id)<>0 then raise", "if false then raise")
    m('M32 core: jurnal sumber void diterima', "if je.voided_at is not null or je.branch_id", "if false and je.voided_at is not null or je.branch_id")
    m('M33 core: jurnal sumber beda cabang diterima', "or je.branch_id is distinct from v_branch or (select", "or (select")
    m('M34 core: jurnal sumber tidak seimbang diterima', "or (select coalesce(sum(debit-credit),1) from public.journal_lines where entry_id=je.id)<>0 then raise", "then raise")
    m('M35 core: akun jurnal di luar tiga akun diterima', "and (a.code not in('170001','720010','810004') or j.debit<0", "and (false or j.debit<0")
    m('M36 core: angka sumber tidak konsisten diterima', "if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 or r.qty is null or r.qty_sistem is null then raise", "if false then raise")
    m('M37 core: bukti mutasi sumber tidak harus lengkap', "if v_n<>(case when old_diff=0 then 0 else 1 end) then raise exception 'SO_FORCE_DOC: bukti mutasi", "if false then raise exception 'SO_FORCE_DOC: bukti mutasi")
    m('M38 core: nilai mutasi sumber tidak dicocokkan', "if m.qty is distinct from old_diff or m.unit_cost<0 or m.unit_cost::text in('NaN','Infinity','-Infinity') then raise", "if false then raise")
    m('M39 core: nilai baris revisi terakhir kosong diterima', "if r.value is null then raise exception 'SO_FORCE_DOC: nilai baris koreksi terakhir tidak tercatat; rekonsiliasi diperlukan';end if;", "null;")
    m('M40 core: nilai baris revisi terakhir tidak dicocokkan', "elsif abs(old_value-old_diff*m.unit_cost)>0.0051 then raise", "elsif false then raise")
    m('M41 core: nilai kurang opname dibulatkan 2 desimal (aturan lama)', "elsif old_diff<0 then old_value:=round(old_diff*m.unit_cost,9);", "elsif old_diff<0 then old_value:=round(old_diff*m.unit_cost,2);")
    m('M42 core: nilai jurnal vs stok sumber tidak dicocokkan', "if abs(inventory-v_orig)>0.000001 or abs(contra+v_orig)>0.000001 then raise", "if false then raise")
    m('M43 core: rincian debit/kredit sumber tidak dicocokkan', "if exists(select 1 from (values('170001'::text,array['170001']),('720010'::text,array['720010','810004'])) a(code,codes) where (", "if false and exists(select 1 from (values('170001'::text,array['170001']),('720010'::text,array['720010','810004'])) a(code,codes) where (")
    # --- inti: baris
    m('M44 line: barang tidak aktif diterima', "if v_pre ? r.item_id::text then raise exception using errcode='FRC01',message='ITEM|'", "if false then raise exception using errcode='FRC01',message='ITEM|'")
    m('M45 line: baris tanpa selisih tertahan diterima', "if old_diff=0 then raise exception using errcode='FRC01',message='LINE_NOT_HELD|", "if false then raise exception using errcode='FRC01',message='LINE_NOT_HELD|")
    m('M46 line: selisih berubah sejak ACC tidak dilewati', "if not p_explore and ls.selisih is distinct from old_diff then", "if false then")
    m('M47 line: saldo vs lapisan tidak dicocokkan', "or v_lsum is distinct from greatest(v_stock,0) then raise exception using errcode='FRC01',message='STOCK_LAYERS|Saldo dan lapisan FIFO tidak cocok", "or false then raise exception using errcode='FRC01',message='STOCK_LAYERS|Saldo dan lapisan FIFO tidak cocok")
    m('M48 line: SO lebih baru yang belum dibalik tidak menahan', "if found then raise exception using errcode='FRC01',message='NEWER_SO_PENDING|'", "if false then raise exception using errcode='FRC01',message='NEWER_SO_PENDING|'")
    m('M49 line: urutan terbaru->terlama terbalik', "(r2.created_at,r2.id::text)>(v_doc.created_at,p_result_id::text)", "(r2.created_at,r2.id::text)<(v_doc.created_at,p_result_id::text)")
    m('M50 line: lapisan hasil SO ganda diterima', "if v_sol_n>1 then raise exception using errcode='FRC01'", "if false then raise exception using errcode='FRC01'")
    m('M51 line: lapisan SO tidak cocok biaya/jumlah diterima', "if lay.unit_cost is distinct from m.unit_cost or lay.qty_in>old_diff then raise", "if false then raise")
    m('M52 line: lapisan SO hilang diterima (qty_sistem >= 0)', "elsif r.qty_sistem>=0 then raise exception using errcode='FRC01',message='SURPLUS_LAYER|Lapisan hasil SO tidak ditemukan", "elsif false then raise exception using errcode='FRC01',message='SURPLUS_LAYER|Lapisan hasil SO tidak ditemukan")
    m('M53 line: unit dari lapisan = seluruh selisih (tanpa minus)', "v_x:=case when v_stock<0 then 0 else least(v_stock,old_diff) end;", "v_x:=old_diff;")
    m('M54 line: stok sudah minus tetap mengeluarkan lapisan', "v_x:=case when v_stock<0 then 0 else least(v_stock,old_diff) end;", "v_x:=least(greatest(v_stock,0),old_diff)+0*(case when v_stock<0 then 1 else 0 end);") if False else None
    m('M55 line: lapisan hasil SO tidak didahulukan', "if v_sol_n=1 and lay.qty_left>0 and v_left>0 then", "if false and v_sol_n=1 and lay.qty_left>0 and v_left>0 then")
    m('M56 line: sisa lapisan dikonsumsi bukan menurut urutan FIFO resmi', "order by l.exp_date nulls last,l.tanggal,l.created_at,l.id loop\n     exit when v_left<=0;\n     v_take:=least(tk.qty_left,v_left);", "order by l.tanggal desc,l.created_at desc,l.id loop\n     exit when v_left<=0;\n     v_take:=least(tk.qty_left,v_left);")
    m('M58 line: minus tidak dinilai (nilai 0)', "v_neg:=old_diff-v_x;v_vneg:=v_neg*m.unit_cost;", "v_neg:=old_diff-v_x;v_vneg:=0;")
    m('M59 line: stok sesudah (lebih) salah tanda', "v_after:=v_stock-old_diff;", "v_after:=v_stock+old_diff;")
    m('M60 line: bukti ambilan tidak lengkap diterima', "or v_short is distinct from 0::numeric or coalesce((select sum(x.qty) from jsonb_to_recordset(v_tk)x(qty numeric)),0) is distinct from v_a", "or false")
    m('M61 line: dokumen pengeluaran asal berubah diterima', "or v_proof.source_line is distinct from (select to_jsonb(i) from public.opname_result_items i where i.result_id=p_result_id and i.item_id=r.item_id)", "or false")
    m('M62 line: snapshot dokumen pengeluaran asal tidak dibandingkan', "if (v_proof.source_document-'nilai_masuk'-'nilai_keluar') is distinct from ((v_state->'source_snapshot'->'document')-'nilai_masuk'-'nilai_keluar')", "if false")
    m('M63 line: stok minus tidak menutup (unit pertama ke lapisan)', "v_heal:=least(greatest(-v_stock,0),v_a);v_left:=v_heal;", "v_heal:=0;v_left:=v_heal;")
    m('M64 line: lapisan ambilan hilang/biaya berubah diterima', "if not found or lay.unit_cost is distinct from tk.unit_cost or lay.warehouse_id<>v_wh or lay.item_id<>r.item_id then raise", "if false then raise")
    m('M65 line: biaya lapisan ambilan berubah diterima', "if not found or lay.unit_cost is distinct from tk.unit_cost or", "if not found or false or")
    m('M66 line: pengembalian melebihi qty masuk diterima', "if lay.qty_left+v_restore>lay.qty_in then raise", "if false then raise")
    m('M67 line: nilai pemulihan hanya yang ke lapisan (bukan seluruh ambilan)', "v_vl:=v_vl+tk.qty*tk.unit_cost;\n    end loop;\n    v_t:=v_vl;", "v_vl:=v_vl+v_restore*tk.unit_cost;\n    end loop;\n    v_t:=v_vl;")
    m('M68 line: kelas minus (b) tidak dikenali', "when v_after<0 then 'b' when v_multi then 'd'", "when false then 'b' when v_multi then 'd'")
    m('M69 line: kelas d (beberapa SO) tidak dikenali', "when v_multi then 'd' else 'a' end;", "when false then 'd' else 'a' end;")
    m('M70 line: kelas c tidak mengenali biaya SO 0', "when m.unit_cost=0 or v_zero_layer or", "when v_zero_layer or")
    m('M71 line: kelas c tidak mengenali lapisan Rp0', "or v_zero_layer or v_later_short", "or v_later_short")
    m('M72 line: kelas c tidak mengenali penjualan kekurangan stok sesudah SO', "or v_later_short or v_zero_take", "or v_zero_take")
    m('M73 line: kelas c tidak mengenali ambilan Rp0', "or v_zero_take or r.qty_sistem<0 then 'c'", "or r.qty_sistem<0 then 'c'")
    m('M74 line: kelas c tidak mengenali qty_sistem negatif', "or v_zero_take or r.qty_sistem<0 then 'c'", "or v_zero_take then 'c'")
    m('M75 line: kelas lebih berat dari ACC tidak dilewati', "if v_rank>v_rank_acc then raise", "if false then raise")
    m('M76 line: urutan tingkat kelas salah (b dianggap lebih ringan dari d)', "position(v_cls in 'adbc')", "position(v_cls in 'abdc')")
    m('M77 line: batas stok ACC tidak diperiksa', "if v_after<least(ls.stock_after,0) then raise", "if false then raise")
    m('M78 line: batas stok ACC positif melonggarkan', "if v_after<least(ls.stock_after,0) then raise", "if v_after<ls.stock_after then raise")
    m('M79 line: nilai berbeda dari ACC tidak dilewati', "if abs(v_t2-ls.value)>0.005 then raise", "if false then raise")
    m('M80 line: sisa nilai baris salah tanda', "v_e:=old_value-v_t2;", "v_e:=old_value+v_t2;")
    # --- tulis
    m('M81 write: lapisan hasil SO tidak dikurangi', "for tk in select x.id,x.qty from jsonb_to_recordset(v_takes)x(id uuid,qty numeric) loop update public.stock_layers set qty_left=qty_left-tk.qty where id=tk.id;end loop;", "null;")
    m('M82 write: stok lebih tidak dikurangi', "update public.stock set qty=qty-old_diff,updated_at=now() where warehouse_id=v_wh and item_id=r.item_id;", "null;")
    m('M83 write: mutasi pembalik lebih memakai biaya SO bukan nilai lapisan', "values(v_today,v_wh,r.item_id,-old_diff,v_t/old_diff,'stock-correct-reverse'", "values(v_today,v_wh,r.item_id,-old_diff,m.unit_cost,'stock-correct-reverse'")
    m('M84 write: kurang tidak mengembalikan ke lapisan', "for tk in select x.id,x.qty from jsonb_to_recordset(v_takes)x(id uuid,qty numeric) loop update public.stock_layers set qty_left=qty_left+tk.qty where id=tk.id;end loop;", "null;")
    m('M85 write: stok kurang tidak ditambah', "update public.stock set qty=qty+v_a,updated_at=now() where warehouse_id=v_wh and item_id=r.item_id;", "null;")
    m('M86 write: mutasi pembalik kurang bertanggal tanggal SO', "values(v_today,v_wh,r.item_id,v_a,v_t/v_a,'stock-correct-reverse'", "values((v_state->>'date')::date,v_wh,r.item_id,v_a,v_t/v_a,'stock-correct-reverse'")
    m('M87 write: sisa nilai kurang dibulatkan kasar', "v_e:=round(old_value+v_t,9);if abs(v_e)<0.000001 then v_e:=0;end if;", "v_e:=round(old_value+v_t,2);")
    m('M88 write: baris efektif tetap membawa selisih lama', "'qty',r.qty_sistem,'selisih',0,'value',v_e,'exp_date',r.exp_date));\n  v_plines", "'qty',r.qty,'selisih',old_diff,'value',v_e,'exp_date',r.exp_date));\n  v_plines")
    # --- jurnal
    m('M89 journal: pembalik tidak menukar debit/kredit', "select rev_id,(l->>'account_id')::uuid,(l->>'credit')::numeric,(l->>'debit')::numeric from", "select rev_id,(l->>'account_id')::uuid,(l->>'debit')::numeric,(l->>'credit')::numeric from")
    m('M90 journal: jurnal pengganti lupa nilai lama baris', "new_in:=greatest(jr_in-ch_old_in+ch_new_in,0);", "new_in:=greatest(jr_in+ch_new_in,0);")
    m('M91 journal: sisi keluar pengganti lupa nilai lama', "new_out:=greatest(jr_out-ch_old_out+ch_new_out,0);", "new_out:=greatest(jr_out+ch_new_out,0);")
    m('M92 journal: nilai lama keluar bertanda salah', "ch_old_out:=ch_old_out+greatest(-old_value,0);", "ch_old_out:=ch_old_out+greatest(old_value,0);")
    m('M93 journal: netting jurnal pengganti hilang (offset 0)', "pos:=new_in;neg:=new_out;off:=least(pos,neg);", "pos:=new_in;neg:=new_out;off:=0;")
    m('M94 journal: jurnal bertanggal tanggal SO', "values(rev_id,'SCV.'||left(replace(rev_id::text,'-',''),20),v_today,", "values(rev_id,'SCV.'||left(replace(rev_id::text,'-',''),20),(v_state->>'date')::date,")
    m('M95 journal: jurnal pengganti bertanggal tanggal SO', "values(rep_id,'SCR.'||left(replace(rep_id::text,'-',''),20),v_today,", "values(rep_id,'SCR.'||left(replace(rep_id::text,'-',''),20),(v_state->>'date')::date,")
    m('M96 journal: jurnal pengganti tidak dibuat', "if new_in<>0 or new_out<>0 then\n  rep_id:=gen_random_uuid();", "if false then\n  rep_id:=gen_random_uuid();")
    m('M97 journal: revisi tidak naik', "values(v_cid,'opname',p_result_id,v_branch,v_wh,v_rev+1,", "values(v_cid,'opname',p_result_id,v_branch,v_wh,v_rev,")
    m('M98 journal: tanda charge_checked tidak disimpan', "after_state:=jsonb_build_object('charge_checked',true,", "after_state:=jsonb_build_object('charge_checked',false,")
    m('M99 audit: baris audit tidak ditulis', "insert into public.opname_force_reversal_lines(correction_id,", "insert into public.opname_force_reversal_lines(correction_id,") if False else None
    m('M100 audit: pelaku tidak dicatat benar', "x->'takes',public.opname_force_doc_sha(p_result_id,p_lines),btrim(p_reason),auth.uid() from", "x->'takes',public.opname_force_doc_sha(p_result_id,p_lines),btrim(p_reason),gen_random_uuid() from")
    # --- audit table / trigger / ACL / definer
    m('M102 audit: UPDATE/DELETE tabel audit diizinkan', "create trigger opname_force_audit_append_only before update or delete on public.opname_force_reversal_lines for each row execute function public.opname_force_guard_audit();", "-- append-only trigger removed")
    m('M103 audit: TRUNCATE tabel audit diizinkan', "create trigger opname_force_audit_no_truncate before truncate on public.opname_force_reversal_lines for each statement execute function public.opname_force_guard_audit();", "-- no-truncate trigger removed")
    m('M104 acl: pintu depan dibuka untuk anon', "grant execute on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) to authenticated;", "grant execute on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) to authenticated,anon;", 'install')
    m('M105 acl: pintu depan dibuka untuk service_role', "grant execute on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) to authenticated;", "grant execute on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) to authenticated,service_role;", 'install')
    m('M106 acl: inti dibuka untuk authenticated', AO_TAIL, "grant execute on function public.opname_force_run(uuid,jsonb,text,text,boolean) to authenticated;\n" + AO_TAIL, 'install')
    m('M107 acl: tabel audit dapat dibaca authenticated', AO_TAIL, "grant select on public.opname_force_reversal_lines to authenticated;\n" + AO_TAIL, 'install')
    m('M108 acl: pintu depan tanpa EXECUTE untuk siapa pun', "grant execute on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) to authenticated;", "-- no grant", 'install')
    m('M110 search_path: pintu depan tidak dikunci', "CREATE OR REPLACE FUNCTION public.reverse_opname_line_force(p_result_id uuid, p_lines jsonb, p_reason text, p_request_key text, p_acc_sha text, p_dry boolean DEFAULT true)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''", "CREATE OR REPLACE FUNCTION public.reverse_opname_line_force(p_result_id uuid, p_lines jsonb, p_reason text, p_request_key text, p_acc_sha text, p_dry boolean DEFAULT true)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER", 'suite')
    # --- kunci baris (konkurensi)
    m('M111 lock: saldo stok DAN lapisan tidak dikunci (kedua for update dihapus)', ["perform 1 from public.stock where warehouse_id=v_wh and item_id=r.item_id for update;", "order by item_id,id for update;\n if exists(select 1 from public.stock_moves sm"], ["perform 1 from public.stock where warehouse_id=v_wh and item_id=r.item_id;", "order by item_id,id;\n if exists(select 1 from public.stock_moves sm"], 'conc')
    return [x for x in M if x is not None]


# equivalent / defence-in-depth mutants: SURVIVE by design (reported, not counted)
EQUIVALENT = [
    ('E1 front: kunci advisory idempotensi dihapus (kunci dokumen `for update` di stock_correction_source sudah menserialkan dua pemanggil dengan kunci sama; yang kedua membaca hasil yang sudah commit)',
     ["perform pg_advisory_xact_lock(hashtextextended('vetos:stock-correction:'||auth.uid()::text||':'||p_request_key,0));"], ["null;"]),
    ('E2 core: pemeriksaan tanggal jurnal sumber dihapus (tanggal jurnal sumber >= tanggal dokumen; pemeriksaan tanggal dokumen sudah lebih ketat)',
     ["perform public.purchase_payment_period(je.tanggal,v_today);"], ["null;"]),
    ('E3 front: pagar Admin Online dihapus dari pintu depan (inventory_is_average() dan stock_correction_source, yang dipanggil sesudahnya, memanggil deny_admin_online sendiri: pagar berlapis; pesan ADMIN_ONLINE_FUNCTION_DENIED tetap muncul)',
     [" RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS $function$\ndeclare v_payload jsonb;prior public.stock_document_correction_requests%rowtype;res jsonb;d text;v_no text;msg text;\nbegin\n perform admin_online_private.deny_admin_online();"],
     [" RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS $function$\ndeclare v_payload jsonb;prior public.stock_document_correction_requests%rowtype;res jsonb;d text;v_no text;msg text;\nbegin\n -- deny_admin_online removed"]),
    ('E4 line: pemeriksaan lapisan tidak cukup (v_left>0) dihapus (tidak terjangkau: saldo = jumlah lapisan sudah dipastikan STOCK_LAYERS sebelumnya dan x <= saldo)',
     ["if v_left>0 then raise exception using errcode='FRC01',message='STOCK_LAYERS|Lapisan kurang dari jumlah"], ["if false then raise exception using errcode='FRC01',message='STOCK_LAYERS|Lapisan kurang dari jumlah"]),
    ('E5 eff_diff: cabang "koreksi ada tetapi barang tidak ada pada baris terakhir" dihapus (tidak terjangkau: setiap koreksi memuat SELURUH baris dokumen)',
     ["case when exists (select 1 from public.stock_document_corrections c3 where c3.kind = 'opname' and c3.document_id = p_result) then 0\n   else (select i.selisih"], ["case when false then 0\n   else (select i.selisih"]),
    ('E6 definer: inti opname_force_run bukan SECURITY DEFINER (hanya dipanggil dari pintu depan yang DEFINER: konteks keamanan tetap pemilik; panggilan langsung sudah ditolak ACL)',
     ["CREATE OR REPLACE FUNCTION public.opname_force_run(p_result_id uuid, p_lines jsonb, p_reason text, p_doc_sha text, p_explore boolean)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''"],
     ["CREATE OR REPLACE FUNCTION public.opname_force_run(p_result_id uuid, p_lines jsonb, p_reason text, p_doc_sha text, p_explore boolean)\n RETURNS jsonb\n LANGUAGE plpgsql\n SET search_path TO ''"]),
    ('E7 lock: HANYA kunci stok dihapus (kunci lapisan menunggu transaksi penjualan yang sama; lapisan dibaca sesudahnya)',
     ["perform 1 from public.stock where warehouse_id=v_wh and item_id=r.item_id for update;"], ["perform 1 from public.stock where warehouse_id=v_wh and item_id=r.item_id;"]),
    ('E8 lock: HANYA kunci lapisan dihapus (kunci stok menunggu transaksi penjualan yang sama; dikunci lebih dulu)',
     ["order by item_id,id for update;\n if exists(select 1 from public.stock_moves sm"], ["order by item_id,id;\n if exists(select 1 from public.stock_moves sm"]),
]


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, why = run_suite(db, 'ctl', SUITE)
    check('CONTROL: unmutated candidate passes the suite (%d assertions)' % len(passes), ok and len(passes) >= MIN_SUITE, why)
    want = len(passes)
    conc_clone_ready = {}
    only = os.environ.get('SF_ONLY', '').split(',') if os.environ.get('SF_ONLY') else None
    killed = 0; total = 0; by = {}
    for name, olds, news, kill in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad_anchor = [o for o in olds if base.count(o) != 1]
        if bad_anchor:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, 'count=%s' % [base.count(o) for o in olds]); continue
        mutated = base
        for o, n in zip(olds, news): mutated = mutated.replace(o, n)
        clone(db, 'mut')
        try:
            apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            msg = str(e)
            dead = 'SO_FORCE' in msg
            killed += dead; by['install-check'] = by.get('install-check', 0) + dead
            check('MUTANT ' + name + ' -> %s' % ('KILLED by the install-time check of the migration itself (%s)' % msg[:70].replace('\n', ' ') if dead else 'CRASH (does not apply, not an install check): ' + msg[:120]), dead, msg[:300]); continue
        if kill == 'install':
            ok2, passes2, why2 = run_suite(db, 'mut', SUITE)
            dead = (not ok2) or len(passes2) < want
            killed += dead; by['suite(acl)'] = by.get('suite(acl)', 0) + dead
            check('MUTANT ' + name + ' -> %s' % ('KILLED by the suite: ' + why2[:80] if dead else 'SURVIVED (suite still green)'), dead, why2); continue
        if kill == 'conc':
            conc_fixture(db, 'mut')
            res = conc_checks(db, 'mut', only={'R2', 'R3', 'R4'})
            bad = [n for n, o, d in res if not o]
            dead = bool(bad)
            killed += dead; by['concurrency'] = by.get('concurrency', 0) + dead
            check('MUTANT ' + name + ' -> %s' % ('KILLED by the concurrency checks: ' + bad[0][:60] if dead else 'SURVIVED (concurrency checks green)'), dead, bad[:2]); continue
        ok2, passes2, why2 = run_suite(db, 'mut', SUITE)
        dead = (not ok2) or len(passes2) < want
        killed += dead; by['suite'] = by.get('suite', 0) + dead
        check('MUTANT ' + name + ' -> %s' % ('KILLED: ' + why2[:90].replace('\n', ' ') if dead else 'SURVIVED (suite still green, %d)' % len(passes2)), dead, why2)
    for name, olds, news in EQUIVALENT:
        if only and not any(name.startswith(o) for o in only): continue
        if any(base.count(o) != 1 for o in olds):
            check('EQUIVALENT ' + name[:40] + ' (anchor found exactly once)', False); continue
        mutated = base
        for o, n in zip(olds, news): mutated = mutated.replace(o, n)
        clone(db, 'mut'); apply_cand(db, 'mut', mutated)
        ok2, passes2, why2 = run_suite(db, 'mut', SUITE)
        if name[:2] in ('E7', 'E8'):
            conc_fixture(db, 'mut')
            ok2 = ok2 and all(o for n_, o, d_ in conc_checks(db, 'mut', only={'R2', 'R3', 'R4', 'R5', 'R6'}))
        check('EQUIVALENT (not counted) ' + name[:150] + ' -> %s' % ('survives as predicted (suite' + (' and concurrency checks' if name[:2] in ('E7', 'E8') else '') + ' green)' if ok2 else 'killed: ' + why2[:80]), True)
    check('MUTANTS killed %d / %d by kind %s (>= 30 required; %d provably equivalent mutants reported separately)' % (killed, total, by, len(EQUIVALENT)), killed == total and (total >= 30 or only is not None))


# ------------------------------------------------------------------ neighbours
def run_neighbours(db, a):
    """Existing SQL suites that call the correction / opname / stock functions: with the candidate on top vs the chain without it (no new failure, same assertion counts)."""
    fresh(db)
    suites = ['stock_document_corrections.sql', 'koreksi_so_per_baris.sql', 'so_surplus_hpp.sql', 'so_kasbon_neto.sql', 'opname_posting_atomic.sql', 'opname_draft_cancel.sql', 'i02_inventory_adjustment_atomic.sql', 'sales_opname_access.sql', 'opname_price_report.sql']
    for sname in suites:
        if not (TESTS / sname).exists():
            check('NEIGHBOUR SQL suite %s present' % sname, False); continue
        clone(db, 'nsx'); apply_cand(db, 'nsx')
        ok, passes, why = run_suite(db, 'nsx', sname)
        clone(db, 'nsw')
        ok0, passes0, why0 = run_suite(db, 'nsw', sname)
        same = (ok == ok0) and len(passes) == len(passes0) and why[:100] == why0[:100]
        check('NEIGHBOUR %s: with candidate %s (%d assertions); without candidate %s (%d assertions)%s' % (sname, 'GREEN' if ok else 'FAILS: ' + why[:100], len(passes), 'GREEN' if ok0 else 'FAILS: ' + why0[:100], len(passes0),
              '' if ok else ' -> identical outcome with and without the candidate (harness limit, not caused by it)'), same, (why, why0))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    for k in ('baseline', 'mutations', 'concurrency', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_mutations if a.mutations else run_concurrency if a.concurrency else run_neighbours if a.neighbours else run_green
    cm = Attached(os.environ['SF_ATTACH']) if os.environ.get('SF_ATTACH') else NativePostgres(a.pg_bin)
    with cm as db:
        fn(db, a)
    if a.json:
        Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, candidate=CAND, skipped_data_fix_migrations=SKIPPED, results=RESULTS), indent=1))
    fails = [r for r in RESULTS if r['status'] == 'FAIL']
    print('SUMMARY mode=%s pass=%d fail=%d' % (fn.__name__, len(RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
