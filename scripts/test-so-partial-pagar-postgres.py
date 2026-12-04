#!/usr/bin/env python3
"""PAGAR DARURAT SO PARTIAL (migrasi *_so_partial_pagar_darurat.sql): SO sebagian tidak bisa lagi diposting; SO global tidak berubah.
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-partial-pagar-postgres.py --pg-bin DIR [--json out.json] [--baseline | --diff | --mutations | --conc | --neighbours]
  (default)     chain + candidate: SQL suite supabase/tests/so_partial_pagar.sql, identity (NO existing function/trigger/policy/column/constraint changed;
                post_opname_atomic byte-identical), second application fails closed, ROLLBACK proof, Admin Online fence checks.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED) and the defect is shown (a partial SO posts stock + journals).
  --diff        >= 200 randomised opnames on the chain WITHOUT and WITH the candidate: GLOBAL identical (gate ON and OFF); PARTIAL with gate OFF identical to the old
                behaviour; PARTIAL with gate ON refused exactly when the old function would have posted (same early error otherwise), snapshots unchanged.
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite.
  --conc        independent sessions, real locks: two partial posts, list emptied while a post waits, item added while a post waits, gate flipped during a post.
  --neighbours  existing opname suites on a pristine origin/main worktree (CS_BASE_TREE) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, random, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
_found = sorted(MIGRATIONS.glob('*_so_partial_pagar_darurat.sql')) or sorted((ROOT / 'supabase/candidates').glob('*_so_partial_pagar_darurat.sql'))
CANDFILE = _found[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_partial_pagar.sql'
EVID = Path(os.environ.get('SP_EVIDENCE', '/opt/data/kamo-cost-missing-evidence/ship-so-pagar-partial'))
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS
Sess, waiting, sleeping, q1 = bp.Sess, bp.waiting, bp.sleeping, bp.q1
MSG = 'OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'

# Hosted Supabase gives every new public function/table EXECUTE/ALL to anon, authenticated and service_role by default privileges; the bare native chain does not.
PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;\n"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;\n")
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
SKIPPED = []


class Hook:
    def __init__(self, db): self.db = db
    def __getattr__(self, k): return getattr(self.db, k)

    def sql(self, source):
        if source.startswith('begin;\n-- Kategori pengeluaran rinci'): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError as e:
                SKIPPED.append(str(e)[:80]); return ''
        return self.db.sql(source)


DATA_FIX = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]


def build_chain(db, exclude=()):
    tmp = Path(tempfile.mkdtemp(prefix='spchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND and f.name not in exclude:  # only migrations BEFORE the candidate: later-numbered ones (stacked PRs) need the candidate as precondition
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
    build_chain(db)
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()


def apply_cand(db, name, text=None, later=False):
    apply(db, name, PRELUDE + (text if text is not None else cand_text()), later=later)


NEW_FUNCS = ['opname_partial_fence()', 'opname_partial_gate_aktif()', 'opname_partial_gate_audit()', 'opname_partial_gate_log_protect()']
FN_Q = ("select p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||p.prosecdef::text||'|'||coalesce(p.proconfig::text,'')||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'') "
        "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind in ('f','p') order by 1")
TRG_Q = ("select tg.tgrelid::regclass::text||'.'||tg.tgname||'|'||md5(pg_get_triggerdef(tg.oid)) from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace "
         "where not tg.tgisinternal and n.nspname in ('public','clinic_private') order by 1")
POL_Q = ("select pol.polrelid::regclass::text||'.'||pol.polname||'|'||md5(coalesce(pg_get_expr(pol.polqual,pol.polrelid),'')||coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'')||pol.polcmd::text) from pg_policy pol order by 1")
COL_Q = ("select table_schema||'.'||table_name||'.'||column_name||'|'||data_type||coalesce(column_default,'')||is_nullable from information_schema.columns where table_schema in ('public','clinic_private') order by 1")
CON_Q = "select conrelid::regclass::text||'.'||conname||'|'||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace in ('public'::regnamespace) order by 1"
IDX_Q = "select schemaname||'.'||indexname||'|'||md5(indexdef) from pg_indexes where schemaname in ('public','clinic_private') order by 1"


def digest(db, dbname, q):
    rc, out, err = raw(db, q, dbname); assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def norm(k): return k[7:] if k.startswith('public.') else k


def rollback_sql():
    """ROLLBACK.sql: removes the fence cleanly (no money data is touched by the migration, so nothing to reverse)."""
    return ("-- ROLLBACK PAGAR DARURAT SO PARTIAL: lepas pagar, tabel sakelar/log, dan semua fungsi barunya. Tidak ada data uang yang diubah migrasi ini.\n"
            "-- Jalankan dalam SATU transaksi (begin; ...; commit;). Efek: SO sebagian bisa diposting lagi (perilaku sebelum pagar).\n"
            "set local lock_timeout = '10s';\n"
            "drop trigger if exists a00_opname_partial_fence on public.opname_results;\n"
            "drop function if exists public.opname_partial_fence();\n"
            "drop function if exists public.opname_partial_gate_aktif();\n"
            "drop table if exists public.opname_partial_gate_log;\n"
            "drop table if exists public.opname_partial_gate;\n"
            "drop function if exists public.opname_partial_gate_audit();\n"
            "drop function if exists public.opname_partial_gate_log_protect();\n"
            "do $rb$ begin\n"
            " if to_regclass('public.opname_partial_gate') is not null or to_regclass('public.opname_partial_gate_log') is not null\n"
            "  or to_regprocedure('public.opname_partial_fence()') is not null or to_regprocedure('public.opname_partial_gate_aktif()') is not null\n"
            "  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence') then\n"
            "  raise exception 'PAGAR_SO_PARTIAL_ROLLBACK: objek pagar masih ada';\n"
            " end if;\n"
            "end $rb$;\n")


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b_trg = digest(db, 'before', TRG_Q); b_pol = digest(db, 'before', POL_Q); b_col = digest(db, 'before', COL_Q); b_con = digest(db, 'before', CON_Q); b_idx = digest(db, 'before', IDX_Q)
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k])
    new = sorted(k for k in after if k not in before)
    gone = sorted(k for k in before if k not in after)
    check('IDENTITY: NO existing function changed (definition + definer + config + owner + ACL digest), none removed; post_opname_atomic byte-identical', not changed and not gone, (changed, gone))
    check('IDENTITY: new functions are exactly the 4 pagar functions', new == sorted(NEW_FUNCS), new)
    check('IDENTITY: post_opname_atomic / opname_posting_number / cancel_opname_draft / correct_stock_document / stock_correction_plan / stock_out_fifo / stock_in_fifo / issue_stock_document_recorded / opname_posting_journal byte-identical',
          all(before[k] == after[k] and k in after for k in before if re.match(r'(post_opname_atomic|opname_posting_number|cancel_opname_draft|opname_draft_block_reason|correct_stock_document|preview_stock_document_correction|stock_correction_plan|stock_correction_source|stock_out_fifo|stock_in_fifo|issue_stock_document_recorded|opname_posting_journal|opname_posting_access|guard_posted_opname_source|guard_cancelled_opname_children|guard_opname_posted_status|guard_completed_opname_counts|charge_opname_variance_to_employees|read_opname_price_report|read_opname_price_recap)\(', k)) and any(k.startswith('post_opname_atomic') for k in before), None)
    a_trg = digest(db, 'cand', TRG_Q); a_pol = digest(db, 'cand', POL_Q); a_col = digest(db, 'cand', COL_Q); a_con = digest(db, 'cand', CON_Q); a_idx = digest(db, 'cand', IDX_Q)
    new_trg = sorted(k for k in a_trg if k not in b_trg); gone_trg = sorted(k for k in b_trg if k not in a_trg); chg_trg = sorted(k for k in b_trg if k in a_trg and a_trg[k] != b_trg[k])
    want_trg = sorted(['opname_results.a00_opname_partial_fence', 'opname_partial_gate.opname_partial_gate_audit', 'opname_partial_gate.opname_partial_gate_no_truncate', 'opname_partial_gate.zz_admin_online_write_fence',
                       'opname_partial_gate_log.opname_partial_gate_log_protect', 'opname_partial_gate_log.opname_partial_gate_log_no_truncate', 'opname_partial_gate_log.zz_admin_online_write_fence'])
    check('IDENTITY triggers: only the pagar trigger on opname_results + triggers of the 2 new tables; none removed/changed', new_trg == want_trg and not gone_trg and not chg_trg, (new_trg, gone_trg, chg_trg))
    new_pol = sorted(k for k in a_pol if k not in b_pol); chg_pol = sorted(k for k in b_pol if k in a_pol and a_pol[k] != b_pol[k])
    check('IDENTITY policies: only the Admin Online read fence on the 2 new tables', new_pol == ['opname_partial_gate.admin_online_fence_r', 'opname_partial_gate_log.admin_online_fence_r'] and not chg_pol, (new_pol, chg_pol))
    new_col = sorted(k for k in a_col if k not in b_col); chg_col = sorted(k for k in b_col if k in a_col and a_col[k] != b_col[k])
    check('IDENTITY columns: only columns of the 2 new tables (5 + 8); no existing column changed', len(new_col) == 13 and all(k.startswith(('public.opname_partial_gate.', 'public.opname_partial_gate_log.')) for k in new_col) and not chg_col, (new_col, chg_col))
    new_con = sorted(k for k in a_con if k not in b_con); chg_con = sorted(k for k in b_con if k in a_con and a_con[k] != b_con[k])
    check('IDENTITY constraints: only constraints of the new tables', all(k.startswith(('opname_partial_gate.', 'opname_partial_gate_log.', 'public.opname_partial_gate.')) for k in new_con) and not chg_con and len(new_con) >= 3, (new_con, chg_con))
    new_idx = sorted(k for k in a_idx if k not in b_idx); chg_idx = sorted(k for k in b_idx if k in a_idx and a_idx[k] != b_idx[k])
    check('IDENTITY indexes: only the 2 primary keys of the new tables', len(new_idx) == 2 and all('opname_partial_gate' in k for k in new_idx) and not chg_idx and not [k for k in b_idx if k not in a_idx], (new_idx, chg_idx))
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 85 required)' % (SUITE, len(passes)), ok and len(passes) >= 85, why or 'passes=%d' % len(passes))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'PAGAR_SO_PARTIAL_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed)', twice)
    # ROLLBACK proof on a native clone: candidate + ROLLBACK.sql == before
    clone(db, 'rb'); apply_cand(db, 'rb'); rb = rollback_sql()
    (EVID / 'ROLLBACK.sql').write_text('begin;\n' + rb + 'commit;\n')
    apply(db, 'rb', rb, later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest (definition + ACL + config + owner) equals the pre-candidate chain', r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:8])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes equal the pre-candidate chain', digest(db, 'rb', TRG_Q) == b_trg and digest(db, 'rb', POL_Q) == b_pol and digest(db, 'rb', COL_Q) == b_col and digest(db, 'rb', CON_Q) == b_con and digest(db, 'rb', IDX_Q) == b_idx, None)
    rc, out, err = raw(db, "select to_regclass('public.opname_partial_gate') is null and to_regclass('public.opname_partial_gate_log') is null", 'rb')
    check('ROLLBACK native: tabel sakelar dan log tidak ada lagi', out.strip() == 't', out)
    rc, out, err = raw(db, SMOKE_AFTER_ROLLBACK, 'rb')
    check('ROLLBACK native: SO sebagian memposting lagi (perilaku lama) sesudah rollback', rc == 0 and 'PARTIAL_POSTS_AGAIN' in out, (out + err)[-300:])
    # Admin Online fence verification on the candidate chain
    rc, out, err = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not exists(select 1 from pg_trigger g where g.tgrelid=c.oid and g.tgname='zz_admin_online_write_fence') and c.relname not in ('profiles','user_branches')", 'cand')
    check('Admin Online: every public table (also the 2 new) carries the write fence', out.strip() == '0', out)
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER function lacks deny_admin_online (the new reader has it)', out.strip() == '0', out)
    # the legacy runner and import scripts: static survey (documented in the review brief); here: no script in the repo inserts opname_results
    hits = subprocess.run(['grep', '-rIl', '-E', 'insert +into +(public\\.)?opname_results', 'scripts', 'src', 'supabase/migrations'], cwd=ROOT, capture_output=True, text=True).stdout.split()
    hits = [h for h in hits if h != 'scripts/test-so-partial-pagar-postgres.py' and not h.endswith(CAND)]
    check('SURVEY: only the post_opname_atomic migrations (20261023134000, 20261028150000) insert into opname_results anywhere in migrations/src/scripts (this runner and the candidate only quote the pattern)', sorted(hits) == sorted(['supabase/migrations/20261023134000_opname_atomic_posting.sql', 'supabase/migrations/20261028150000_i02_opname_uniform_variance.sql']), hits)


SMOKE_AFTER_ROLLBACK = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('a6100000-0000-4000-8000-000000000001','{"full_name":"RB owner"}');
update profiles set role='OWNER',is_active=true where id='a6100000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('a6200000-0000-4000-8000-000000000001','RBA','RB klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('a6300000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','RBW','RB gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values('a6400000-0000-4000-8000-000000000001','RB-1','Barang RB','PCS','Persediaan',0,1000);
select public.stock_in_fifo('a6300000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000001',10,100,'fixture','FX-RB',current_date-5,null);
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('a6500000-0000-4000-8000-000000000001','OPO.RB','a6300000-0000-4000-8000-000000000001','x',now()-interval '2 days');
insert into opname_order_items(order_id,item_id) values('a6500000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000001');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a6500000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000001',8,10);
select set_config('request.jwt.claim.sub','a6100000-0000-4000-8000-000000000001',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select case when (public.post_opname_atomic('a6500000-0000-4000-8000-000000000001',current_date,'{}'::jsonb)->>'no_hasil') is not null then 'PARTIAL_POSTS_AGAIN' end;
rollback;
"""


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline (%d failed assertions, %d passed regression assertions that hold on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 40, (rc, len(fails)))
    key = ['S1 SO sebagian 1 barang', 'S2 SO sebagian 30 barang', 'S3 SO sebagian dari daftar otomatis', 'S4d sesudah satu barang', 'S6 setiap peran yang BOLEH', 'S11 insert LANGSUNG ke opname_results']
    check('RED: the core refusal assertions fail on the old chain (partial posts)', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])
    check('RED: global / regression assertions hold on the old chain (S4a, S4b, S5 Kunci, S8, S9 Koreksi)', not any(f.startswith(('S4a', 'S4b', 'S4f', 'S5 Kunci', 'S5 Buka', 'S8 SO sebagian LAMA', 'S9 Koreksi', 'S9 pembatalan')) for f in fails), [f for f in fails if f.startswith(('S4a', 'S4b', 'S5', 'S8', 'S9'))][:6])
    probe = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('a6100000-0000-4000-8000-0000000000a1','{"full_name":"RED owner"}');
update profiles set role='OWNER',is_active=true where id='a6100000-0000-4000-8000-0000000000a1';
insert into branches(id,code,name,type) values('a6200000-0000-4000-8000-0000000000a1','REDA','RED klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('a6300000-0000-4000-8000-0000000000a1','a6200000-0000-4000-8000-0000000000a1','REDW','RED gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values('a6400000-0000-4000-8000-0000000000a1','RED-A','Barang A','PCS','Persediaan',0,6500),('a6400000-0000-4000-8000-0000000000a2','RED-B','Barang B','PCS','Persediaan',0,6500);
select public.stock_in_fifo('a6300000-0000-4000-8000-0000000000a1',x,10,5000,'fixture','FX-'||x,current_date-5,null) from unnest(array['a6400000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a2']::uuid[]) x;
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('a6500000-0000-4000-8000-0000000000a1','OPO.RED','a6300000-0000-4000-8000-0000000000a1','x',now()-interval '2 days');
insert into opname_order_items(order_id,item_id) values('a6500000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a1'),('a6500000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a2');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a6500000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a1',7,10),('a6500000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a2',12,10);
select set_config('request.jwt.claim.sub','a6100000-0000-4000-8000-0000000000a1',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select public.post_opname_atomic('a6500000-0000-4000-8000-0000000000a1',current_date,'{}'::jsonb) is not null;
select 'DEFECT stockA='||(select qty from stock where item_id='a6400000-0000-4000-8000-0000000000a1')||' stockB='||(select qty from stock where item_id='a6400000-0000-4000-8000-0000000000a2')
 ||' opname_moves='||(select count(*) from stock_moves where source='opname')||' journals='||(select count(*) from journal_entries where source='opname')
 ||' beban720010='||coalesce((select sum(l.debit-l.credit) from journal_lines l join coa_accounts c on c.id=l.account_id join journal_entries e on e.id=l.entry_id where c.code='720010' and e.source='opname'),0)
 ||' status='||(select status::text from opname_orders where id='a6500000-0000-4000-8000-0000000000a1')||' results='||(select count(*) from opname_results);
rollback;
"""
    rc, out, err = raw(db, probe, 'red')
    line = [l for l in out.splitlines() if l.startswith('DEFECT')]
    check('RED defect shown on the old chain: a PARTIAL SO (2 listed items) posts: stock 10->7 and 10->12, 2 opname stock moves, 1 net journal (expense 720010 Rp 5.000), status Selesai',
          rc == 0 and bool(line) and 'stockA=7' in line[0] and 'stockB=12' in line[0] and 'journals=1' in line[0] and 'status=Selesai' in line[0], line or err[-400:])


# ------------------------------------------------------------------ differential
DIFF_PRELUDE = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('d1000000-0000-4000-8000-000000000001','{"full_name":"DF owner"}');
update profiles set role='OWNER',is_active=true where id='d1000000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('d2000000-0000-4000-8000-000000000001','DFA','DF klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','DFW','DF gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban selisih','BEBAN','D',false,true),('810004','Pendapatan lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
-- spec: [{layers:[{qty,cost}],master,mode:'locked'|'unlocked'|'reopen',delta,sale,recv,recvcost,drain}]; part = SO sebagian (daftar barang = semua barang kasus)
create function pg_temp.sn(wh uuid,ids uuid[]) returns text language sql as $$
 select md5(concat_ws('#',
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock t where t.warehouse_id=wh and t.item_id=any(ids)),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_layers t where t.item_id=any(ids)),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_moves t where t.item_id=any(ids)),
  (select count(*)::text from public.journal_entries where source='opname'),
  (select count(*)::text from public.opname_results),(select count(*)::text from public.opname_posting_receipts),(select count(*)::text from public.opname_result_items)))$$;
create function pg_temp.runcase(seed int,spec jsonb,part boolean) returns jsonb language plpgsql as $$
declare it jsonb;i int:=0;wh uuid:='d3000000-0000-4000-8000-000000000001';oid uuid:=gen_random_uuid();counts jsonb:='{}';iid uuid;l jsonb;n int;
 r jsonb;err text;ref text;out jsonb;ids uuid[]:='{}';cur numeric;cnt numeric;s0 text;s1 text;nopr0 text;st text;
begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(oid,'OPO.DF.'||seed,wh,'Penghitung',now()-interval '2 days');
 for it in select * from jsonb_array_elements(spec) loop
  i:=i+1;iid:=md5('df-'||seed||'-'||i)::uuid;ids:=ids||iid;
  insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(iid,'DF-'||seed||'-'||i,'Barang DF '||seed||'-'||i,'PCS','Persediaan',(it->>'master')::numeric,1000);
  n:=0;
  for l in select * from jsonb_array_elements(it->'layers') loop
   n:=n+1;perform public.stock_in_fifo(wh,iid,(l->>'qty')::numeric,(l->>'cost')::numeric,'fixture','DF-'||seed||'-'||i||'-'||n,(now() at time zone 'Asia/Jakarta')::date-(10-n),null);
  end loop;
  update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid and source='fixture';
  if (it->>'drain')::boolean then perform public.stock_out_fifo(wh,iid,(select coalesce(sum(qty_left),0) from public.stock_layers where warehouse_id=wh and item_id=iid),'sale','DF-OUT-'||seed||'-'||i,(now() at time zone 'Asia/Jakarta')::date);
   update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid and source_ref='DF-OUT-'||seed||'-'||i;end if;
  insert into public.stock(warehouse_id,item_id,qty) values(wh,iid,0) on conflict do nothing;
  cur:=(select coalesce(sum(qty),0) from public.stock where warehouse_id=wh and item_id=iid);
  cnt:=greatest(cur+(it->>'delta')::numeric,0);
  counts:=counts||jsonb_build_object(iid::text,cnt);
  if part then insert into public.opname_order_items(order_id,item_id) values(oid,iid);end if;
  if it->>'mode' in('locked','reopen') then
   insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(oid,iid,cnt,cur);
   if it->>'mode'='reopen' then
    delete from public.opname_counts where order_id=oid and item_id=iid;
    insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(oid,iid,cnt,cur);
   end if;
  end if;
  if coalesce((it->>'sale')::numeric,0)>0 then perform public.stock_out_fifo(wh,iid,(it->>'sale')::numeric,'sale','DF-SALE-'||seed||'-'||i,(now() at time zone 'Asia/Jakarta')::date);end if;
  if coalesce((it->>'recv')::numeric,0)>0 then perform public.stock_in_fifo(wh,iid,(it->>'recv')::numeric,coalesce((it->>'recvcost')::numeric,100),'terima-permintaan','DF-RECV-'||seed||'-'||i,(now() at time zone 'Asia/Jakarta')::date,null);end if;
 end loop;
 perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000001',true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
 s0:=pg_temp.sn(wh,ids);nopr0:=public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date);
 begin
  r:=public.post_opname_atomic(oid,(now() at time zone 'Asia/Jakarta')::date,counts);ref:=r->>'no_hasil';
 exception when others then get stacked diagnostics st=returned_sqlstate;err:=st||'|'||sqlerrm;
 end;
 if err is not null then
  s1:=pg_temp.sn(wh,ids);
  return jsonb_build_object('seed',seed,'err',err,'snap_same',s0=s1,'nopr_same',nopr0=public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date),
   'stock',(select coalesce(jsonb_agg(s.qty order by array_position(ids,s.item_id)),'[]') from public.stock s where s.warehouse_id=wh and s.item_id=any(ids)));
 end if;
 select jsonb_build_object('seed',seed,'err',null,
  'receipt',r-'bergerak_sejak_hitung'-'result_id'-'journal_ids'-'no_hasil',
  'journal',(select coalesce(jsonb_object_agg(code,net),'{}') from (select a.code,sum(l2.debit-l2.credit) net from public.journal_lines l2 join public.coa_accounts a on a.id=l2.account_id join public.journal_entries e on e.id=l2.entry_id where e.source='opname' and e.source_ref=ref group by a.code) x),
  'journals',(select count(*) from public.journal_entries where source='opname' and source_ref=ref),
  'desc',(select coalesce(jsonb_agg(e.deskripsi order by e.deskripsi),'[]') from public.journal_entries e where e.source='opname' and e.source_ref=ref),
  'ritems',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,x.item_id),'sis',x.qty_sistem,'fis',x.qty_fisik,'sel',x.selisih) order by array_position(ids,x.item_id)),'[]') from public.opname_result_items x join public.opname_results rr on rr.id=x.result_id where rr.no_hasil=ref),
  'moves',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,m.item_id),'q',m.qty,'c',round(m.unit_cost,6),'takes',(select coalesce(sum((t->>'qty')::numeric),0) from jsonb_array_elements(coalesce(m.fifo_takes,'[]')) t)) order by array_position(ids,m.item_id)),'[]') from public.stock_moves m where m.source='opname' and m.source_ref=ref),
  'layers',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,l3.item_id),'in',l3.qty_in,'left',l3.qty_left,'c',round(l3.unit_cost,6),'src',l3.source) order by array_position(ids,l3.item_id),l3.tanggal,l3.created_at,l3.qty_in,l3.unit_cost),'[]') from public.stock_layers l3 where l3.item_id=any(ids)),
  'stock',(select coalesce(jsonb_agg(s.qty order by array_position(ids,s.item_id)),'[]') from public.stock s where s.warehouse_id=wh and s.item_id=any(ids)),
  'status',(select status::text from public.opname_orders where id=oid),
  'nopr_advanced',public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date)<>nopr0,
  'moved',coalesce((r->>'bergerak_sejak_hitung')::int,0)) into out;
 return out;
end$$;
"""


def gen_case_a(seed, rnd):
    items = []
    for _ in range(rnd.randint(1, 4)):
        layers = [dict(qty=rnd.randint(1, 12), cost=rnd.choice([0, 25, 40, 55.5, 100, 120.25, 333])) for _ in range(rnd.randint(0, 3))]
        have = sum(l['qty'] for l in layers)
        role = rnd.choice(['short', 'short', 'zero', 'surplus', 'surplus'])
        if role == 'short' and have == 0: role = 'zero'
        delta = 0 if role == 'zero' else (rnd.randint(1, 7) if role == 'surplus' else -rnd.randint(1, max(1, have)))
        drain = rnd.random() < 0.08
        if drain: layers = [dict(qty=rnd.randint(2, 6), cost=rnd.choice([60, 90]))]; delta = rnd.randint(0, 5)
        items.append(dict(layers=layers, master=rnd.choice([0, 0, 30, 75, 210.5]), mode=rnd.choice(['locked', 'unlocked', 'reopen']), delta=delta, drain=drain, sale=0, recv=0))
    if all(i['delta'] == 0 for i in items): items[0]['delta'] = 1
    return dict(seed=seed, spec=items)


def gen_case_b(seed, rnd):
    items = []
    for _ in range(rnd.randint(1, 3)):
        qty0 = rnd.randint(3, 14); cost = rnd.choice([40, 100, 120])
        mode = rnd.choice(['locked', 'locked', 'reopen', 'unlocked'])
        delta = rnd.randint(-qty0, 6)
        sale = rnd.choice([0, 0, 1, 2, rnd.randint(1, qty0 + 3)])
        recv = rnd.choice([0, 0, 0, rnd.randint(1, 9)])
        items.append(dict(layers=[dict(qty=qty0, cost=cost)], master=0, mode=mode, delta=delta, drain=False, sale=sale, recv=recv, recvcost=rnd.choice([100, 130])))
    return dict(seed=seed, spec=items)


def case_sql(cases, part, gate):
    pre = DIFF_PRELUDE
    if gate == 'off': pre += "update public.opname_partial_gate set enabled=false,note='diff uji';\n"
    return pre + "".join("select 'CASE '||pg_temp.runcase(%d,%s::jsonb,%s)::text;\n" % (c['seed'], "'" + json.dumps(c['spec']).replace("'", "''") + "'", 'true' if part else 'false') for c in cases) + "rollback;\n"


def parse(out):
    d = {}
    for l in out.splitlines():
        if l.startswith('CASE '):
            j = json.loads(l[5:]); d[j['seed']] = j
    return d


def run_diff(db, a):
    rnd = random.Random(20261204)
    cases = [gen_case_a(s, rnd) for s in range(1, 161)] + [gen_case_b(s, rnd) for s in range(1001, 1081)]
    fresh(db)
    clone(db, 'old'); clone(db, 'new'); apply_cand(db, 'new')
    runs = {}
    for tag, dbname, part, gate in (('oldG', 'old', False, 'none'), ('newG_on', 'new', False, 'on'), ('newG_off', 'new', False, 'off'), ('oldP', 'old', True, 'none'), ('newP_off', 'new', True, 'off'), ('newP_on', 'new', True, 'on')):
        rc, out, err = raw(db, case_sql(cases, part, gate), dbname); runs[tag] = parse(out)
        check('DIFF %s: all %d cases executed' % (tag, len(cases)), rc == 0 and len(runs[tag]) == len(cases), (rc, len(runs[tag]), err[-300:]))
    og = runs['oldG']
    posted_g = sum(1 for v in og.values() if not v.get('err')); errs_g = len(og) - posted_g
    for tag in ('newG_on', 'newG_off'):
        bad = [s for s in og if runs[tag].get(s) != og[s]]
        check('DIFF GLOBAL (%s): %d cases (%d posted, %d refused by the old rules) IDENTICAL to the chain without the candidate: outcome, error text, journals, descriptions, result items, moves, FIFO takes, layers, stock, status, receipt, OPR number' % (tag, len(og), posted_g, errs_g),
              not bad and posted_g >= 120, bad[:3])
    op = runs['oldP']
    posted_p = sum(1 for v in op.values() if not v.get('err'))
    bad = [s for s in op if runs['newP_off'].get(s) != op[s]]
    check('DIFF PARTIAL gate OFF: %d partial cases (%d post on the old chain) identical to the old behaviour (kill switch = old behaviour, byte for byte)' % (len(op), posted_p), not bad and posted_p >= 120, bad[:3])
    bad = []; blocked = 0; early = 0; late = 0
    for s, o in op.items():
        n = runs['newP_on'].get(s)
        if not n: bad.append((s, 'missing')); continue
        if not o.get('err'):
            blocked += 1
            if n.get('err') != 'P0001|' + MSG or not n.get('snap_same') or not n.get('nopr_same'): bad.append((s, 'would have posted but was not refused cleanly', n.get('err'), n.get('snap_same'), n.get('nopr_same')))
        else:
            # old refusals raised BEFORE the result row is inserted keep their text; the one raised AFTER the insert ('Harga modal barang ... belum ada', inside the item loop)
            # is now pre-empted by the fence (still a clean refusal, same no-effect guarantee)
            if o['err'].startswith('P0001|Harga modal barang'):
                late += 1
                if n.get('err') != 'P0001|' + MSG or not n.get('snap_same') or not n.get('nopr_same'): bad.append((s, 'late refusal not replaced by the fence', o.get('err'), n.get('err')))
            else:
                early += 1
                if n.get('err') != o.get('err') or not n.get('snap_same'): bad.append((s, 'earlier refusal changed', o.get('err'), n.get('err')))
    check('DIFF PARTIAL gate ON: %d partial cases: the %d that the old chain would have POSTED are refused with OPNAME_PARTIAL_LAPORAN, snapshot (stock, layers, moves, journals, results, receipts) and next OPR number unchanged; %d refused earlier by the old rules keep their old error; %d refused LATE by the old rules (no cost yet, after the result row) now get the fence message' % (len(op), blocked, early, late),
          not bad and blocked >= 120, bad[:3])
    # no case consumed an OPR number when refused; posted cases advance it
    check('DIFF numbering: a refused partial post never advances the OPR number; a posted global advances it', all(v.get('nopr_same') for v in runs['newP_on'].values() if v.get('err')) and all(v.get('nopr_advanced') for v in runs['newG_on'].values() if not v.get('err')), None)


# ------------------------------------------------------------------ mutants
def mutants():
    """(name, [(old, new), ...]) - each old must occur exactly once in the migration text."""
    F = "raise exception 'OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'"
    return [
        ('M01 fence trigger is AFTER INSERT (structural: must run before the row exists)', [("create trigger a00_opname_partial_fence before insert on", "create trigger a00_opname_partial_fence after insert on")]),
        ('M02 fence trigger named so that it runs late (zz_)', [("create trigger a00_opname_partial_fence before insert on", "create trigger zz_opname_partial_fence before insert on"), ("t.tgname='a00_opname_partial_fence' and t.tgenabled='O' and (t.tgtype & 7)=7)\n  or (select min(t.tgname) from pg_trigger t where t.tgrelid='public.opname_results'::regclass and not t.tgisinternal and (t.tgtype & 3)=3)<>'a00_opname_partial_fence'", "t.tgname='zz_opname_partial_fence' and t.tgenabled='O' and (t.tgtype & 7)=7) and false"), ("and t.tgname='a00_opname_partial_fence') then\n  raise exception 'PAGAR_SO_PARTIAL_SOURCE_CHANGED: migrasi sudah terpasang'", "and t.tgname='zz_opname_partial_fence') then\n  raise exception 'PAGAR_SO_PARTIAL_SOURCE_CHANGED: migrasi sudah terpasang'")]),
        ('M03 partial test always true (blocks global too)', [("if exists(select 1 from public.opname_order_items i where i.order_id=new.order_id)\n  and coalesce(", "if true\n  and coalesce(")]),
        ('M04 partial test inverted (blocks only global)', [("if exists(select 1 from public.opname_order_items i where i.order_id=new.order_id)", "if not exists(select 1 from public.opname_order_items i where i.order_id=new.order_id)")]),
        ('M05 partial test ignores the order (any list anywhere makes every order partial)', [("where i.order_id=new.order_id)\n  and coalesce(", "where true)\n  and coalesce(")]),
        ('M06 partial test uses the wrong column (item_id instead of order_id)', [("where i.order_id=new.order_id)\n  and coalesce(", "where i.item_id=new.order_id)\n  and coalesce(")]),
        ('M07 gate ignored (fence always on, kill switch dead)', [("and coalesce((select g.enabled from public.opname_partial_gate g where g.id),true) then", "and true then")]),
        ('M08 gate inverted (fence on only when switched off)', [("and coalesce((select g.enabled from public.opname_partial_gate g where g.id),true) then", "and not coalesce((select g.enabled from public.opname_partial_gate g where g.id),true) then")]),
        ('M09 missing gate row fails OPEN (default false)', [("and coalesce((select g.enabled from public.opname_partial_gate g where g.id),true) then", "and coalesce((select g.enabled from public.opname_partial_gate g where g.id),false) then")]),
        ('M10 message loses the code prefix', [(F, "raise exception 'SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'")]),
        ('M11 message loses the instruction sentence', [("tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'\n   using errcode='P0001'", "tidak bisa disimpan sebagai penyesuaian stok.'\n   using errcode='P0001'")]),
        ('M12 errcode changed (P0002): old app would show the generic text', [("using errcode='P0001', hint=", "using errcode='P0002', hint=")]),
        ('M13 fence function is INVOKER (staff direct insert cannot read the gate)', [("create function public.opname_partial_fence() returns trigger\nlanguage plpgsql security definer set search_path='' as $$", "create function public.opname_partial_fence() returns trigger\nlanguage plpgsql set search_path='' as $$")]),
        ('M14 fence function loses the empty search_path', [("create function public.opname_partial_fence() returns trigger\nlanguage plpgsql security definer set search_path='' as $$", "create function public.opname_partial_fence() returns trigger\nlanguage plpgsql security definer as $$")]),
        ('M15 fence reads old.order_id (null on INSERT: never fires)', [("where i.order_id=new.order_id)\n  and coalesce(", "where i.order_id=old.order_id)\n  and coalesce(")]),
        ('M16 audit: no log row written', [(" insert into public.opname_partial_gate_log(actor,old_enabled,new_enabled,note) values(auth.uid(),old.enabled,new.enabled,new.note);\n", " null;\n")]),
        ('M17 audit: reason not required', [("length(btrim(coalesce(new.note,'')))<3 then", "false then")]),
        ('M18 audit: changed_by not stamped from auth.uid()', [(" new.changed_by:=auth.uid();\n", " new.changed_by:=null;\n")]),
        ('M19 audit: actor missing in the log row', [("values(auth.uid(),old.enabled,new.enabled,new.note);", "values(null,old.enabled,new.enabled,new.note);")]),
        ('M20 gate row can be deleted', [("if tg_op in ('DELETE','TRUNCATE') then", "if tg_op in ('TRUNCATE') then")]),
        ('M21 gate truncate trigger removed', [("create trigger opname_partial_gate_no_truncate before truncate on public.opname_partial_gate for each statement execute function public.opname_partial_gate_audit();\n", "")]),
        ('M22 log row can be updated/deleted (protect trigger removed)', [("create trigger opname_partial_gate_log_protect before update or delete on public.opname_partial_gate_log for each row execute function public.opname_partial_gate_log_protect();\n", "")]),
        ('M23 log truncate trigger removed', [("create trigger opname_partial_gate_log_no_truncate before truncate on public.opname_partial_gate_log for each statement execute function public.opname_partial_gate_log_protect();\n", "")]),
        ('M24 ACL: gate table readable/writable by authenticated (install check disabled too)', [("revoke all on table public.opname_partial_gate from public,anon,authenticated,service_role;", "grant select,update on table public.opname_partial_gate to authenticated;"), ("if has_table_privilege('authenticated','public.opname_partial_gate','SELECT') or has_table_privilege('authenticated','public.opname_partial_gate','UPDATE')\n  or", "if false\n  or")]),
        ('M25 ACL: fence function executable by authenticated (install check disabled too)', [("revoke all on function public.opname_partial_fence() from public,anon,authenticated,service_role;", "grant execute on function public.opname_partial_fence() to authenticated;"), ("if has_function_privilege('authenticated','public.opname_partial_fence()','EXECUTE') or has_function_privilege('anon','public.opname_partial_fence()','EXECUTE')\n  or", "if false\n  or")]),
        ('M26 reader: no Admin Online guard', [(" perform admin_online_private.deny_admin_online();\n return coalesce((select g.enabled", " return coalesce((select g.enabled")]),
        ('M27 reader: inverted answer', [(" return coalesce((select g.enabled from public.opname_partial_gate g where g.id),true);\nend$$;\nrevoke all on function public.opname_partial_gate_aktif()", " return not coalesce((select g.enabled from public.opname_partial_gate g where g.id),true);\nend$$;\nrevoke all on function public.opname_partial_gate_aktif()")]),
        ('M28 reader: missing row reported as OFF', [(" return coalesce((select g.enabled from public.opname_partial_gate g where g.id),true);\nend$$;\nrevoke all on function public.opname_partial_gate_aktif()", " return coalesce((select g.enabled from public.opname_partial_gate g where g.id),false);\nend$$;\nrevoke all on function public.opname_partial_gate_aktif()")]),
        ('M29 reader: anon may execute (install check disabled too)', [("revoke all on function public.opname_partial_gate_aktif() from public,anon,service_role;", "revoke all on function public.opname_partial_gate_aktif() from public,service_role;"), ("or has_function_privilege('anon','public.opname_partial_gate_aktif()','EXECUTE') then", "then")]),
        ('M30 reader: authenticated may not execute (app cannot read the state)', [("grant execute on function public.opname_partial_gate_aktif() to authenticated;", "revoke execute on function public.opname_partial_gate_aktif() from authenticated;"), ("or not has_function_privilege('authenticated','public.opname_partial_gate_aktif()','EXECUTE')", "or false")]),
        ('M31 table: seed row starts OFF (install check disabled too)', [("values(true,true,'Pagar darurat SO partial dipasang (bawaan menyala)');", "values(true,false,'Pagar darurat SO partial dipasang (bawaan menyala)');"), ("or not (select enabled from public.opname_partial_gate where id) then", "then")]),
        ('M32 table: id check removed (a second row can be added)', [(" id boolean primary key default true check (id),", " id boolean primary key default true,")]),
        ('M33 table: no RLS on the gate table (install must still pass; suite must notice)', [("alter table public.opname_partial_gate enable row level security;\n", "")]),
        ('M34 Admin Online fence missing on the 2 new tables', [("foreach t in array array['opname_partial_gate','opname_partial_gate_log'] loop", "foreach t in array array[]::text[] loop")]),
        ('M35 gate id change not refused', [("if new.id is distinct from old.id then\n  raise exception 'Identitas sakelar pagar SO partial tidak boleh diubah.' using errcode='42501';\n end if;\n", "")]),
        ('M36 table default enabled=false', [(" enabled boolean not null default true,", " enabled boolean not null default false,")]),
        ('M37 fence also trusts a null order_id as global (coalesce)', [("where i.order_id=new.order_id)\n  and coalesce(", "where i.order_id=coalesce(new.order_id,i.order_id) and false)\n  and coalesce(")]),
        ('M38 post_opname_atomic touched by the migration (install check disabled too)', [("do $check$\nbegin\n", "do $check$\nbegin\n execute replace(pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure),'perform admin_online_private.deny_admin_online();','/* opname_partial */ perform admin_online_private.deny_admin_online();');\n"), ("if position('opname_partial' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 then", "if false then")]),
    ]


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, why = run_suite(db, 'ctl', SUITE)
    check('CONTROL: unmutated candidate passes the suite (%d assertions)' % len(passes), ok, why)
    want = len(passes)
    only = os.environ.get('SP_ONLY', '').split(',') if os.environ.get('SP_ONLY') else None
    killed = 0; total = 0; detail = {}
    for name, edits in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad_anchor = [o[:60] for o, n in edits if base.count(o) != 1]
        if bad_anchor:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, bad_anchor); detail[name] = dict(killed=False, why='anchor'); continue
        mutated = base
        for o, n in edits: mutated = mutated.replace(o, n)
        clone(db, 'mut')
        try:
            apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            killed += 1; detail[name] = dict(killed=True, how='apply-fails', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT ' + name + ' -> killed (does not even apply: %s)' % str(e)[:100].replace('\n', ' '), True); continue
        ok, passes, why = run_suite(db, 'mut', SUITE)
        dead = not ok or len(passes) < want
        killed += dead
        detail[name] = dict(killed=dead, how='suite' if dead else 'SURVIVED', why=why[:160])
        check('MUTANT ' + name + ' -> %s' % ('KILLED: ' + why[:100] if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, why)
    check('MUTANTS killed %d / %d (>= 20 required)' % (killed, total), killed == total and (total >= 20 or only is not None))
    (EVID / 'mutants-detail.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ concurrency
CONC_FIX = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('cc100000-0000-4000-8000-000000000001','{"full_name":"CC owner"}');
update profiles set role='OWNER',is_active=true where id='cc100000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('cc200000-0000-4000-8000-000000000001','CCA','CC klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('cc300000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','CCW','CC gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) select ('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'CC-'||i,'Barang CC '||i,'PCS','Persediaan',0,1000 from generate_series(1,12) i;
select public.stock_in_fifo('cc300000-0000-4000-8000-000000000001',('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,10,100,'fixture','FX-CC-'||i,current_date-5,null) from generate_series(1,12) i;
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) select ('cc500000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'OPO.CC.'||i,'cc300000-0000-4000-8000-000000000001','x',now()-interval '2 days' from generate_series(1,8) i;
commit;
"""
W = 'cc300000-0000-4000-8000-000000000001'
OWN = "select set_config('request.jwt.claim.sub','cc100000-0000-4000-8000-000000000001',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);"
it_ = lambda i: "cc400000-0000-4000-8000-0000000000%02d" % i
od_ = lambda i: "cc500000-0000-4000-8000-0000000000%02d" % i


def run_conc(db, a):
    fresh(db)
    clone(db, 'conc'); apply_cand(db, 'conc')
    rc, out, err = raw(db, CONC_FIX, 'conc'); assert rc == 0, err
    sq = lambda i: q1(db, 'conc', f"select qty::numeric(20,4)::text from stock where warehouse_id='{W}' and item_id='{it_(i)}'")
    lock = lambda o, i, q: raw(db, f"insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('{od_(o)}','{it_(i)}',{q},10);", 'conc')
    post = lambda o, i, q: f"select public.post_opname_atomic('{od_(o)}',current_date,'{{\"{it_(i)}\":{q}}}'::jsonb);"
    # 1. two sessions post the same PARTIAL order at the same time: both refused, nothing written, no OPR number used
    raw(db, f"insert into opname_order_items(order_id,item_id) values('{od_(1)}','{it_(1)}');", 'conc'); lock(1, 1, 8)
    n0 = q1(db, 'conc', "select public.opname_posting_number('OPR',current_date)")
    a1 = Sess(db, 'conc', OWN + "begin; /* conc-hold1 */ " + post(1, 1, 8).replace('select', 'select', 1) + " commit;")
    b1 = Sess(db, 'conc', OWN + "begin; " + post(1, 1, 8) + " commit;")
    ra, rb = a1.done(), b1.done()
    check('CONC 1 two sessions post the same partial SO at once: both refused (OPNAME_PARTIAL_LAPORAN), stock 10, no result, no journal, OPR number unchanged',
          ra[0] != 0 and rb[0] != 0 and 'OPNAME_PARTIAL_LAPORAN' in ra[2] and 'OPNAME_PARTIAL_LAPORAN' in rb[2] and sq(1) == '10.0000'
          and q1(db, 'conc', f"select count(*) from opname_results where order_id='{od_(1)}'") == '0' and q1(db, 'conc', "select count(*) from journal_entries where source='opname'") == '0'
          and q1(db, 'conc', "select public.opname_posting_number('OPR',current_date)") == n0, (ra[2][-150:], rb[2][-150:], sq(1)))
    # 2. the list is emptied by session A (holds the order lock through the item trigger) while B posts: B waits, then sees NO list -> posts as a global SO
    raw(db, f"insert into opname_order_items(order_id,item_id) values('{od_(2)}','{it_(2)}');", 'conc'); lock(2, 2, 7)
    a2 = Sess(db, 'conc', f"begin; delete from opname_order_items where order_id='{od_(2)}'; /* conc-hold2 */ select pg_sleep(2.5); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold2')
    b2 = Sess(db, 'conc', OWN + "/* conc-post2 */ " + post(2, 2, 7))
    ok2 = waiting(db, 'conc', 'conc-post2')
    ra, rb = a2.done(), b2.done()
    check('CONC 2 list emptied while a post waits on the order lock: the post waits, then decides by the list AT POSTING TIME (empty -> global, posts as today): stock 10 -> 7',
          ok1 and ok2 and ra[0] == 0 and rb[0] == 0 and sq(2) == '7.0000' and q1(db, 'conc', f"select count(*) from opname_results where order_id='{od_(2)}'") == '1', (ok1, ok2, ra[2][-150:], rb[2][-200:], sq(2)))
    # 3. an item is ADDED to a global SO (with a locked count) while the post waits: the post waits, then is refused
    lock(3, 3, 6)
    a3 = Sess(db, 'conc', f"begin; insert into opname_order_items(order_id,item_id) values('{od_(3)}','{it_(3)}'); /* conc-hold3 */ select pg_sleep(2.5); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold3')
    b3 = Sess(db, 'conc', OWN + "/* conc-post3 */ " + post(3, 3, 6))
    ok2 = waiting(db, 'conc', 'conc-post3')
    ra, rb = a3.done(), b3.done()
    check('CONC 3 item added to the list while a post waits: the post waits, then is refused (now partial); stock stays 10, no result',
          ok1 and ok2 and ra[0] == 0 and rb[0] != 0 and 'OPNAME_PARTIAL_LAPORAN' in rb[2] and sq(3) == '10.0000' and q1(db, 'conc', f"select count(*) from opname_results where order_id='{od_(3)}'") == '0', (ok1, ok2, rb[2][-200:], sq(3)))
    # 4. the gate is flipped OFF by session A (uncommitted) while B posts a partial SO: B does not wait (plain read), still sees ON -> refused; after A commits a new post succeeds
    raw(db, f"insert into opname_order_items(order_id,item_id) values('{od_(4)}','{it_(4)}');", 'conc'); lock(4, 4, 9)
    a4 = Sess(db, 'conc', "begin; update opname_partial_gate set enabled=false,note='konkurensi uji'; /* conc-hold4 */ select pg_sleep(2.5); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold4')
    t0 = time.time(); rb4 = Sess(db, 'conc', OWN + post(4, 4, 9)).done(); dt = time.time() - t0
    ra4 = a4.done()
    check('CONC 4 gate flipped OFF (uncommitted) while a partial post runs: the post does NOT wait for the switch (%.2fs) and is refused; flip committed' % dt,
          ok1 and ra4[0] == 0 and rb4[0] != 0 and 'OPNAME_PARTIAL_LAPORAN' in rb4[2] and dt < 2.0 and q1(db, 'conc', "select enabled::text from opname_partial_gate") == 'false', (ok1, dt, rb4[2][-150:]))
    rb4b = Sess(db, 'conc', OWN + post(4, 4, 9)).done()
    check('CONC 4b after the OFF flip committed, the same partial post succeeds (kill switch live for new transactions): stock 10 -> 9', rb4b[0] == 0 and sq(4) == '9.0000', (rb4b[2][-150:], sq(4)))
    raw(db, "update opname_partial_gate set enabled=true,note='nyalakan lagi konkurensi';", 'conc')
    # 5. partial post refused while a sale holds the stock row: no deadlock, the sale completes, the post is refused
    raw(db, f"insert into opname_order_items(order_id,item_id) values('{od_(5)}','{it_(5)}');", 'conc'); lock(5, 5, 8)
    a5 = Sess(db, 'conc', f"begin; select public.stock_out_fifo('{W}','{it_(5)}',3,'sale','CC-SALE-5',current_date); /* conc-hold5 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold5')
    b5 = Sess(db, 'conc', OWN + "/* conc-post5 */ " + post(5, 5, 8))
    ra, rb = a5.done(), b5.done()
    check('CONC 5 partial post while a sale is in flight on the same item: sale completes (stock 7), post refused, no deadlock, trial balance zero',
          ok1 and ra[0] == 0 and rb[0] != 0 and 'OPNAME_PARTIAL_LAPORAN' in rb[2] and sq(5) == '7.0000' and q1(db, 'conc', "select coalesce(sum(debit-credit),0)=0 from journal_lines") == 't', (ok1, ra[2][-150:], rb[2][-150:], sq(5)))
    check('CONC after all races: every stock row equals its layers', q1(db, 'conc', "select count(*) from stock s where greatest(s.qty,0)<>(select coalesce(sum(l.qty_left),0) from stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id)") == '0', None)


# ------------------------------------------------------------------ neighbours
NEIGH = ['test-opname-posting-postgres.py', 'test-opname-posting-native-postgres.py', 'test-opname-cancel-postgres.py', 'test-f1-opname-akun-selisih-postgres.py',
         'test-so-surplus-hpp-postgres.py', 'test-so-kasbon-neto-postgres.py', 'test-cegah-selisih-so-postgres.py', 'test-koreksi-so-per-baris-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('SP_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine origin/main worktree given (SP_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
    only = os.environ.get('SP_NEIGH', '').split(',') if os.environ.get('SP_NEIGH') else None
    for nb in NEIGH:
        if only and nb not in only: continue
        res = {}
        for tag, tree in (('without', base_tree), ('with', str(ROOT))):
            r = subprocess.run([sys.executable, '-I', str(Path(tree) / 'scripts' / nb), '--pg-bin', a.pg_bin], capture_output=True, text=True, cwd=tree)
            lines = r.stdout.splitlines() + r.stderr.splitlines()
            res[tag] = (r.returncode, [l for l in lines if l.startswith(('FAIL', 'SUMMARY')) or 'passed' in l][-300:])
        fails = lambda t: sorted(l for l in res[t][1] if l.startswith('FAIL'))
        only_with = sorted(set(fails('with')) - set(fails('without')))
        check('NEIGHBOUR %s: rc without=%s with=%s; FAIL lines only with the candidate: %d' % (nb, res['without'][0], res['with'][0], len(only_with)), not only_with and res['with'][0] == res['without'][0],
              dict(only_with=only_with[:6], summary_with=res['with'][1][-3:], summary_without=res['without'][1][-3:]))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--attach', help='dev only: socket dir of a running cluster that already holds tpl_base (chain WITHOUT the candidate)')
    for k in ('baseline', 'diff', 'mutations', 'conc', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_diff if a.diff else run_mutations if a.mutations else run_conc if a.conc else run_neighbours if a.neighbours else run_green
    if a.attach:
        global fresh
        fresh = lambda db: None
        class Attached:
            as_user = []; root = Path(a.attach); psql = str(Path(a.pg_bin) / 'psql')
            def sql(self, source):
                r = subprocess.run([self.psql, '-X', '-qAt', '-h', str(self.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=source, text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
                if r.returncode: raise RuntimeError(r.stderr + r.stdout)
                return r.stdout.strip()
        fn(Attached(), a)
    else:
        with NativePostgres(a.pg_bin) as db:
            fn(db, a)
    if a.json:
        Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, candidate=CAND, skipped_data_fix_migrations=SKIPPED, results=RESULTS), indent=1, ensure_ascii=False))
    fails = [r for r in RESULTS if r['status'] == 'FAIL']
    print('SUMMARY mode=%s pass=%d fail=%d' % (fn.__name__, len(RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
