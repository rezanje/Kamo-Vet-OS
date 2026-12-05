#!/usr/bin/env python3
"""SO-KURANG-TANPA-HPP (migrasi *_so_kurang_tanpa_hpp.sql): SO lolos bila baris selisih kurang bernilai HPP 0 (sementara, permintaan Mba Anisa).
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-kurang-tanpa-hpp-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --neighbours]
  (default)     chain + candidate: SQL suite supabase/tests/so_kurang_tanpa_hpp.sql, IDENTITY (exactly 3 functions changed + 1 new function; nothing else: triggers,
                policies, columns, constraints, indexes, relations), the 3 patched functions have the SAME md5 as production (drift gate), second application fails
                closed, ROLLBACK proof (docs/rollback/...ROLLBACK.sql restores every function digest), DIFFERENTIAL (scenarios without a zero-cost shortage give identical
                digests on the chain WITHOUT and WITH the candidate), Admin Online guards.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED) on the zero-cost assertions while the unchanged-behaviour assertions hold.
  --mutations   every mutant of the candidate in a cloned database must be killed (apply-time install check or suite).
  --neighbours  existing opname suites (F1 runner, SQL suites) on a pristine origin/main worktree (SK_BASE_TREE) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, hashlib, importlib.util, json, os, re, subprocess, sys, tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
CANDFILE = sorted(MIGRATIONS.glob('*_so_kurang_tanpa_hpp.sql'))[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_kurang_tanpa_hpp.sql'
ROLLBACK_FILE = ROOT / 'docs/rollback/2026-12-05-so-kurang-tanpa-hpp-ROLLBACK.sql'
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS

# md5 of pg_get_functiondef on PRODUCTION (captured 2026-12-05 before the change): the native chain must reproduce them exactly (no drift between repo and hosted).
HOSTED_MD5 = {'post_opname_atomic(uuid,date,jsonb)': '0043c6c343ed5c0dc6e7fc07c1cc1ce9', 'capture_opname_price_report()': 'd9308b8a4450d925df1e52d599f08e37',
              'opname_selisih_langsung(uuid)': '961e16e578fc9865e954dcb9c115bb05'}
CHANGED = sorted(HOSTED_MD5)
NEWFN = ['read_opname_tanpa_harga(uuid)']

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


def build_chain(db):
    """Chain = every migration numbered BEFORE the candidate."""
    tmp = Path(tempfile.mkdtemp(prefix='skchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND: (tmp / 'supabase/migrations' / f.name).symlink_to(f)
        old = bp.fixture.ROOT
        bp.fixture.ROOT = tmp
        try: bp.fixture.DisposablePostgres.bootstrap(Hook(db))
        finally: bp.fixture.ROOT = old
    finally:
        for f in (tmp / 'supabase/migrations').glob('*'): f.unlink()
        (tmp / 'supabase/migrations').rmdir()
        for f in (tmp / 'supabase/tests/fixtures').glob('*'): f.unlink()
        (tmp / 'supabase/tests/fixtures').rmdir(); (tmp / 'supabase/tests').rmdir(); (tmp / 'supabase').rmdir(); tmp.rmdir()


def fresh(db):
    build_chain(db)
    db.sql(PRELUDE)
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()
def apply_cand(db, name, text=None): apply(db, name, text if text is not None else cand_text(), later=False)


FN_Q = ("select p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||p.prosecdef::text||'|'||coalesce(p.proconfig::text,'')||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'') "
        "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind in ('f','p') order by 1")
TRG_Q = ("select tg.tgrelid::regclass::text||'.'||tg.tgname||'|'||md5(pg_get_triggerdef(tg.oid)) from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace "
         "where not tg.tgisinternal and n.nspname in ('public','clinic_private') order by 1")
POL_Q = "select pol.polrelid::regclass::text||'.'||pol.polname||'|'||md5(coalesce(pg_get_expr(pol.polqual,pol.polrelid),'')||coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'')||pol.polcmd::text) from pg_policy pol order by 1"
COL_Q = "select table_schema||'.'||table_name||'.'||column_name||'|'||data_type||coalesce(column_default,'')||is_nullable from information_schema.columns where table_schema in ('public','clinic_private') order by 1"
CON_Q = "select conrelid::regclass::text||'.'||conname||'|'||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace in ('public'::regnamespace) order by 1"
IDX_Q = "select schemaname||'.'||indexname||'|'||md5(indexdef) from pg_indexes where schemaname in ('public','clinic_private') order by 1"
REL_Q = "select c.oid::regclass::text||'|'||c.relkind::text||'|'||c.relrowsecurity::text||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','clinic_private') order by 1"
OTHERS = dict(trg=TRG_Q, pol=POL_Q, col=COL_Q, con=CON_Q, idx=IDX_Q, rel=REL_Q)


def digest(db, dbname, q):
    rc, out, err = raw(db, q, dbname); assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def norm(k): return k[7:] if k.startswith('public.') else k


def suite_text(sections='all'):
    return "select set_config('so.sections','%s',false);\n" % sections + (TESTS / SUITE).read_text()


def run_sql_suite(db, dbname, sections='all'):
    rc, out, err = raw(db, suite_text(sections), dbname)
    passes = [re.sub(r'^.*BP_PASS ', '', l) for l in err.splitlines() if 'BP_PASS ' in l]
    fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    errs = [l for l in err.splitlines() if l.startswith('ERROR')]
    return rc == 0 and not fails, passes, fails, (errs[0] if errs else '')[:300]


def digests_of(passes): return {p.split(' DIGEST ')[0]: p.split(' DIGEST ')[1] for p in passes if ' DIGEST ' in p}


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b = {n: digest(db, 'before', q) for n, q in OTHERS.items()}
    check('DRIFT: md5 of the 3 patched functions on the repo chain == md5 on PRODUCTION (captured before the change)',
          all(before[k].split('|')[0] == v for k, v in HOSTED_MD5.items()), {k: before[k].split('|')[0] for k in HOSTED_MD5})
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k])
    new = sorted(k for k in after if k not in before)
    gone = sorted(k for k in before if k not in after)
    check('IDENTITY: exactly post_opname_atomic, capture_opname_price_report, opname_selisih_langsung changed; none removed', changed == CHANGED and not gone, (changed, gone))
    check('IDENTITY: the only new function is read_opname_tanpa_harga(uuid)', new == NEWFN, new)
    check('IDENTITY: ACL / definer / config / owner of the 3 changed functions equal the old ones (only the body differs)',
          all(before[k].split('|', 1)[1] == after[k].split('|', 1)[1] for k in CHANGED), [k for k in CHANGED if before[k].split('|', 1)[1] != after[k].split('|', 1)[1]])
    check('IDENTITY: stock_out_fifo / stock_in_fifo / issue_stock_document_recorded / opname_surplus_cost / opname_posting_journal / post_inventory_adjustment_atomic / stock_correction_plan / opname_force_run / opname_variance_charge_basis byte-identical',
          all(before[k] == after[k] for k in before if re.match(r'(stock_out_fifo|stock_in_fifo|issue_stock_document_recorded|opname_surplus_cost|opname_posting_journal|post_inventory_adjustment_atomic|stock_correction_plan|opname_force_run|opname_variance_charge_basis|opname_hitung_langsung|read_opname_price_report)\(', k)),
          None)
    a_ = {n: digest(db, 'cand', q) for n, q in OTHERS.items()}
    check('IDENTITY: triggers, policies, columns, constraints, indexes, relations (RLS + table ACL) identical to the chain without the candidate (no schema change, no new table)', a_ == b, [n for n in b if a_[n] != b[n]])
    ok, passes, fails, err = run_sql_suite(db, 'cand')
    check('SQL suite %s GREEN: %d assertions passed (>= 60 required), %d failed' % (SUITE, len(passes), len(fails)), ok and len(passes) >= 60, (fails[:5], err))
    dc = digests_of(passes)
    clone(db, 'base_run')
    okb, passes_b, fails_b, errb = run_sql_suite(db, 'base_run', 'C,G,Z')
    db_ = digests_of(passes_b)
    check('DIFFERENTIAL: scenarios WITHOUT a zero-cost shortage (multi-layer FIFO shortage + surplus, master-priced zero layer, priced shortage, surplus without price) give identical digests (receipt minus new keys, price report rows, snapshot, journals, stock moves, stock) on the chain WITHOUT and WITH the candidate: %d/%d'
          % (sum(1 for k in dc if db_.get(k) == dc[k]), len(dc)), len(dc) >= 4 and all(db_.get(k) == dc[k] for k in dc), dict(base=db_, cand=dc, err=errb))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'SO_KURANG_TANPA_HPP_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed)', twice)
    clone(db, 'rb'); apply_cand(db, 'rb')
    apply(db, 'rb', ROLLBACK_FILE.read_text(), later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native (docs/rollback/...ROLLBACK.sql): every function digest (definition + ACL + config + owner) equals the pre-candidate chain, read_opname_tanpa_harga gone',
          r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:6])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes, relations equal the pre-candidate chain', all(digest(db, 'rb', q) == b[n] for n, q in OTHERS.items()), None)
    okr, pr, fr, er = run_sql_suite(db, 'rb', 'A,B,Z')
    check('ROLLBACK native: the rejection is back (zero-cost shortage refused again: baseline suite RED on its A/B assertions after rollback)', not okr and len(fr) >= 10, (len(fr), er))
    rc, out, err = raw(db, "select guard_all||'/'||fence_all from (select admin_online_private.guard_all() guard_all, admin_online_private.fence_all() fence_all) x", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and p.proname='read_opname_tanpa_harga' and p.prosrc not like '%deny_admin_online%'", 'cand')
    check('Admin Online: the new SECURITY DEFINER reader calls deny_admin_online', out.strip() == '0', out)


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, suite_text('all'), 'red')
    passes = [re.sub(r'^.*BP_PASS ', '', l) for l in err.splitlines() if 'BP_PASS ' in l]
    fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline (%d failed assertions, %d assertions hold on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 40, (rc, len(fails), err[-200:]))
    key = ['A1 ', 'A7 ', 'B1 ', 'B3 ', 'F1 ', 'F2 ', 'F6 ', 'H1 ', 'J1 ', 'K1 ']
    check('RED: the core assertions fail on the old chain', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])
    keep = ['C1 ', 'C3 ', 'E1 ', 'E2 ', 'E3 ', 'G2 ', 'I1 ', 'F4 ']
    check('RED: unchanged-behaviour assertions (priced shortage journal, invalid-cost refusal, surplus layer, adjustment refusal, priced preview row) already hold on the old chain', all(any(p.startswith(k) for p in passes) for k in keep), [k for k in keep if not any(p.startswith(k) for p in passes)])


def mutants():
    def m(name, *edits): return (name, list(edits))
    P = 'short_unpriced:=short_unpriced||jsonb_build_array(jsonb_build_object('
    return [
        m('M01 zero-cost line not recorded (receipt and snapshot lists stay empty)', ("if cost=0 then short_unpriced:=short_unpriced||", "if false then short_unpriced:=short_unpriced||")),
        m('M02 recorded qty has the wrong sign', ("'qty',-r.selisih,'gudang',wh.name", "'qty',r.selisih,'gudang',wh.name")),
        m('M03 recorded gudang is the code, not the name', ("'gudang',wh.name", "'gudang',wh.code")),
        m('M04 recorded unit missing', ("'unit',r.unit,'qty',-r.selisih", "'unit',null,'qty',-r.selisih")),
        m('M05 recorded name replaced by item code', ("jsonb_build_object('item_id',r.item_id,'name',r.name,'unit',r.unit", "jsonb_build_object('item_id',r.item_id,'name',r.item_id::text,'unit',r.unit")),
        m('M06 receipt does not carry the list', ("'bergerak_sejak_hitung',jsonb_array_length(moved),'shortage_unpriced',short_unpriced);", "'bergerak_sejak_hitung',jsonb_array_length(moved),'shortage_unpriced','[]'::jsonb);")),
        m('M07 snapshot does not carry the list', ("'sejak_hitung',moved,'shortage_unpriced',short_unpriced,'shortage_zero_cost_rule'", "'sejak_hitung',moved,'shortage_unpriced','[]'::jsonb,'shortage_zero_cost_rule'")),
        m('M08 snapshot rule marker wrong', ("'lolos-sementara-v1'),je);", "'lolos-sementara-v2'),je);")),
        m('M09 price report says nothing special for zero cost (sumber_nilai_modal)', ("'sumber_nilai_modal',case when v_item.selisih<0 and v_issue_cost=0 then", "'sumber_nilai_modal',case when v_item.selisih<0 and v_issue_cost<0 then")),
        m('M10 price report sumber_modal not special for zero cost', ("'sumber_modal',case when v_item.selisih<0 and v_issue_cost=0 then", "'sumber_modal',case when v_item.selisih<0 and v_issue_cost<0 then")),
        m('M11 price report marks EVERY shortage as unpriced', ("'sumber_nilai_modal',case when v_item.selisih<0 and v_issue_cost=0 then", "'sumber_nilai_modal',case when v_item.selisih<0 and v_issue_cost>=0 then")),
        m('M12 preview still lists posting rejection', ("v_info:=v_info||to_jsonb(format('%s barang kurang", "v_alasan:=v_alasan||to_jsonb(format('%s barang kurang")),
        m('M13 preview notice never emitted', ("if (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_info:=", "if false and (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_info:=")),
        m('M14 preview notice not exposed', ("'peringatan_posting',v_info)", "'peringatan_posting','[]'::jsonb)")),
        m('M15 preview notice counts surplus too', ("(v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_info:=v_info||to_jsonb(format('%s barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti',(v_sum->>'jumlah_hpp_kosong_kurang')::int))",
                                            "(v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_info:=v_info||to_jsonb(format('%s barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti',(v_sum->>'jumlah_hpp_kosong_kurang')::int+(v_sum->>'jumlah_hpp_kosong_lebih')::int))")),
        m('M16 reader skips branch access', ("if v_branch is null or not public.user_can_access_branch(v_branch) then", "if v_branch is null then")),
        m('M17 reader skips Admin Online denial (token kept in a comment)', ("perform admin_online_private.deny_admin_online();\n if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or p_order_id is null then",
                                                                           "-- deny_admin_online removed\n if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or p_order_id is null then")),
        m('M18 reader skips the active-profile check', ("if not exists(select 1 from public.profiles where id=auth.uid() and is_active) then", "if false then")),
        m('M19 reader hides selisih lebih', ("'lebih',case when jsonb_typeof(v_receipt->'surplus_unpriced')='array' then v_receipt->'surplus_unpriced' else '[]'::jsonb end", "'lebih','[]'::jsonb")),
        m('M20 reader returns surplus list as kurang', ("'kurang',case when jsonb_typeof(v_receipt->'shortage_unpriced')='array' then v_receipt->'shortage_unpriced' else '[]'::jsonb end", "'kurang',case when jsonb_typeof(v_receipt->'surplus_unpriced')='array' then v_receipt->'surplus_unpriced' else '[]'::jsonb end")),
        m('M21 reader returns an empty object instead of null for unposted SO', ("if v_receipt is null then return null;end if;", "if v_receipt is null then return '{}'::jsonb;end if;")),
        m('M22 reader gudang is the branch id', ("'no_hasil',v_hasil,'gudang',v_wh,", "'no_hasil',v_hasil,'gudang',v_branch,")),
        m('M23 reader ACL widened to anon (install check kills it at apply)', ("grant execute on function public.read_opname_tanpa_harga(uuid) to authenticated;", "grant execute on function public.read_opname_tanpa_harga(uuid) to authenticated, anon;")),
        m('M24 old rejection text restored (install check kills it at apply)', ("   if cost=0 then short_unpriced:=", "   if cost=0 and false then raise exception 'Harga modal barang % belum ada',r.name;end if;\n   if cost=0 then short_unpriced:=")),
    ]


# Mutants whose removed guard is duplicated by a SECOND guard that raises the same message on the same input (proven by the suite itself staying green AND J9 passing on the mutant).
EQUIVALENT = {'M18': 'public.user_can_access_branch() already requires an ACTIVE profile and raises the same refusal, so the redundant explicit check cannot change any outcome (J9 passes on the mutant)'}


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, fails, err = run_sql_suite(db, 'ctl')
    check('CONTROL: unmutated candidate passes the whole suite (%d assertions)' % len(passes), ok, (fails[:3], err))
    only = os.environ.get('SK_ONLY', '').split(',') if os.environ.get('SK_ONLY') else None
    killed = total = 0; detail = {}
    for name, edits in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad = [e[0][:70] for e in edits if base.count(e[0]) != 1]
        if bad:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, bad); detail[name] = dict(killed=False, how='ANCHOR', why=str(bad)); continue
        mutated = base
        for e in edits: mutated = mutated.replace(e[0], e[1])
        clone(db, 'mut')
        try: apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            killed += 1; detail[name] = dict(killed=True, how='apply-fails(CRASH)', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT ' + name + ' -> killed by the migration install check (does not apply: %s)' % str(e)[:90].replace('\n', ' '), True); continue
        ok, passes, fails, err = run_sql_suite(db, 'mut')
        dead = not ok
        if not dead and any(name.startswith(e) for e in EQUIVALENT):
            killed += 1; detail[name] = dict(killed=True, how='EQUIVALENT', why=EQUIVALENT[next(e for e in EQUIVALENT if name.startswith(e))])
            check('MUTANT ' + name + ' -> EQUIVALENT (suite green, proven: %s)' % detail[name]['why'], True); continue
        killed += dead
        detail[name] = dict(killed=dead, how='suite' if dead else 'SURVIVED', why=(fails[0] if fails else err)[:160])
        check('MUTANT ' + name + ' -> %s' % ('KILLED: ' + (fails[0] if fails else err)[:90] if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, (fails[:2], err))
    check('MUTANTS killed %d / %d' % (killed, total), killed == total and (total >= 20 or only is not None))
    (ROOT / 'supabase/tests/.so_kurang_tanpa_hpp_mutants.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False)) if os.environ.get('SK_WRITE') else None


NEIGH = ['test-f1-opname-akun-selisih-postgres.py', 'test-so-surplus-hpp-postgres.py', 'test-opname-posting-postgres.py', 'test-cegah-selisih-so-postgres.py', 'test-so-kasbon-neto-postgres.py', 'test-f2-beban-selisih-karyawan-postgres.py',
         'test-so-partial-pagar-postgres.py', 'test-so-pagar-tambal-postgres.py', 'test-so-partial-laporan-postgres.py', 'test-so-petugas-postgres.py', 'test-koreksi-so-per-baris-postgres.py', 'test-so-force-reversal-postgres.py', 'test-so-selisih-langsung-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('SK_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine origin/main worktree given (SK_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
    only = os.environ.get('SK_NEIGH', '').split(',') if os.environ.get('SK_NEIGH') else None
    for nb in NEIGH:
        if only and nb not in only: continue
        res = {}
        for tag, tree in (('without', base_tree), ('with', str(ROOT))):
            r = subprocess.run([sys.executable, '-I', str(Path(tree) / 'scripts' / nb), '--pg-bin', a.pg_bin], capture_output=True, text=True, cwd=tree)
            lines = r.stdout.splitlines() + r.stderr.splitlines()
            res[tag] = (r.returncode, [l for l in lines if l.startswith(('FAIL', 'SUMMARY')) or 'passed' in l][-300:])
        fails = lambda t: sorted(l for l in res[t][1] if l.startswith('FAIL'))
        only_with = sorted(set(fails('with')) - set(fails('without')))
        check('NEIGHBOUR %s: rc without=%s with=%s; FAIL lines only with the candidate: %d' % (nb, res['without'][0], res['with'][0], len(only_with)), not only_with,
              dict(only_with=only_with[:6], summary_with=res['with'][1][-3:], summary_without=res['without'][1][-3:]))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--attach', help='dev only: socket dir of a running cluster that already holds tpl_base (chain WITHOUT the candidate)')
    for k in ('baseline', 'mutations', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_neighbours if a.neighbours else run_baseline if a.baseline else run_mutations if a.mutations else run_green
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
